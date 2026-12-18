import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CommandError, type Runner } from '../src/service/process.ts';
import { normalizeSettings } from '../src/service/settings.ts';
import {
  compareVersions,
  DEB_EXEC_PATH,
  detectUpdateKind,
  downloadAssets,
  latestRelease,
  MAC_SWAP_SCRIPT,
  parseRelease,
  updateAssets,
  type Release,
} from '../src/service/update.ts';

const releaseJson = (version: string, names: string[]) => ({
  tag_name: 'v' + version,
  html_url: `https://github.com/Boteco-do-Prompt/lupa-pr/releases/tag/v${version}`,
  draft: false,
  prerelease: false,
  assets: names.map((name) => ({ name, digest: null })),
});

const allAssets = (v: string) => [
  `lupa-pr_${v}_amd64.deb`,
  `Lupa-PR-${v}-macos-arm64.dmg`,
  `Lupa-PR-${v}-macos-arm64.zip`,
  `Lupa-PR-${v}-macos-x64.dmg`,
  `Lupa-PR-${v}-macos-x64.zip`,
  `Lupa-PR-${v}-windows-x64-Setup.exe`,
  'RELEASES',
  `lupa_pr-${v}-full.nupkg`,
];

test('atualização: compara versões e escolhe os arquivos certos de cada instalação', () => {
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('v1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('0.1.0', '0.1.1'), -1);
  assert.equal(parseRelease({ ...releaseJson('1.0.0', []), prerelease: true }), null);
  assert.equal(parseRelease({ tag_name: 'nightly' }), null);
  const release = parseRelease(releaseJson('0.2.0', allAssets('0.2.0')))!;
  assert.equal(release.version, '0.2.0');
  const names = (kind: Parameters<typeof updateAssets>[1], arch: string) => updateAssets(release, kind, arch)?.map((a) => a.name) ?? null;
  assert.deepEqual(names('deb', 'x64'), ['lupa-pr_0.2.0_amd64.deb']);
  assert.deepEqual(names('mac', 'arm64'), ['Lupa-PR-0.2.0-macos-arm64.zip']);
  assert.deepEqual(names('mac', 'x64'), ['Lupa-PR-0.2.0-macos-x64.zip']);
  assert.deepEqual(names('squirrel', 'x64'), ['RELEASES', 'lupa_pr-0.2.0-full.nupkg']);
  assert.equal(names('deb', 'arm64'), null);
  assert.equal(names('manual', 'x64'), null);
  const incomplete = parseRelease(releaseJson('0.2.0', ['RELEASES']))!;
  assert.equal(updateAssets(incomplete, 'squirrel', 'x64'), null);
});

test('atualização: só se atualiza sozinho onde dá para trocar o app', () => {
  const probe = { platform: 'linux' as NodeJS.Platform, packaged: true, execPath: DEB_EXEC_PATH, exists: () => true, writable: () => true };
  assert.equal(detectUpdateKind(probe), 'deb');
  assert.equal(detectUpdateKind({ ...probe, packaged: false }), 'manual');
  assert.equal(detectUpdateKind({ ...probe, execPath: '/home/u/Lupa PR-linux-x64/lupa-pr' }), 'manual');
  assert.equal(detectUpdateKind({ ...probe, exists: (f) => f !== '/usr/bin/pkexec' }), 'manual');
  const mac = { ...probe, platform: 'darwin' as NodeJS.Platform, execPath: '/Applications/Lupa PR.app/Contents/MacOS/Lupa PR' };
  assert.equal(detectUpdateKind(mac), 'mac');
  assert.equal(detectUpdateKind({ ...mac, writable: () => false }), 'manual');
  assert.equal(detectUpdateKind({ ...mac, execPath: '/private/var/folders/x/AppTranslocation/1/d/Lupa PR.app/Contents/MacOS/Lupa PR' }), 'manual');
  const win = { ...probe, platform: 'win32' as NodeJS.Platform, execPath: 'C:/Users/u/AppData/Local/lupa_pr/app-0.1.0/lupa-pr.exe' };
  assert.equal(detectUpdateKind({ ...win, exists: (f) => f.replaceAll('\\', '/').endsWith('lupa_pr/Update.exe') }), 'squirrel');
  assert.equal(detectUpdateKind({ ...win, exists: () => false }), 'manual');
  assert.equal(normalizeSettings({}).autoUpdate, true);
});

test('atualização: baixa pela gh, confere o SHA-256 e descarta arquivo adulterado', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lupa-update-'));
  const content = 'pacote';
  const digest = 'sha256:' + createHash('sha256').update(content).digest('hex');
  const calls: string[][] = [];
  let served = content;
  const run: Runner = async (command, args) => {
    calls.push([command, ...args]);
    if (args[0] === 'api') {
      if (served === 'none') throw new CommandError('EXIT_1', 'gh: Not Found (HTTP 404)');
      return JSON.stringify({ ...releaseJson('0.3.0', ['lupa-pr_0.3.0_amd64.deb']), assets: [{ name: 'lupa-pr_0.3.0_amd64.deb', digest }] });
    }
    const target = args[args.indexOf('--dir') + 1]!;
    writeFileSync(join(target, args[args.indexOf('--pattern') + 1]!), served);
    return '';
  };
  try {
    const release = (await latestRelease(run)) as Release;
    assert.deepEqual(calls[0], ['gh', 'api', 'repos/Boteco-do-Prompt/lupa-pr/releases/latest']);
    const assets = updateAssets(release, 'deb', 'x64')!;
    const [file] = await downloadAssets(run, release, assets, join(dir, '0.3.0'));
    assert.equal(readFileSync(file!, 'utf8'), content);
    assert.deepEqual(calls[1]!.slice(0, 4), ['gh', 'release', 'download', 'v0.3.0']);
    assert.ok(calls[1]!.includes('--pattern'));
    served = 'adulterado';
    await assert.rejects(downloadAssets(run, release, assets, join(dir, '0.3.0')), /diferente do publicado/);
    assert.equal(existsSync(join(dir, '0.3.0')), false);
    served = 'none';
    assert.equal(await latestRelease(run), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('atualização no macOS: o script espera o app fechar e troca o pacote, voltando atrás se falhar', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lupa-swap-'));
  const app = join(dir, 'Lupa PR.app');
  const next = join(dir, 'staged', 'Lupa PR.app');
  try {
    mkdirSync(app, { recursive: true });
    writeFileSync(join(app, 'version'), '0.1.0');
    mkdirSync(next, { recursive: true });
    writeFileSync(join(next, 'version'), '0.2.0');
    const finished = spawnSync('true').pid!;
    execFileSync('/bin/sh', ['-c', MAC_SWAP_SCRIPT, 'lupa-update', String(finished), app, next, '0']);
    assert.equal(readFileSync(join(app, 'version'), 'utf8'), '0.2.0');
    assert.equal(existsSync(app + '.old'), false);
    execFileSync('/bin/sh', ['-c', MAC_SWAP_SCRIPT, 'lupa-update', String(finished), app, join(dir, 'nao-existe'), '0']);
    assert.equal(readFileSync(join(app, 'version'), 'utf8'), '0.2.0');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
