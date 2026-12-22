import { app, autoUpdater } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Runner } from '../service/process.ts';
import { CommandError } from '../service/process.ts';
import {
  compareVersions,
  downloadAssets,
  latestRelease,
  MAC_SWAP_SCRIPT,
  macBundle,
  UPDATE_REPO,
  updateAssets,
  type Release,
} from '../service/update.ts';
import type { UpdateKind, UpdateStatus } from '../service/types.ts';

const FIRST_CHECK_MS = 60_000;
const CHECK_EVERY_MS = 6 * 3_600_000;
const PKEXEC_CANCELLED = new Set(['EXIT_126', 'EXIT_127']);

const readyText: Record<UpdateKind, string> = {
  deb: 'Pronta para instalar. A instalação pede sua senha de administrador.',
  mac: 'Pronta. Será instalada quando o app fechar, ou reinicie agora.',
  squirrel: 'Pronta. Será usada na próxima abertura, ou reinicie agora.',
  manual: '',
};

export type UpdaterOptions = {
  run: Runner;
  dir: string;
  kind: UpdateKind;
  enabled: () => boolean;
  log: (level: 'info' | 'error', message: string) => void;
  onChange: () => void;
  onReady: (status: UpdateStatus) => void;
  beforeQuit: () => void;
};

export class Updater {
  private current: UpdateStatus;
  private staged: string[] = [];
  private first: ReturnType<typeof setTimeout> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private busy = false;

  constructor(private readonly options: UpdaterOptions) {
    this.current = { current: app.getVersion(), kind: options.kind, state: 'idle', latest: null, url: null, checkedAt: null, message: '' };
    rmSync(options.dir, { recursive: true, force: true });
    if (options.kind === 'squirrel') {
      autoUpdater.on('update-downloaded', () => this.ready());
      autoUpdater.on('error', (error) => this.fail(error));
    }
  }

  status() {
    return this.current;
  }

  start() {
    this.first = setTimeout(() => void this.automatic(), FIRST_CHECK_MS);
    this.timer = setInterval(() => void this.automatic(), CHECK_EVERY_MS);
  }

  stop() {
    clearTimeout(this.first);
    clearInterval(this.timer);
  }

  private automatic() {
    return this.options.enabled() ? this.check() : undefined;
  }

  private set(patch: Partial<UpdateStatus>) {
    this.current = { ...this.current, ...patch };
    this.options.onChange();
  }

  private fail(error: unknown) {
    const message = error instanceof CommandError ? error.detail.split('\n').find(Boolean) ?? error.code : error instanceof Error ? error.message : String(error);
    this.options.log('error', 'Atualização: ' + message);
    this.set({ state: 'error', message });
  }

  private ready() {
    this.set({ state: 'ready', message: readyText[this.current.kind] });
    this.options.onReady(this.current);
  }

  async check() {
    if (this.busy || this.current.state === 'ready' || this.current.state === 'installing') return this.current;
    this.busy = true;
    this.set({ state: 'checking', message: 'Procurando nova versão…' });
    try {
      const release = await latestRelease(this.options.run);
      const checkedAt = new Date().toISOString();
      if (!release || compareVersions(release.version, this.current.current) <= 0) {
        this.set({ state: 'up-to-date', checkedAt, latest: release?.version ?? null, url: release?.url ?? null, message: 'Você está na versão mais recente.' });
        return this.current;
      }
      this.set({ checkedAt, latest: release.version, url: release.url });
      await this.download(release);
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy = false;
    }
    return this.current;
  }

  private async download(release: Release) {
    const assets = this.current.kind === 'manual' ? null : updateAssets(release, this.current.kind, process.arch);
    if (!assets) {
      this.set({ state: 'available', message: 'Nova versão disponível. Baixe o instalador na página da release.' });
      return;
    }
    this.set({ state: 'downloading', message: `Baixando a versão ${release.version}…` });
    const dir = join(this.options.dir, release.version);
    const files = await downloadAssets(this.options.run, release, assets, dir);
    this.options.log('info', `Atualização ${release.version} baixada.`);
    if (this.current.kind === 'mac') {
      const unpacked = join(dir, 'app');
      await this.options.run('ditto', ['-x', '-k', files[0]!, unpacked], { timeoutMs: 10 * 60_000 });
      const next = join(unpacked, 'Lupa PR.app');
      if (!existsSync(next)) throw Error('O pacote baixado não contém o Lupa PR.app.');
      this.staged = [next];
      this.ready();
    } else if (this.current.kind === 'squirrel') {
      autoUpdater.setFeedURL({ url: dir });
      autoUpdater.checkForUpdates();
    } else {
      this.staged = files;
      this.ready();
    }
  }

  async install() {
    if (this.current.state !== 'ready') return this.current;
    if (this.current.kind === 'squirrel') {
      this.options.beforeQuit();
      autoUpdater.quitAndInstall();
    } else if (this.current.kind === 'mac') {
      this.applyMac(true);
      this.options.beforeQuit();
      app.quit();
    } else if (this.current.kind === 'deb') {
      await this.installDeb();
    }
    return this.current;
  }

  private async installDeb() {
    this.set({ state: 'installing', message: 'Instalando. Confirme com sua senha na janela do sistema.' });
    try {
      await this.options.run('pkexec', ['/usr/bin/apt-get', 'install', '-y', this.staged[0]!], { timeoutMs: 15 * 60_000 });
    } catch (error) {
      if (error instanceof CommandError && PKEXEC_CANCELLED.has(error.code)) {
        this.set({ state: 'ready', message: 'Instalação cancelada. ' + readyText.deb });
        return;
      }
      this.fail(error);
      this.set({ state: 'ready' });
      return;
    }
    this.options.log('info', `Lupa PR ${this.current.latest} instalado. Reiniciando.`);
    this.options.beforeQuit();
    app.relaunch();
    app.quit();
  }

  applyOnQuit() {
    if (this.current.kind === 'mac' && this.current.state === 'ready') this.applyMac(false);
  }

  private applyMac(reopen: boolean) {
    const bundle = macBundle(process.execPath);
    const next = this.staged[0];
    if (!bundle || !next) return;
    this.current = { ...this.current, state: 'installing' };
    spawn('/bin/sh', ['-c', MAC_SWAP_SCRIPT, 'lupa-update', String(process.pid), bundle, next, reopen ? '1' : '0'], {
      detached: true,
      stdio: 'ignore',
    }).unref();
  }
}

export const RELEASES_URL = `https://github.com/${UPDATE_REPO}/releases/latest`;
