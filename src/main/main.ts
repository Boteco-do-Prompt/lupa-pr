import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Notification, screen, session, shell, Tray } from 'electron';
import { accessSync, constants, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { GitHub } from '../service/github.ts';
import { refuseNewProcesses, runCommand, stopRunningCommands } from '../service/process.ts';
import { decisionLabel } from '../service/review.ts';
import { ReviewService } from '../service/service.ts';
import { copyLegacyDatabase } from '../service/database.ts';
import { Store } from '../service/store.ts';
import { detectUpdateKind } from '../service/update.ts';
import {
  dataScopes,
  providerIds,
  pullActions,
  suggestionKinds,
  type AgentDraft,
  type AgentTarget,
  type ClearOptions,
  type DataScope,
  type DiscoverySettings,
  type ListName,
  type ListQuery,
  type NotificationMode,
  type ProviderId,
  type PullAction,
  type RepoOverrides,
  type RoundDetail,
  type RoundEdits,
  type ServiceState,
  type Settings,
  type StorageInfo,
  type SuggestionKind,
  type UpdateStatus,
} from '../service/types.ts';
import { AUTOSTART_FLAG, replaceLegacyAutostart, setAutostart } from './autostart.ts';
import { AppTray, hasTrayHost, type TrayHandle, type TrayView } from './tray.ts';
import { Updater } from './updater.ts';

if (process.platform === 'linux' && process.env.LUPA_USE_GPU !== '1') app.disableHardwareAcceleration();
const CHROMIUM_LOG_SWITCHES = ['enable-logging', 'log-level', 'v', 'vmodule'];
const CHROMIUM_FATAL_ONLY = '3';
if (!process.env.ELECTRON_ENABLE_LOGGING && !CHROMIUM_LOG_SWITCHES.some((name) => app.commandLine.hasSwitch(name))) app.commandLine.appendSwitch('log-level', CHROMIUM_FATAL_ONLY);
app.setName('lupa-pr');
if (process.env.LUPA_DATA_DIR) app.setPath('userData', join(process.env.LUPA_DATA_DIR, 'electron'));

const distDir = join(import.meta.dirname, '..', '..');
const uiDir = join(distDir, 'ui');
const uiUrl = pathToFileURL(join(uiDir, 'index.html')).href;
const icon = (name: string) => nativeImage.createFromPath(join(distDir, 'icons', name + '.png'));
const TRAY_SIZE: Partial<Record<NodeJS.Platform, number>> = { darwin: 18, win32: 16, linux: 32 };
const RETINA_SCALE = 2;
function trayIcon(name: string) {
  const source = icon(name);
  const base = TRAY_SIZE[process.platform];
  if (!base) return source;
  const resized = (scale: number) => {
    const size = Math.round(base * scale);
    return source.resize({ width: size, height: size, quality: 'best' });
  };
  if (process.platform === 'win32') return resized(screen.getPrimaryDisplay().scaleFactor);
  const image = resized(1);
  if (process.platform === 'darwin') image.addRepresentation({ scaleFactor: RETINA_SCALE, dataURL: resized(RETINA_SCALE).toDataURL() });
  return image;
}
const TRAY_HOST_WAIT_MS = 15_000;
const SERVICE_STOP_WAIT_MS = 1_000;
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
let tray: AppTray | undefined;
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

function showWindow() {
  if (!win) return;
  win.show();
  win.focus();
}

async function hideOrQuit() {
  if (await tray?.available()) win?.hide();
  else app.quit();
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
    if (quitting) return;
    event.preventDefault();
    void hideOrQuit();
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
const DOC_URLS = new Set(['https://code.claude.com/docs/en/setup', 'https://developers.openai.com/codex/cli', 'https://ollama.com/download', 'https://cli.github.com/']);
const MAX_SCAN_ENTRIES = 20_000;

function dirSize(dir: string, skip: readonly string[] = []) {
  if (!existsSync(dir)) return 0;
  let total = 0;
  let seen = 0;
  const walk = (path: string) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (++seen > MAX_SCAN_ENTRIES) return;
      const full = join(path, entry.name);
      if (skip.includes(full)) continue;
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) total += statSync(full).size;
    }
  };
  try {
    walk(dir);
    return total;
  } catch {
    return null;
  }
}

