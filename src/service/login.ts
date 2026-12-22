import { spawn } from 'node:child_process';
import { isOutdatedGh, MISSING_GH, OUTDATED_GH } from './github.ts';
import { toolPath } from './process.ts';

export const DEVICE_URL = 'https://github.com/login/device';

export function parseDeviceCode(text: string) {
  return /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(text)?.[1] ?? null;
}

export type LoginFlow = { code: string; url: string; done: Promise<boolean>; cancel: () => void };

export function startGithubLogin(timeoutMs = 15 * 60_000): Promise<LoginFlow> {
  return new Promise((resolve, reject) => {
    const child = spawn('gh', ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'], {
      env: { ...process.env, PATH: toolPath(), GH_BROWSER: 'true', BROWSER: 'true', GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '';
    let announced = false;
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    const done = new Promise<boolean>((finish) => {
      child.on('close', (code) => {
        clearTimeout(timer);
        if (!announced) reject(Error(isOutdatedGh(output) ? OUTDATED_GH : output.trim().split('\n').at(-1) || 'Não foi possível iniciar o login do GitHub.'));
        finish(code === 0);
      });
    });
    const read = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      const code = parseDeviceCode(output);
      if (code && !announced) {
        announced = true;
        resolve({ code, url: DEVICE_URL, done, cancel: () => child.kill('SIGTERM') });
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.stdin.on('error', () => undefined);
    child.on('error', () => reject(Error(MISSING_GH)));
    child.stdin.end('\n');
  });
}
