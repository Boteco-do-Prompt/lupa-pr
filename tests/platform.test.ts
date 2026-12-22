import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { CommandError, isCancelled, refuseNewProcesses, resolveWindowsCommand, runCommand, stopRunningCommands, toolPath } from '../src/service/process.ts';

const fakeFs = (files: Record<string, string>) => ({
  exists: (file: string) => file in files,
  read: (file: string) => files[file] ?? '',
});

test('windows: executável nativo roda direto e atalho do npm vira node + script, sem shell', () => {
  const files = {
    'C:/bin/gh.exe': '',
    'C:/npm/claude.cmd': '@ECHO off\r\nGOTO start\r\n:start\r\n"%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n',
    'C:/npm/node.exe': '',
    'C:/tools/estranho.cmd': 'echo oi',
    'C:/apenas/codex.cmd': '"%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
  };
  const fs = fakeFs(files);
  assert.deepEqual(resolveWindowsCommand('gh', ['api', 'user'], 'C:/bin;C:/npm', fs), { command: 'C:/bin/gh.exe', args: ['api', 'user'] });
  const claude = resolveWindowsCommand('claude', ['-p', '--tools', ''], 'C:/bin;C:/npm', fs);
  assert.equal(claude.command, 'C:/npm/node.exe');
  assert.match(claude.args[0]!, /node_modules\/@anthropic-ai\/claude-code\/cli\.js$/);
  assert.deepEqual(claude.args.slice(1), ['-p', '--tools', '']);
  assert.throws(() => resolveWindowsCommand('codex', [], 'C:/apenas', fs), (e) => e instanceof CommandError && e.code === 'MISSING_TOOL' && e.detail === 'node');
  assert.equal(resolveWindowsCommand('codex', [], 'C:/apenas;C:/npm', fs).command, 'C:/npm/node.exe');
  assert.throws(() => resolveWindowsCommand('estranho', [], 'C:/tools', fs), (e) => e instanceof CommandError && e.code === 'UNSUPPORTED_TOOL');
  assert.throws(() => resolveWindowsCommand('ollama', [], 'C:/bin', fs), (e) => e instanceof CommandError && e.code === 'MISSING_TOOL');
});

test('PATH ganha as pastas de ferramentas de cada sistema', () => {
  assert.match(toolPath('/usr/bin', 'darwin', {}), /\/opt\/homebrew\/bin/);
  assert.doesNotMatch(toolPath('/usr/bin', 'linux', {}), /homebrew/);
  const win = toolPath('C:\\Windows', 'win32', { APPDATA: 'C:\\Users\\u\\AppData\\Roaming', ProgramFiles: 'C:\\Program Files' });
  assert.ok(win.startsWith('C:\\Windows;'));
  assert.ok(win.split(';').some((p) => p.endsWith('npm')));
  assert.ok(win.split(';').some((p) => p.includes('GitHub CLI')));
});

test('versão da release segue os Conventional Commits desde a última tag', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lupa-versao-'));
  const script = join(process.cwd(), 'tools', 'next-version.mjs');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  const next = () => execFileSync('node', [script], { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '' } });
  const commit = (message: string) => git('commit', '--allow-empty', '-q', '-m', message);
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'teste@example.com');
    git('config', 'user.name', 'Teste');
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '0.1.0' }));
    commit('feat(app): cria o app');
    assert.equal(next(), 'version=0.1.0\nrelease=true\n');
    git('tag', 'v0.1.0');
    assert.equal(next(), 'version=0.1.0\nrelease=false\n');
    commit('fix(ui): corrige a tabela');
    assert.equal(next(), 'version=0.1.1\nrelease=true\n');
    commit('feat(prompts): adiciona foco');
    assert.equal(next(), 'version=0.2.0\nrelease=true\n');
    git('tag', 'v0.2.0');
    commit('refactor(service)!: muda o formato do banco');
    assert.equal(next(), 'version=0.3.0\nrelease=true\n');
    git('tag', 'v1.0.0');
    commit('chore: ajusta build\n\nBREAKING CHANGE: remove o zip');
    assert.equal(next(), 'version=2.0.0\nrelease=true\n');
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '3.0.0' }));
    assert.equal(next(), 'version=3.0.0\nrelease=true\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return !/^\d+ \(.*\) Z/.test(existsSync(`/proc/${pid}/stat`) ? readFileSync(`/proc/${pid}/stat`, 'utf8') : '');
  } catch {
    return false;
  }
};

async function until(condition: () => boolean, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) await delay(20);
  return condition();
}

const posixOnly = { skip: process.platform === 'win32' && 'usa sh' };

async function commandWithChild(prefix: string, signal?: AbortSignal) {
  const dir = mkdtempSync(join(tmpdir(), 'lupa-tree-'));
  const file = join(dir, 'pid');
  const outcome = runCommand('/bin/sh', ['-c', `${prefix} sleep 30 & echo $! > "$0"; wait; wait`, file], { signal }).then(
    () => 'terminou',
    (error: unknown) => error,
  );
  assert.ok(await until(() => existsSync(file) && readFileSync(file, 'utf8').trim() !== ''));
  const pid = Number(readFileSync(file, 'utf8'));
  assert.ok(isAlive(pid));
  rmSync(dir, { recursive: true });
  return { pid, outcome };
}

test('encerrar o app derruba o comando e os processos que ele abriu', posixOnly, async () => {
  const [first, second] = await Promise.all([commandWithChild(''), commandWithChild('')]);
  await stopRunningCommands();
  assert.ok(await until(() => !isAlive(first.pid) && !isAlive(second.pid)));
  assert.ok((await first.outcome) instanceof CommandError);
  await stopRunningCommands();
});

test('processo que ignora o pedido de saída é forçado depois da espera', posixOnly, async () => {
  const { pid, outcome } = await commandWithChild(`trap '' TERM;`);
  const started = Date.now();
  await stopRunningCommands(200);
  assert.ok(Date.now() - started >= 190);
  assert.ok(await until(() => !isAlive(pid)));
  assert.ok((await outcome) instanceof CommandError);
});

test('cancelar uma revisão também derruba os processos filhos do agente', posixOnly, async () => {
  const controller = new AbortController();
  const { pid, outcome } = await commandWithChild('', controller.signal);
  controller.abort();
  assert.ok(isCancelled(await outcome));
  assert.ok(await until(() => !isAlive(pid)));
});

test('depois do pedido de saída nenhum processo novo é aberto', posixOnly, async () => {
  assert.equal(await runCommand('/bin/echo', ['antes']), 'antes\n');
  refuseNewProcesses();
  await assert.rejects(runCommand('/bin/echo', ['depois']), (error) => isCancelled(error));
});
