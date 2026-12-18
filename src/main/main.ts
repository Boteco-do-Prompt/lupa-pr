import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, session, shell, Tray } from 'electron';
import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GitHub } from '../service/github.ts';
import { killRunningCommands, runCommand } from '../service/process.ts';
import { decisionLabel } from '../service/review.ts';
import { ReviewService } from '../service/service.ts';
import { copyLegacyDatabase, Store } from '../service/store.ts';
import { detectUpdateKind } from '../service/update.ts';
import type { AgentId, ListName, ListQuery, NotificationMode, RepoOverrides, RoundDetail, RoundEdits, ServiceState, Settings, UpdateStatus } from '../service/types.ts';
import { AUTOSTART_FLAG, replaceLegacyAutostart, setAutostart } from './autostart.ts';
import { Updater } from './updater.ts';

if (process.platform === 'linux' && process.env.LUPA_USE_GPU !== '1') app.disableHardwareAcceleration();
app.setName('lupa-pr');
if (process.env.LUPA_DATA_DIR) app.setPath('userData', join(process.env.LUPA_DATA_DIR, 'electron'));

const distDir = join(import.meta.dirname, '..', '..');
const uiDir = join(distDir, 'ui');
const uiUrl = pathToFileURL(join(uiDir, 'index.html')).href;
const icon = (name: string) => nativeImage.createFromPath(join(distDir, 'icons', name + '.png'));
const TRAY_SIZE: Partial<Record<NodeJS.Platform, number>> = { darwin: 18, win32: 16, linux: 32 };
const trayIcon = (name: string) => {
  const size = TRAY_SIZE[process.platform];
  return size ? icon(name).resize({ width: size, height: size, quality: 'best' }) : icon(name);
};
const WINDOWS_APP_ID = 'com.squirrel.lupa_pr.lupa-pr';
const isSquirrelEvent = process.platform === 'win32' && (createRequire(import.meta.url)('electron-squirrel-startup') as boolean);
if (process.platform === 'win32') app.setAppUserModelId(WINDOWS_APP_ID);

const trayIcons: Record<ServiceState, string> = {
  idle: 'active',
  checking: 'running',
  reviewing: 'running',
  paused: 'paused',
  error: 'error',
  disconnected: 'offline',
  'off-hours': 'waiting',
};

let win: BrowserWindow | undefined;
let tray: Tray | undefined;
let trayVisible = false;
let quitting = false;
let updater: Updater | undefined;

