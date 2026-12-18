import { spawn } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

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

export function toolPath(current = process.env.PATH ?? '') {
  const home = homedir();
  const extra = [
    join(home, '.local', 'bin'),
    join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, 'bin'),
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ];
  const parts = current.split(delimiter).filter(Boolean);
  for (const dir of extra) if (!parts.includes(dir)) parts.push(dir);
  return parts.join(delimiter);
}

export const runCommand: Runner = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? tmpdir(),
      env: { ...(options.env ?? process.env), PATH: toolPath(options.env?.PATH ?? process.env.PATH) },
      stdio: ['pipe', 'pipe', 'pipe'],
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
      else if (code === 0) resolve(Buffer.concat(stdout).toString('utf8') + (options.mergeStderr ? '\n' + detail : ''));
      else reject(new CommandError('EXIT_' + code, detail || Buffer.concat(stdout).toString('utf8').slice(0, 2000)));
    });
    child.stdin.end(options.input ?? '');
  });
