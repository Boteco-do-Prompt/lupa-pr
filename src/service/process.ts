import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export type RunOptions = {
  input?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  mergeStderr?: boolean;
  signal?: AbortSignal;
};

export class CancelledError extends Error {
  constructor(message = 'Execução cancelada.') {
    super(message);
  }
}

export function isCancelled(error: unknown) {
  return error instanceof CancelledError || (error instanceof CommandError && error.code === 'ABORTED');
}

export type Runner = (command: string, args: string[], options?: RunOptions) => Promise<string>;

export class CommandError extends Error {
  constructor(
    readonly code: string,
    readonly detail = '',
  ) {
    super(code);
  }
}

const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
const KILL_GRACE_MS = 2_000;
type Child = ReturnType<typeof spawn>;
const running = new Set<Child>();
let refusing = false;

export function refuseNewProcesses() {
  refusing = true;
}

export function startProcess(command: string, args: string[], options: { cwd?: string; env: NodeJS.ProcessEnv }) {
  if (refusing) throw new CancelledError();
  const child = spawn(command, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
  running.add(child);
  child.on('error', () => running.delete(child));
  child.on('close', () => running.delete(child));
  return child;
}

export function signalTree(child: Child, signal: 'SIGTERM' | 'SIGKILL') {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    return;
  }
}

export async function stopRunningCommands(graceMs = KILL_GRACE_MS) {
  const children = [...running];
  if (!children.length) return;
  const closed = Promise.all(children.map((child) => new Promise<void>((done) => child.once('close', () => done()))));
  for (const child of children) signalTree(child, 'SIGTERM');
  await Promise.race([closed, delay(graceMs)]);
  for (const child of children) if (process.platform !== 'win32' || running.has(child)) signalTree(child, 'SIGKILL');
}

type Platform = NodeJS.Platform;

type DirLister = (dir: string) => string[];

const listDir: DirLister = (dir) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

const versionKey = (name: string) => name.replace(/^v/, '').split(/[.-]/).map((n) => Number(n) || 0);

