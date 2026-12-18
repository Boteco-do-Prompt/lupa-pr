import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const AUTOSTART_FLAG = '--autostart';

function autostartFile(name = 'lupa-pr') {
  const config = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(config, 'autostart', name + '.desktop');
}

function quote(arg: string) {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : '"' + arg.replace(/(["`$\\])/g, '\\$1') + '"';
}

export function desktopEntry(command: string[]) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Lupa PR',
    'Comment=Revisa automaticamente as PRs em que você é revisor',
    'Exec=' + [...command, AUTOSTART_FLAG].map(quote).join(' '),
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

export function setAutostart(enabled: boolean, command: string[]) {
  const file = autostartFile();
  if (!enabled) {
    if (existsSync(file)) rmSync(file);
    return;
  }
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, desktopEntry(command), { mode: 0o644 });
}

export function replaceLegacyAutostart(command: string[]) {
  const legacy = autostartFile('ai-reviewer');
  if (!existsSync(legacy)) return false;
  setAutostart(true, command);
  rmSync(legacy);
  return true;
}
