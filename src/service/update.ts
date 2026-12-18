import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { CommandError, type Runner } from './process.ts';
import type { UpdateKind } from './types.ts';

export const UPDATE_REPO = 'Boteco-do-Prompt/lupa-pr';
export const DEB_EXEC_PATH = '/usr/lib/lupa-pr/lupa-pr';


export type ReleaseAsset = { name: string; digest: string | null };
export type Release = { version: string; url: string; assets: ReleaseAsset[] };

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/;

export function compareVersions(a: string, b: string) {
  const x = VERSION.exec(a);
  const y = VERSION.exec(b);
  if (!x || !y) return 0;
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) > Number(y[i]) ? 1 : -1;
  return 0;
}

const releaseSchema = z.object({
  tag_name: z.string().regex(VERSION),
  html_url: z.string().url(),
  draft: z.boolean().catch(false),
  prerelease: z.boolean().catch(false),
  assets: z.array(z.object({ name: z.string(), digest: z.string().nullish() })).catch([]),
});

export function parseRelease(json: unknown): Release | null {
  const parsed = releaseSchema.safeParse(json);
  if (!parsed.success || parsed.data.draft || parsed.data.prerelease) return null;
  return {
    version: parsed.data.tag_name.replace(/^v/, ''),
    url: parsed.data.html_url,
    assets: parsed.data.assets.map((a) => ({ name: a.name, digest: a.digest ?? null })),
  };
}

export function updateAssets(release: Release, kind: UpdateKind, arch: string): ReleaseAsset[] | null {
  const v = release.version;
  const find = (test: (name: string) => boolean) => release.assets.filter((a) => test(a.name));
  const exact = (name: string) => find((n) => n === name);
  const picked =
    kind === 'deb' && arch === 'x64'
      ? exact(`lupa-pr_${v}_amd64.deb`)
      : kind === 'mac'
        ? exact(`Lupa-PR-${v}-macos-${arch}.zip`)
        : kind === 'squirrel' && arch === 'x64'
          ? [...exact('RELEASES'), ...find((n) => n.toLowerCase() === `lupa_pr-${v}-full.nupkg`)]
          : [];
  const expected = kind === 'squirrel' ? 2 : 1;
  return picked.length === expected ? picked : null;
}

export type KindProbe = {
  platform: NodeJS.Platform;
  packaged: boolean;
  execPath: string;
  exists: (file: string) => boolean;
  writable: (dir: string) => boolean;
};

export function macBundle(execPath: string) {
  const match = /^(.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath);
  return match ? match[1]! : null;
}

export function detectUpdateKind(probe: KindProbe): UpdateKind {
  if (!probe.packaged) return 'manual';
  if (probe.platform === 'win32') return probe.exists(join(probe.execPath, '..', '..', 'Update.exe')) ? 'squirrel' : 'manual';
  if (probe.platform === 'darwin') {
    const bundle = macBundle(probe.execPath);
    if (!bundle || bundle.includes('/AppTranslocation/')) return 'manual';
    return probe.writable(join(bundle, '..')) && probe.writable(bundle) ? 'mac' : 'manual';
  }
  if (probe.platform === 'linux' && probe.execPath === DEB_EXEC_PATH && probe.exists('/usr/bin/pkexec') && probe.exists('/usr/bin/apt-get')) return 'deb';
  return 'manual';
}

export async function latestRelease(run: Runner): Promise<Release | null> {
  try {
    const out = await run('gh', ['api', `repos/${UPDATE_REPO}/releases/latest`], { timeoutMs: 30_000 });
    return parseRelease(JSON.parse(out));
  } catch (error) {
    if (error instanceof CommandError && /not found|404/i.test(error.detail)) return null;
    throw error;
  }
}

export function sha256(file: string) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

export async function downloadAssets(run: Runner, release: Release, assets: ReleaseAsset[], dir: string) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  await run('gh', ['release', 'download', 'v' + release.version, '--repo', UPDATE_REPO, '--dir', dir, ...assets.flatMap((a) => ['--pattern', a.name])], {
    timeoutMs: 30 * 60_000,
  });
  return assets.map((asset) => {
    const file = join(dir, asset.name);
    if (!existsSync(file)) throw Error(`O arquivo ${asset.name} não foi baixado.`);
    const expected = asset.digest?.replace(/^sha256:/, '');
    if (expected && sha256(file) !== expected) {
      rmSync(dir, { recursive: true, force: true });
      throw Error(`O arquivo ${asset.name} chegou diferente do publicado. A atualização foi descartada.`);
    }
    return file;
  });
}

export const MAC_SWAP_SCRIPT = [
  'pid="$1"; app="$2"; next="$3"; reopen="$4"',
  'while kill -0 "$pid" 2>/dev/null; do sleep 1; done',
  'rm -rf "$app.old"',
  'if mv "$app" "$app.old"; then',
  '  if mv "$next" "$app"; then rm -rf "$app.old"; else mv "$app.old" "$app"; fi',
  'fi',
  'if [ "$reopen" = 1 ]; then open "$app"; fi',
].join('\n');