function writable(dir: string) {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function launchCommand() {
  if (process.env.APPIMAGE) return [process.env.APPIMAGE];
  return app.isPackaged ? [process.execPath] : [process.execPath, app.getAppPath()];
}

function applyAutostart(enabled: boolean) {
  if (process.platform === 'linux') setAutostart(enabled, launchCommand());
  else app.setLoginItemSettings({ openAtLogin: enabled, args: [AUTOSTART_FLAG] });
}

function openedAtLogin() {
  return process.argv.includes(AUTOSTART_FLAG) || (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin);
}

function hasTrayHost(): Promise<boolean> {
  if (process.platform !== 'linux') return Promise.resolve(true);
  return new Promise((resolve) => {
    execFile(
      'gdbus',
      ['call', '--session', '--timeout', '2', '--dest', 'org.kde.StatusNotifierWatcher', '--object-path', '/StatusNotifierWatcher',
        '--method', 'org.freedesktop.DBus.Properties.Get', 'org.kde.StatusNotifierWatcher', 'IsStatusNotifierHostRegistered'],
      { timeout: 2500 },
      (error, output) => resolve(!error && /\btrue\b/.test(output)),
    );
  });
}

function showWindow() {
  if (!win) return;
  win.show();
  win.focus();
}

function createWindow(hidden: boolean) {
  win = new BrowserWindow({
    show: !hidden,
    width: 1100,
    height: 760,
    minWidth: 760,
    minHeight: 520,
    title: 'Lupa PR',
    icon: icon('logo'),
    autoHideMenuBar: true,
    backgroundColor: '#0f1115',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(import.meta.dirname, 'preload.cjs'),
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('close', (event) => {
    if (!quitting && tray && trayVisible) {
      event.preventDefault();
      win?.hide();
    }
  });
  win.on('closed', () => {
    win = undefined;
    if (!quitting) app.quit();
  });
  void win.loadURL(uiUrl);
}

function isTrustedSender(frameUrl: string | undefined) {
  return !!frameUrl && frameUrl.split('#')[0] === uiUrl;
}

const OPEN_URL = /^https:\/\/github\.com\/(?:login\/device|[\w.-]+\/[\w.-]+(?:\/pull\/\d+(?:#[\w-]+)?|\/releases\/(?:latest|tag\/v\d+\.\d+\.\d+))?)$/;

const num = (v: unknown) => Number(v);
const text = (v: unknown) => String(v ?? '');
const promptKind = (v: unknown) => (v === 'confirm' || v === 'focus' ? v : 'review');
const promptTarget = (v: { promptId?: unknown; focusId?: unknown } | undefined) => ({
  promptId: v?.promptId ? num(v.promptId) : undefined,
  focusId: v?.focusId ? num(v.focusId) : undefined,
});
const strings = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

function registerIpc(service: ReviewService) {
  const handlers: Record<string, (...args: never[]) => unknown> = {
    state: () => ({ ...service.state(), update: updater?.status() ?? null }),
    checkUpdate: () => updater?.check(),
    installUpdate: () => updater?.install(),
    list: (name: ListName, query: ListQuery) => service.list(name, query),
    options: () => service.options(),
    pull: (key: string) => service.pull(text(key)),
    round: (id: number) => service.round(num(id)),
    repoOverrides: (name: string) => service.repoOverrides(text(name)),
    saveSettings: (patch: Partial<Settings>) => {
      const settings = service.updateSettings(patch);
      if ('autostart' in patch) applyAutostart(settings.autostart);
      if (patch.autoUpdate === true) void updater?.check();
      return settings;
    },
    refreshAgents: () => service.refreshAgents(true),
    testAgent: (id: AgentId) => service.testAgent(id),
    checkNow: () => service.checkNow(),
    reviewUrl: (url: string) => service.reviewUrl(text(url)),
    rerun: (repo: string, number: number) => service.rerun({ repo: text(repo), number: num(number) }),
    ignore: (key: string, ignored: boolean) => service.ignore(text(key), ignored === true),
    editRound: (id: number, edits: RoundEdits) => service.editRound(num(id), edits),
    publish: (id: number) => service.publish(num(id)),
    discard: (id: number) => service.discard(num(id)),
    loadRepositories: () => service.loadRepositories(),
    setReposEnabled: (names: string[], enabled: boolean) => service.setReposEnabled(strings(names), enabled === true),
    setOwnerEnabled: (owner: string, enabled: boolean) => service.setOwnerEnabled(text(owner), enabled === true),
    setRepoOverrides: (name: string, overrides: RepoOverrides) => service.setRepoOverrides(text(name), overrides),
    refreshAccount: () => service.refreshAccount(),
    connectGithub: () => service.connectGithub(),
    cancelLogin: () => service.cancelLogin(),
    disconnectGithub: (logout: boolean) => service.disconnectGithub(logout === true),
    promptDetail: (id: number) => service.promptDetail(num(id)),
    promptVersion: (id: number) => service.promptVersion(num(id)),
    createPrompt: (input: { name: unknown; kind: unknown; description?: unknown; body?: unknown; from?: unknown; focusId?: unknown }) =>
      service.createPrompt({
        name: text(input?.name),
        kind: input?.kind === 'confirm' || input?.kind === 'focus' ? input.kind : 'review',
        focusId: input?.focusId === undefined ? undefined : num(input.focusId),
        description: text(input?.description),
        body: input?.body === undefined ? undefined : text(input.body),
        from: input?.from === undefined ? undefined : num(input.from),
      }),
    updatePrompt: (id: number, draft: { name?: unknown; description?: unknown; body?: unknown }) =>
      service.updatePrompt(num(id), {
        name: draft?.name === undefined ? undefined : text(draft.name),
        description: draft?.description === undefined ? undefined : text(draft.description),
        body: draft?.body === undefined ? undefined : text(draft.body),
      }),
    resetPrompt: (id: number) => service.resetPrompt(num(id)),
    restorePromptVersion: (id: number) => service.restorePromptVersion(num(id)),
    deletePrompt: (id: number) => service.deletePrompt(num(id)),
    setDefaultPrompt: (id: number) => service.setDefaultPrompt(num(id)),
    previewFinalPrompt: (repo?: unknown) => service.previewFinalPrompt(typeof repo === 'string' && repo ? repo : null),
    previewPrompt: (kind: string, body: string, target?: { promptId?: unknown; focusId?: unknown }) => service.previewPrompt(promptKind(kind), text(body), promptTarget(target)),
    testPrompt: (kind: string, body: string, target?: { promptId?: unknown; focusId?: unknown }) => service.testPrompt(promptKind(kind), text(body), promptTarget(target)),
    setPromptFocus: (id: number, patch: { focusId?: unknown; enabled?: unknown }) =>
      service.setPromptFocus(num(id), { focusId: patch?.focusId === undefined ? undefined : num(patch.focusId), enabled: typeof patch?.enabled === 'boolean' ? patch.enabled : undefined }),
    createFocus: (input: { name?: unknown; description?: unknown }) => service.createFocus({ name: text(input?.name), description: text(input?.description) }),
    updateFocus: (id: number, draft: { name?: unknown; description?: unknown; enabled?: unknown }) =>
      service.updateFocus(num(id), {
        name: draft?.name === undefined ? undefined : text(draft.name),
        description: draft?.description === undefined ? undefined : text(draft.description),
        enabled: typeof draft?.enabled === 'boolean' ? draft.enabled : undefined,
      }),
    moveFocus: (id: number, delta: number) => service.moveFocus(num(id), num(delta)),
    deleteFocus: (id: number) => service.deleteFocus(num(id)),
    stats: () => service.stats(),
    clearData: (kind: Parameters<ReviewService['clearData']>[0], days: number) => service.clearData(kind, num(days)),
    openUrl: (url: string) => {
      if (!OPEN_URL.test(text(url))) throw Error('Endereço não permitido.');
      return shell.openExternal(text(url));
    },
  };
  ipcMain.handle('call', async (event, method: string, args: unknown[]) => {
    try {
      if (!isTrustedSender(event.senderFrame?.url)) throw Error('Origem não permitida.');
      const handler = Object.hasOwn(handlers, method) ? handlers[method] : undefined;
      if (!handler) throw Error('Método desconhecido.');
      return { ok: true, value: await (handler as (...a: unknown[]) => unknown)(...(Array.isArray(args) ? args : [])) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

function shouldNotify(mode: NotificationMode, round: RoundDetail) {
  if (mode === 'none') return false;
  if (mode === 'all') return true;
  if (round.status === 'failed') return true;
  return mode === 'important' && (round.status === 'pending' || round.decision === 'REQUEST_CHANGES');
}

function navigate(hash: string) {
  showWindow();
  win?.webContents.send('navigate', hash);
}

function updateTray(service: ReviewService) {
  if (!tray) return;
  const { status, settings } = service.state();
  const update = updater?.status();
  tray.setImage(trayIcon(trayIcons[status.state]));
  tray.setToolTip('Lupa PR · ' + status.message);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: status.message, enabled: false },
      { type: 'separator' },
      { label: 'Abrir', click: showWindow },
      { label: 'Pendentes de você', click: () => navigate('#/pending') },
      { label: 'Verificar agora', enabled: !settings.paused, click: () => service.checkNow() },
      { label: settings.paused ? 'Retomar' : 'Pausar', click: () => service.updateSettings({ paused: !settings.paused }) },
      ...(update?.state === 'ready' ? [{ label: `Instalar a versão ${update.latest}`, click: () => void updater?.install() }] : []),
      { type: 'separator' },
      { label: 'Sair', click: () => { quitting = true; app.quit(); } },
    ]),
  );
}

async function main() {
  await app.whenReady();
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  const dataDir = process.env.LUPA_DATA_DIR || join(app.getPath('appData'), 'lupa-pr');
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const legacyDir = join(app.getPath('appData'), 'ai-reviewer');
  const migrated = !process.env.LUPA_DATA_DIR && copyLegacyDatabase(join(legacyDir, 'reviewer.db'), join(dataDir, 'lupa.db'));
  const store = new Store(join(dataDir, 'lupa.db'));
  if (migrated) store.log('info', `Dados copiados de ${legacyDir}. A pasta antiga foi mantida e pode ser apagada.`);
  if (process.platform === 'linux' && !process.env.LUPA_DATA_DIR && replaceLegacyAutostart(launchCommand())) store.log('info', 'Início com o sistema atualizado para o nome Lupa PR.');
  const service = new ReviewService({ store, github: new GitHub(runCommand), run: runCommand });
  const notify = () => win?.webContents.send('changed');
  updater = new Updater({
    run: runCommand,
    dir: join(dataDir, 'updates'),
    kind: detectUpdateKind({ platform: process.platform, packaged: app.isPackaged, execPath: process.execPath, exists: existsSync, writable }),
    enabled: () => store.settings().autoUpdate,
    log: (level, message) => store.log(level, message),
    onChange: () => {
      notify();
      updateTray(service);
    },
    onReady: (update: UpdateStatus) => {
      if (!Notification.isSupported()) return;
      const notification = new Notification({ title: `Lupa PR ${update.latest} baixado`, body: update.message });
      notification.on('click', () => navigate('#/preferences'));
      notification.show();
    },
    beforeQuit: () => {
      quitting = true;
    },
  });
  registerIpc(service);
  service.on('changed', () => {
    notify();
    updateTray(service);
  });
  service.on('round', (round) => {
    if (!Notification.isSupported() || !shouldNotify(store.settings().notifications, round)) return;
    const title =
      round.status === 'failed'
        ? `${round.repo}#${round.number} · revisão falhou`
        : `${round.repo}#${round.number} · ${round.decision ? decisionLabel[round.decision] : ''}`;
    const body = round.status === 'pending' ? `Aguardando sua aprovação: ${round.title}` : round.status === 'failed' ? (round.error ?? '') : round.title;
    const notification = new Notification({ title, body });
    notification.on('click', () => navigate('#/round/' + round.id));
    notification.show();
  });

  const startHidden = openedAtLogin();
  try {
    tray = new Tray(trayIcon('active'));
    tray.on('click', showWindow);
    trayVisible = await hasTrayHost();
  } catch {
    tray = undefined;
  }
  createWindow(startHidden && trayVisible);
  updateTray(service);
  service.start();
  if (!process.env.LUPA_DATA_DIR) updater.start();

  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('will-quit', () => {
    updater?.stop();
    updater?.applyOnQuit();
    void service.stop();
    killRunningCommands();
    try {
      store.close();
    } catch {
      return;
    }
  });
}

if (isSquirrelEvent || !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  void main();
}
