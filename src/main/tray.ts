import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

export const TRAY_UPDATE_MS = 1_000;
const HOST_CHECK_MS = 1_000;
const HOST_QUERY_TIMEOUT_MS = 2_500;

const WATCHER = 'org.kde.StatusNotifierWatcher';
const WATCHER_PATH = '/StatusNotifierWatcher';
const HOST_PROPERTY = 'IsStatusNotifierHostRegistered';
const HOST_QUERIES: [string, string[]][] = [
  ['gdbus', ['call', '--session', '--timeout', '2', '--dest', WATCHER, '--object-path', WATCHER_PATH, '--method', 'org.freedesktop.DBus.Properties.Get', WATCHER, HOST_PROPERTY]],
  ['busctl', ['--user', '--timeout=2', 'get-property', WATCHER, WATCHER_PATH, WATCHER, HOST_PROPERTY]],
];

export type HostQuery = (command: string, args: string[]) => Promise<boolean | 'missing-tool'>;

const queryHost: HostQuery = (command, args) =>
  new Promise((resolve) => {
    execFile(command, args, { timeout: HOST_QUERY_TIMEOUT_MS }, (error, output) => {
      if (error?.code === 'ENOENT') resolve('missing-tool');
      else resolve(!error && /\btrue\b/.test(output));
    });
  });

export async function hasTrayHost(platform: NodeJS.Platform = process.platform, query: HostQuery = queryHost) {
  if (platform !== 'linux') return true;
  for (const [command, args] of HOST_QUERIES) {
    const answer = await query(command, args);
    if (answer !== 'missing-tool') return answer;
  }
  return false;
}

export type TrayItem = { type?: 'separator'; label?: string; enabled?: boolean; click?: () => void };
export type TrayView = { icon: string; toolTip: string; items: TrayItem[] };
export type TrayHandle = {
  setIcon: (name: string) => void;
  setToolTip: (text: string) => void;
  setItems: (items: TrayItem[]) => void;
  destroy: () => void;
};
export type TrayOptions = { create: (icon: string) => TrayHandle; view: () => TrayView; hasHost: () => Promise<boolean> };

export class AppTray {
  private handle: TrayHandle | undefined;
  private shown = { icon: '', toolTip: '', items: '' };
  private hosted = false;
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private changedAt = 0;

  constructor(private readonly options: TrayOptions) {}

  async available() {
    const hosted = await this.options.hasHost();
    if (this.closed) return false;
    if (!this.handle || (hosted && !this.hosted)) this.open(hosted);
    return hosted && !!this.handle;
  }

  async waitForHost(timeoutMs: number) {
    const deadline = Date.now() + timeoutMs;
    while (!this.closed && !(await this.options.hasHost()) && Date.now() < deadline) await delay(HOST_CHECK_MS);
    return this.available();
  }

  update() {
    if (!this.handle || this.timer) return;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        this.apply();
      },
      Math.max(0, this.changedAt + TRAY_UPDATE_MS - Date.now()),
    );
  }

  redraw() {
    this.shown.icon = '';
    this.update();
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.handle?.destroy();
    this.handle = undefined;
  }

  private open(hosted: boolean) {
    this.handle?.destroy();
    this.handle = undefined;
    const { icon } = this.options.view();
    try {
      this.handle = this.options.create(icon);
    } catch {
      return;
    }
    this.hosted = hosted;
    this.shown = { icon, toolTip: '', items: '' };
    this.changedAt = Date.now();
    this.apply();
  }

  private apply() {
    if (!this.handle) return;
    const { icon, toolTip, items } = this.options.view();
    const next = { icon, toolTip, items: JSON.stringify(items) };
    if (next.icon !== this.shown.icon) {
      this.handle.setIcon(icon);
      this.changedAt = Date.now();
    }
    if (next.toolTip !== this.shown.toolTip) this.handle.setToolTip(toolTip);
    if (next.items !== this.shown.items) this.handle.setItems(items);
    this.shown = next;
  }
}