const num = (v: unknown) => Number(v);
const text = (v: unknown) => String(v ?? '');
const promptKind = (v: unknown) => (v === 'confirm' || v === 'focus' ? v : 'review');
const promptTarget = (v: { promptId?: unknown; focusId?: unknown } | undefined) => ({
  promptId: v?.promptId ? num(v.promptId) : undefined,
  focusId: v?.focusId ? num(v.focusId) : undefined,
});
const strings = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
const MAX_CLIPBOARD_CHARS = 100_000;
const MAX_UI_ERROR_CHARS = 500;
const providerId = (v: unknown): ProviderId => {
  if (!providerIds.includes(v as ProviderId)) throw Error('Provedor desconhecido.');
  return v as ProviderId;
};
const suggestionKind = (v: unknown): SuggestionKind => {
  if (!suggestionKinds.includes(v as SuggestionKind)) throw Error('Lista desconhecida.');
  return v as SuggestionKind;
};
const optionalText = (v: unknown) => (v === undefined ? undefined : text(v));
const agentDraft = (v: Partial<AgentDraft> | undefined): AgentDraft => ({ name: text(v?.name), provider: providerId(v?.provider), model: text(v?.model) });
const agentPatch = (v: (Partial<AgentDraft> & { enabled?: unknown }) | undefined) => ({
  name: optionalText(v?.name),
  provider: v?.provider === undefined ? undefined : providerId(v.provider),
  model: optionalText(v?.model),
  enabled: typeof v?.enabled === 'boolean' ? v.enabled : undefined,
});
const agentTarget = (v: AgentTarget | undefined): AgentTarget => ({
  id: optionalText(v?.id),
  provider: v?.provider === undefined ? undefined : providerId(v.provider),
  model: optionalText(v?.model),
});
const dataScope = (v: unknown): DataScope => {
  if (!dataScopes.includes(v as DataScope)) throw Error('Escopo de limpeza desconhecido.');
  return v as DataScope;
};
const pullAction = (v: unknown): PullAction => {
  if (!pullActions.includes(v as PullAction)) throw Error('Ação desconhecida.');
  return v as PullAction;
};
const draft = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Partial<DiscoverySettings>) : undefined);

type Paths = { dataDir: string; dbFile: string; updatesDir: string };

async function clearElectronData(scope: DataScope, paths: Paths) {
  if (scope !== 'cache' && scope !== 'factory') return;
  await session.defaultSession.clearCache();
  await session.defaultSession.clearCodeCaches({});
  if (scope !== 'factory') return;
  await session.defaultSession.clearStorageData();
  const update = updater?.status();
  if (!update || !['downloading', 'ready', 'installing'].includes(update.state)) rmSync(paths.updatesDir, { recursive: true, force: true });
}

