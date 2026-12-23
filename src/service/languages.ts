export type Language = { id: string; name: string; extensions: string[]; manifests: string[] };

export const LANGUAGE_FOCUS = 'language';

const nodeManifests = ['package.json'];

export const languages: Language[] = [
  { id: 'typescript', name: 'TypeScript', extensions: ['ts', 'tsx', 'mts', 'cts'], manifests: [...nodeManifests, 'tsconfig.json', 'tsconfig.base.json'] },
  { id: 'python', name: 'Python', extensions: ['py', 'pyi'], manifests: ['pyproject.toml', 'setup.cfg', '.python-version'] },
  { id: 'go', name: 'Go', extensions: ['go'], manifests: ['go.mod'] },
  { id: 'java', name: 'Java', extensions: ['java'], manifests: ['pom.xml', 'build.gradle', 'build.gradle.kts'] },
  { id: 'csharp', name: 'C#', extensions: ['cs'], manifests: ['Directory.Build.props', 'global.json'] },
];

const JAVASCRIPT = /\.(?:jsx?|mjs|cjs|vue|svelte)$/i;

export function languagesOf(paths: readonly string[]): Language[] {
  const extensions = new Set(paths.map((p) => /\.([a-z0-9]+)$/i.exec(p)?.[1]?.toLowerCase()).filter(Boolean));
  return languages.filter((l) => l.extensions.some((e) => extensions.has(e)));
}

export function manifestsFor(paths: readonly string[]): string[] {
  const own = languagesOf(paths).flatMap((l) => l.manifests);
  const node = paths.some((p) => JAVASCRIPT.test(p)) ? nodeManifests : [];
  const changed = new Set(paths);
  return [...new Set([...own, ...node])].filter((p) => !changed.has(p));
}
