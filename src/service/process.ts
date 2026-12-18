import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, extname, join, resolve } from 'node:path';

export type RunOptions = {
  input?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  mergeStderr?: boolean;
};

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
const running = new Set<ReturnType<typeof spawn>>();

export function killRunningCommands() {
  for (const child of running) child.kill('SIGTERM');
}

type Platform = NodeJS.Platform;

function extraToolDirs(platform: Platform, home: string, env: NodeJS.ProcessEnv) {
  if (platform === 'win32') {
    const appData = env.APPDATA ?? join(home, 'AppData', 'Roaming');
    const localAppData = env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
    const programFiles = env.ProgramFiles ?? 'C:\\Program Files';
    return [
      join(home, '.local', 'bin'),
      join(appData, 'npm'),
      join(localAppData, 'Programs', 'Ollama'),
      join(programFiles, 'GitHub CLI'),
      join(programFiles, 'nodejs'),
    ];
  }
  const common = [join(home, '.local', 'bin'), join(home, '.npm-global', 'bin'), join(home, '.bun', 'bin'), join(home, 'bin')];
  if (platform === 'darwin') return [...common, '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/usr/bin', '/bin'];
  return [...common, '/usr/local/bin', '/usr/bin', '/bin'];
}

export function toolPath(current = process.env.PATH ?? '', platform: Platform = process.platform, env: NodeJS.ProcessEnv = process.env) {
  const separator = platform === 'win32' ? ';' : delimiter;
  const parts = current.split(separator).filter(Boolean);
  for (const dir of extraToolDirs(platform, homedir(), env)) if (!parts.includes(dir)) parts.push(dir);
  return parts.join(separator);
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
  const found = extname(command) ? find(command, ['']) : find(command, ['.exe', '.cmd', '.bat']);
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
    const child = spawn(target.command, target.args, {
      cwd: options.cwd ?? tmpdir(),
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    running.add(child);
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let size = 0;
    let failure: string | undefined;
    const timer = setTimeout(() => {
      failure = 'TIMEOUT';
      child.kill('SIGTERM');
    }, options.timeoutMs ?? 60_000);
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OUTPUT_BYTES) {
        failure = 'OUTPUT_LIMIT';
        child.kill('SIGTERM');
      } else stdout.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.reduce((n, c) => n + c.length, 0) < 64_000) stderr.push(chunk);
    });
    child.stdin.on('error', () => undefined);
    child.on('error', (error: NodeJS.ErrnoException) => {
      running.delete(child);
      clearTimeout(timer);
      reject(new CommandError(error.code === 'ENOENT' ? 'MISSING_TOOL' : 'SPAWN_FAILED', command));
    });
    child.on('close', (code) => {
      running.delete(child);
      clearTimeout(timer);
      const detail = Buffer.concat(stderr).toString('utf8').trim();
      if (failure) reject(new CommandError(failure, detail));
      else if (code === 0) done(Buffer.concat(stdout).toString('utf8') + (options.mergeStderr ? '\n' + detail : ''));
      else reject(new CommandError('EXIT_' + code, detail || Buffer.concat(stdout).toString('utf8').slice(0, 2000)));
    });
    child.stdin.end(options.input ?? '');
  });