function registerIpc(service: ReviewService, paths: Paths) {
  const handlers: Record<string, (...args: never[]) => unknown> = {
    state: () => ({ ...service.state(), update: updater?.status() ?? null }),
    checkUpdate: () => updater?.check(),
    installUpdate: () => updater?.install(),
    list: (name: ListName, query: ListQuery) => service.list(name, query),
    options: () => service.options(),
    suggestions: () => service.suggestions(),
    loadSuggestions: (kind: string, repos?: string[]) => service.loadSuggestions(suggestionKind(kind), strings(repos)),
    pull: (key: string) => service.pullDetail(text(key)),
    round: (id: number) => service.round(num(id)),
    repoOverrides: (name: string) => service.repoOverrides(text(name)),
    saveSettings: (patch: Partial<Settings>) => {
      const settings = service.updateSettings(patch);
      if ('autostart' in patch) applyAutostart(settings.autostart);
      if (patch.autoUpdate === true) void updater?.check();
      return settings;
    },
    rediscoverAgents: () => service.agents.rediscoverAgents(),
    createAgent: (value: AgentDraft) => service.agents.createAgent(agentDraft(value)),
    updateAgent: (id: string, patch: Partial<AgentDraft> & { enabled?: boolean }) => service.agents.updateAgent(text(id), agentPatch(patch)),
    deleteAgent: (id: string) => service.agents.deleteAgent(text(id)),
    moveAgent: (id: string, delta: number) => service.agents.moveAgent(text(id), num(delta)),
    setDefaultAgent: (id: string) => service.agents.setDefaultAgent(text(id)),
    testAgent: (target: AgentTarget) => service.trials.testAgent(agentTarget(target)),
    setProviderPath: (id: string, path: string) => service.agents.setProviderPath(providerId(id), text(path)),
    providerDiagnostics: (id: string) => service.agents.providerDiagnostics(providerId(id)),
    providerModels: (id: string, refresh?: boolean) => service.agents.providerModels(providerId(id), refresh === true),
    checkNow: () => service.checkNow(),
    reviewUrl: (url: string) => service.reviewUrl(text(url)),
    rerun: (repo: string, number: number, full?: boolean) => service.rerun({ repo: text(repo), number: num(number) }, full === true),
    ignore: (key: string, ignored: boolean) => service.ignore(text(key), ignored === true),
    pullAction: (keys: string[], action: string, value?: number) => service.pullAction(strings(keys), pullAction(action), value === undefined ? undefined : num(value)),
    cancel: (key: string) => service.cancel(text(key)),
    discoveryPlan: (value?: unknown) => service.discoveryPlan(draft(value)),
    previewDiscovery: (value?: unknown) => service.previewDiscovery(draft(value)),
    githubDetails: () => service.githubDetails(),
    editRound: (id: number, edits: RoundEdits) => service.rounds.editRound(num(id), edits),
    publish: (id: number) => service.publish(num(id)),
    freshen: (id: number) => service.freshen(num(id)),
    discard: (id: number) => service.rounds.discard(num(id)),
    loadRepositories: () => service.loadRepositories(),
    setReposEnabled: (names: string[], enabled: boolean) => service.setReposEnabled(strings(names), enabled === true),
    setOwnerEnabled: (owner: string, enabled: boolean) => service.setOwnerEnabled(text(owner), enabled === true),
    setRepoOverrides: (name: string, overrides: RepoOverrides) => service.setRepoOverrides(text(name), overrides),
    refreshAccount: () => service.refreshAccount(),
    connectGithub: () => service.connectGithub(),
    cancelLogin: () => service.cancelLogin(),
    disconnectGithub: (logout: boolean) => service.disconnectGithub(logout === true),
    promptDetail: (id: number) => service.prompts.promptDetail(num(id)),
    promptVersion: (id: number) => service.prompts.promptVersion(num(id)),
    createPrompt: (input: { name: unknown; kind: unknown; description?: unknown; body?: unknown; from?: unknown; focusId?: unknown }) =>
      service.prompts.createPrompt({
        name: text(input?.name),
        kind: input?.kind === 'confirm' || input?.kind === 'focus' ? input.kind : 'review',
        focusId: input?.focusId === undefined ? undefined : num(input.focusId),
        description: text(input?.description),
        body: input?.body === undefined ? undefined : text(input.body),
        from: input?.from === undefined ? undefined : num(input.from),
      }),
    updatePrompt: (id: number, draft: { name?: unknown; description?: unknown; body?: unknown }) =>
      service.prompts.updatePrompt(num(id), {
        name: draft?.name === undefined ? undefined : text(draft.name),
        description: draft?.description === undefined ? undefined : text(draft.description),
        body: draft?.body === undefined ? undefined : text(draft.body),
      }),
    resetPrompt: (id: number) => service.prompts.resetPrompt(num(id)),
    restorePromptVersion: (id: number) => service.prompts.restorePromptVersion(num(id)),
    deletePrompt: (id: number) => service.prompts.deletePrompt(num(id)),
    setDefaultPrompt: (id: number) => service.prompts.setDefaultPrompt(num(id)),
    previewFinalPrompt: (repo?: unknown) => service.prompts.previewFinalPrompt(typeof repo === 'string' && repo ? repo : null),
    previewPrompt: (kind: string, body: string, target?: { promptId?: unknown; focusId?: unknown }) => service.prompts.previewPrompt(promptKind(kind), text(body), promptTarget(target)),
    testPrompt: (kind: string, body: string, target?: { promptId?: unknown; focusId?: unknown }) => service.trials.testPrompt(promptKind(kind), text(body), promptTarget(target)),
    setPromptFocus: (id: number, patch: { focusId?: unknown; enabled?: unknown }) =>
      service.prompts.setPromptFocus(num(id), { focusId: patch?.focusId === undefined ? undefined : num(patch.focusId), enabled: typeof patch?.enabled === 'boolean' ? patch.enabled : undefined }),
    createFocus: (input: { name?: unknown; description?: unknown }) => service.prompts.createFocus({ name: text(input?.name), description: text(input?.description) }),
    updateFocus: (id: number, draft: { name?: unknown; description?: unknown; enabled?: unknown }) =>
      service.prompts.updateFocus(num(id), {
        name: draft?.name === undefined ? undefined : text(draft.name),
        description: draft?.description === undefined ? undefined : text(draft.description),
        enabled: typeof draft?.enabled === 'boolean' ? draft.enabled : undefined,
      }),
    moveFocus: (id: number, delta: number) => service.prompts.moveFocus(num(id), num(delta)),
    deleteFocus: (id: number) => service.prompts.deleteFocus(num(id)),
    results: (days: number) => service.results(num(days)),
    stats: () => service.stats(),
    oldRounds: (days: number) => service.oldRounds(num(days)),
    storageInfo: (): StorageInfo => ({
      dataDir: paths.dataDir,
      dbFile: paths.dbFile,
      windowBytes: dirSize(app.getPath('userData'), [paths.dbFile, paths.dbFile + '-wal', paths.dbFile + '-shm', paths.updatesDir]),
      updatesBytes: dirSize(paths.updatesDir),
    }),
    openDataDir: async () => {
      const error = await shell.openPath(paths.dataDir);
      if (error) throw Error(error);
    },
    clearData: async (scope: string, options?: ClearOptions) => {
      const chosen = dataScope(scope);
      const result = await service.clearData(chosen, {
        days: options?.days === undefined ? undefined : num(options.days),
        forgetPosted: options?.forgetPosted === true,
        includeRepoSettings: options?.includeRepoSettings === true,
      });
      await clearElectronData(chosen, paths);
      if (chosen === 'factory') tray?.update();
      return result;
    },
    openUrl: (url: string) => {
      if (!OPEN_URL.test(text(url)) && !DOC_URLS.has(text(url))) throw Error('Endereço não permitido.');
      return shell.openExternal(text(url));
    },
    copyText: (value: string) => {
      const content = text(value);
      if (!content || content.length > MAX_CLIPBOARD_CHARS) throw Error('Nada para copiar.');
      clipboard.writeText(content);
    },
    quit: () => void setImmediate(() => app.quit()),
    reportUiError: (message: string) => service.reportUiError(text(message).slice(0, MAX_UI_ERROR_CHARS)),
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
  if (mode === 'none' || round.status === 'cancelled' || round.delivery?.phase === 'checking') return false;
  if (mode === 'all') return true;
  if (round.status === 'failed') return true;
  return mode === 'important' && (round.status === 'pending' || round.decision === 'REQUEST_CHANGES');
}

function navigate(hash: string) {
  showWindow();
  win?.webContents.send('navigate', hash);
}

function trayView(service: ReviewService): TrayView {
  const { status, settings } = service.state();
  const update = updater?.status();
  return {
    icon: trayIcons[status.state],
    toolTip: 'Lupa PR · ' + status.message,
    items: [
      { label: status.message, enabled: false },
      { type: 'separator' },
      { label: 'Abrir', click: showWindow },
      { label: 'Pendentes de você', click: () => navigate('#/pending') },
      { label: settings.paused ? 'Sincronizar a lista agora' : 'Verificar agora', click: () => service.checkNow() },
      { label: settings.paused ? 'Retomar' : 'Pausar', click: () => service.updateSettings({ paused: !settings.paused }) },
      ...(update?.state === 'ready' ? [{ label: `Instalar a versão ${update.latest}`, click: () => void updater?.install() }] : []),
      { type: 'separator' },
      { label: 'Encerrar', click: () => app.quit() },
    ],
  };
}

function createTray(name: string): TrayHandle {
  const native = new Tray(trayIcon(name));
  native.on('click', showWindow);
  return {
    setIcon: (next) => native.setImage(trayIcon(next)),
    setToolTip: (text) => native.setToolTip(text),
    setItems: (items) => native.setContextMenu(Menu.buildFromTemplate(items)),
    destroy: () => native.destroy(),
  };
}

function dataDirectory() {
  return process.env.LUPA_DATA_DIR || join(app.getPath('appData'), 'lupa-pr');
}

async function stopEverything(service: ReviewService) {
  tray?.close();
  updater?.stop();
  updater?.applyOnQuit();
  refuseNewProcesses();
  const stopped = service.stop().catch(() => undefined);
  await stopRunningCommands();
  await Promise.race([stopped, delay(SERVICE_STOP_WAIT_MS)]);
}

async function main() {
  await app.whenReady();
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  const dataDir = dataDirectory();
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
      tray?.update();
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
  registerIpc(service, { dataDir, dbFile: join(dataDir, 'lupa.db'), updatesDir: join(dataDir, 'updates') });
  service.on('changed', () => {
    notify();
    tray?.update();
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
  tray = new AppTray({ create: createTray, view: () => trayView(service), hasHost: hasTrayHost });
  if (process.platform === 'win32') screen.on('display-metrics-changed', () => tray?.redraw());
  createWindow(startHidden);
  service.start();
  if (!process.env.LUPA_DATA_DIR) updater.start();
  void tray.waitForHost(TRAY_HOST_WAIT_MS).then((available) => {
    if (startHidden && !available) showWindow();
  });

  app.on('activate', showWindow);
  app.on('before-quit', () => {
    quitting = true;
  });
  let shutdown: Promise<void> | undefined;
  let finished = false;
  app.on('will-quit', (event) => {
    if (finished) return;
    event.preventDefault();
    shutdown ??= stopEverything(service).finally(() => {
      finished = true;
      setImmediate(() => app.quit());
    });
  });
  app.on('quit', () => store.close());
}

if (isSquirrelEvent || !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  main().catch((error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error);
    dialog.showErrorBox('Não foi possível abrir o Lupa PR', `${detail}\n\nPasta de dados: ${dataDirectory()}\nConfira se a pasta existe e se você pode gravar nela.`);
    app.exit(1);
  });
}