function newestFirst(names: string[]) {
  return [...names].sort((a, b) => {
    const x = versionKey(a);
    const y = versionKey(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
    return 0;
  });
}

function versionDirs(root: string, suffix: string[], list: DirLister) {
  return newestFirst(list(root)).map((v) => join(root, v, ...suffix));
}

export function knownToolDirs(platform: Platform, home: string, env: NodeJS.ProcessEnv, list: DirLister = listDir) {
  if (platform === 'win32') {
    const appData = env.APPDATA ?? join(home, 'AppData', 'Roaming');
    const localAppData = env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
    const programFiles = env.ProgramFiles ?? 'C:\\Program Files';
    return [
      join(home, '.local', 'bin'),
      join(appData, 'npm'),
      ...(env.NPM_CONFIG_PREFIX ? [env.NPM_CONFIG_PREFIX] : []),
      join(localAppData, 'Programs', 'Ollama'),
      join(programFiles, 'GitHub CLI'),
      join(programFiles, 'nodejs'),
      join(localAppData, 'Volta', 'bin'),
      join(programFiles, 'Volta'),
      env.PNPM_HOME ?? join(localAppData, 'pnpm'),
      join(home, 'scoop', 'shims'),
      join(home, '.bun', 'bin'),
      join(localAppData, 'Microsoft', 'WinGet', 'Links'),
      ...versionDirs(env.NVM_HOME ?? join(appData, 'nvm'), [], list),
    ];
  }
  const nvm = env.NVM_DIR ?? join(home, '.nvm');
  const fnm = env.FNM_DIR ?? join(home, '.local', 'share', 'fnm');
  const pnpm = env.PNPM_HOME ?? (platform === 'darwin' ? join(home, 'Library', 'pnpm') : join(home, '.local', 'share', 'pnpm'));
  const dirs = [
    join(home, '.local', 'bin'),
    join(home, '.claude', 'local'),
    ...(env.NPM_CONFIG_PREFIX ? [join(env.NPM_CONFIG_PREFIX, 'bin')] : []),
    join(home, '.npm-global', 'bin'),
    join(home, '.volta', 'bin'),
    pnpm,
    join(home, '.bun', 'bin'),
    join(home, '.yarn', 'bin'),
    join(home, '.config', 'yarn', 'global', 'node_modules', '.bin'),
    join(home, '.asdf', 'shims'),
    join(home, '.local', 'share', 'mise', 'shims'),
    join(fnm, 'aliases', 'default', 'bin'),
    ...versionDirs(join(nvm, 'versions', 'node'), ['bin'], list),
    ...versionDirs(join(fnm, 'node-versions'), ['installation', 'bin'], list),
    join(home, '.cargo', 'bin'),
    join(home, 'bin'),
  ];
  if (platform === 'darwin') return [...dirs, '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/usr/bin', '/bin'];
  return [...dirs, '/home/linuxbrew/.linuxbrew/bin', join(home, '.linuxbrew', 'bin'), '/snap/bin', '/usr/local/bin', '/usr/bin', '/bin'];
}

export type PathSource = 'path' | 'shell' | 'known';
export type ShellPathState = { status: 'pending' | 'ok' | 'skipped' | 'failed'; detail: string; dirs: number };

let shellPath: string[] = [];
let shellState: ShellPathState = { status: 'pending', detail: 'Ainda não consultado.', dirs: 0 };
let shellLoading: Promise<ShellPathState> | undefined;

export function shellPathState() {
  return shellState;
}

const SHELLS = new Set(['bash', 'zsh', 'fish', 'ksh', 'sh', 'dash']);
const SHELL_TIMEOUT_MS = 10_000;

export function loadShellPath(run: Runner = runCommand, env: NodeJS.ProcessEnv = process.env, platform: Platform = process.platform) {
  shellLoading ??= (async () => {
    if (platform === 'win32') {
      const dirs = await windowsRegistryPath(run, env);
      shellPath = dirs;
      shellState = dirs.length
        ? { status: 'ok', detail: 'PATH lido do registro do Windows (usuário e sistema).', dirs: dirs.length }
        : { status: 'skipped', detail: 'Não foi possível ler o PATH do registro do Windows.', dirs: 0 };
      return shellState;
    }
    const shell = env.SHELL ?? '';
    if (!shell || !SHELLS.has(basename(shell))) {
      shellState = { status: 'skipped', detail: shell ? `Shell ${basename(shell)} não suportado para ler o PATH.` : 'A variável SHELL não está definida.', dirs: 0 };
      return shellState;
    }
    const marker = `__LUPA_${randomUUID().replaceAll('-', '')}__`;
    const script = `printf '%s' '${marker}'; printf '%s' "$PATH"; printf '%s' '${marker}'`;
    try {
      const out = await run(shell, ['-ilc', script], {
        env: { ...env, LUPA_RESOLVING_ENVIRONMENT: '1', TERM: 'dumb' },
        timeoutMs: SHELL_TIMEOUT_MS,
      });
      const value = out.split(marker)[1] ?? '';
      shellPath = value.split(':').filter((d) => d.startsWith('/'));
      shellState = shellPath.length
        ? { status: 'ok', detail: `PATH lido do shell de login (${basename(shell)}).`, dirs: shellPath.length }
        : { status: 'failed', detail: `O shell ${basename(shell)} não devolveu um PATH.`, dirs: 0 };
    } catch (error) {
      const code = error instanceof CommandError ? error.code : 'ERRO';
      shellState = {
        status: 'failed',
        detail: code === 'TIMEOUT' ? `O shell ${basename(shell)} demorou mais de ${SHELL_TIMEOUT_MS / 1000} s para iniciar.` : `Não foi possível iniciar ${basename(shell)} (${code}).`,
        dirs: 0,
      };
    }
    return shellState;
  })();
  return shellLoading;
}

export function resetShellPath() {
  shellLoading = undefined;
  shellPath = [];
  shellState = { status: 'pending', detail: 'Ainda não consultado.', dirs: 0 };
}

const REG_KEYS = ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'];

async function windowsRegistryPath(run: Runner, env: NodeJS.ProcessEnv) {
  const dirs: string[] = [];
  for (const key of REG_KEYS) {
    try {
      const out = await run('reg', ['query', key, '/v', 'Path'], { timeoutMs: 5_000 });
      const value = /\sPath\s+REG_(?:EXPAND_)?SZ\s+(.*)$/im.exec(out)?.[1] ?? '';
      const expanded = value.replace(/%([^%]+)%/g, (m, name: string) => env[Object.keys(env).find((k) => k.toUpperCase() === name.toUpperCase()) ?? ''] ?? m);
      dirs.push(...expanded.split(';').map((d) => d.trim()).filter(Boolean));
    } catch {
      continue;
    }
  }
  return dirs;
}

export function searchDirs(current = process.env.PATH ?? '', platform: Platform = process.platform, env: NodeJS.ProcessEnv = process.env, list: DirLister = listDir) {
  const separator = platform === 'win32' ? ';' : delimiter;
  const seen = new Set<string>();
  const result: { dir: string; source: PathSource }[] = [];
  const add = (dir: string, source: PathSource) => {
    if (!dir || seen.has(dir)) return;
    seen.add(dir);
    result.push({ dir, source });
  };
  for (const dir of current.split(separator)) add(dir, 'path');
  for (const dir of shellPath) add(dir, 'shell');
  for (const dir of knownToolDirs(platform, homedir(), env, list)) add(dir, 'known');
  return result;
}

export function toolPath(current = process.env.PATH ?? '', platform: Platform = process.platform, env: NodeJS.ProcessEnv = process.env) {
  const separator = platform === 'win32' ? ';' : delimiter;
  return searchDirs(current, platform, env)
    .map((d) => d.dir)
    .join(separator);
}

export type Located = { path: string; source: PathSource | 'custom' };

const WINDOWS_EXTENSIONS = ['.exe', '.cmd', '.bat'];

function runnable(file: string, platform: Platform) {
  try {
    if (!statSync(file).isFile()) return false;
    if (platform !== 'win32') accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function checkExecutable(file: string, platform: Platform = process.platform): string | null {
  if (!existsSync(file)) return 'O arquivo não existe.';
  try {
    if (!statSync(file).isFile()) return 'O caminho não aponta para um arquivo.';
  } catch {
    return 'Não foi possível ler o arquivo.';
  }
  if (platform === 'win32') return /\.(exe|cmd|bat)$/i.test(file) ? null : 'No Windows, informe um arquivo .exe ou .cmd.';
  try {
    accessSync(file, constants.X_OK);
    return null;
  } catch {
    return 'O arquivo não tem permissão de execução.';
  }
}

export function locateExecutable(name: string, platform: Platform = process.platform, env: NodeJS.ProcessEnv = process.env): Located | null {
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const names = platform === 'win32' && !extname(name) ? WINDOWS_EXTENSIONS.map((ext) => name + ext) : [name];
  for (const { dir, source } of searchDirs(env[pathKey] ?? '', platform, env)) {
    for (const candidate of names) {
      const file = join(dir, candidate);
      if (runnable(file, platform)) return { path: file, source };
    }
  }
  return null;
}

export function pathWith(dir: string, env: NodeJS.ProcessEnv = process.env, platform: Platform = process.platform) {
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const separator = platform === 'win32' ? ';' : delimiter;
  const rest = (env[pathKey] ?? '').split(separator).filter((d) => d && d !== dir);
  return { ...env, [pathKey]: [dir, ...rest].join(separator) };
}

const NPM_SHIM_TARGET = /"%(?:~dp0|dp0%)\\?([^"]+\.(?:c?js|mjs))"/i;

export type ResolvedCommand = { command: string; args: string[] };

export function resolveWindowsCommand(
  command: string,
  args: string[],
  path: string,
  fs: { exists: (file: string) => boolean; read: (file: string) => string } = { exists: existsSync, read: (file) => readFileSync(file, 'utf8') },
): ResolvedCommand {
  const dirs = path.split(';').filter(Boolean);
  const find = (name: string, extensions: string[]) => {
    for (const dir of dirs) for (const ext of extensions) if (fs.exists(join(dir, name + ext))) return join(dir, name + ext);
    return null;
  };
  const absolute = /^[A-Za-z]:[\\/]|^\\\\|^\//.test(command);
  const found = absolute
    ? fs.exists(command)
      ? command
      : null
    : extname(command)
      ? find(command, [''])
      : find(command, WINDOWS_EXTENSIONS);
  if (!found) throw new CommandError('MISSING_TOOL', command);
  if (/\.exe$/i.test(found)) return { command: found, args };
  const target = NPM_SHIM_TARGET.exec(fs.read(found))?.[1];
  if (!target) throw new CommandError('UNSUPPORTED_TOOL', found);
  const script = resolve(dirname(found), target.replaceAll('\\', '/'));
  const localNode = join(dirname(found), 'node.exe');
  const node = fs.exists(localNode) ? localNode : find('node', ['.exe']);
  if (!node) throw new CommandError('MISSING_TOOL', 'node');
  return { command: node, args: [script, ...args] };
}

function commandEnv(env: NodeJS.ProcessEnv) {
  if (process.platform !== 'win32') return { ...env, PATH: toolPath(env.PATH) };
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'Path';
  const rest = Object.fromEntries(Object.entries(env).filter(([k]) => k.toUpperCase() !== 'PATH'));
  return { ...rest, [pathKey]: toolPath(env[pathKey]) };
}

export const runCommand: Runner = (command, args, options = {}) =>
  new Promise((done, reject) => {
    if (options.signal?.aborted) {
      reject(new CancelledError());
      return;
    }
    const env = commandEnv(options.env ?? process.env);
    let target: ResolvedCommand = { command, args };
    if (process.platform === 'win32') {
      try {
        target = resolveWindowsCommand(command, args, String(Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? ''));
      } catch (error) {
        reject(error);
        return;
      }
    }
    const child = startProcess(target.command, target.args, { cwd: options.cwd ?? tmpdir(), env });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let size = 0;
    let failure: string | undefined;
    const timer = setTimeout(() => {
      failure = 'TIMEOUT';
      signalTree(child, 'SIGTERM');
    }, options.timeoutMs ?? 60_000);
    const abort = () => {
      failure = 'ABORTED';
      signalTree(child, 'SIGTERM');
    };
    options.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OUTPUT_BYTES) {
        failure = 'OUTPUT_LIMIT';
        signalTree(child, 'SIGTERM');
      } else stdout.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.reduce((n, c) => n + c.length, 0) < 64_000) stderr.push(chunk);
    });
    child.stdin.on('error', () => undefined);
    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      const code = error.code === 'ENOENT' ? 'MISSING_TOOL' : error.code === 'EACCES' ? 'NOT_EXECUTABLE' : 'SPAWN_FAILED';
      reject(new CommandError(code, command));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      const detail = Buffer.concat(stderr).toString('utf8').trim();
      if (failure === 'ABORTED') reject(new CancelledError());
      else if (failure) reject(new CommandError(failure, detail));
      else if (code === 0) done(Buffer.concat(stdout).toString('utf8') + (options.mergeStderr ? '\n' + detail : ''));
      else reject(new CommandError('EXIT_' + code, detail || Buffer.concat(stdout).toString('utf8').slice(0, 2000)));
    });
    child.stdin.end(options.input ?? '');
  });
