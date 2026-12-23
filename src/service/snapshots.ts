import { compareSnapshots, pathMatcher, snapshotFromDiff, splitDiff, snapshotFromFiles, type Snapshot, type SnapshotChange } from './diff.ts';
import { GitHub, isFatal, type PullRef } from './github.ts';
import { CancelledError, isCancelled } from './process.ts';
import { prKey, Store, type PullFacts } from './store.ts';
import { errorText } from './text.ts';
import type { Settings } from './types.ts';

const MAX_DIFF_CACHE = 5;

export class SnapshotReader {
  private readonly diffs = new Map<string, string>();
  private readonly compareFailed = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly github: GitHub,
  ) {}

  forget() {
    this.diffs.clear();
    this.compareFailed.clear();
  }

  async pullDiff(ref: PullRef, headSha: string, signal?: AbortSignal) {
    const id = `${prKey(ref.repo, ref.number)}@${headSha}`;
    const cached = this.diffs.get(id);
    if (cached !== undefined) return cached;
    const diff = await this.github.diff(ref, signal);
    if (signal?.aborted) throw new CancelledError();
    const actual = await this.github.pull(ref, signal);
    if (signal?.aborted) throw new CancelledError();
    if (actual.headSha !== headSha || !actual.open || actual.merged) {
      this.store.upsertPull(actual);
      throw new CancelledError('A PR mudou durante a leitura do diff. O conteúdo antigo foi descartado.');
    }
    this.diffs.set(id, diff);
    while (this.diffs.size > MAX_DIFF_CACHE) this.diffs.delete(this.diffs.keys().next().value!);
    return diff;
  }

  private async headSnapshot(facts: PullFacts, signal?: AbortSignal): Promise<Snapshot | null> {
    try {
      const snapshot = snapshotFromDiff(await this.pullDiff(facts, facts.headSha, signal));
      this.store.saveSnapshot(facts.key, facts.headSha, snapshot);
      return snapshot;
    } catch (error) {
      if (isCancelled(error) || signal?.aborted) return null;
      if (isFatal(error)) throw error;
      this.store.log('warn', `${facts.key}: não foi possível ler o diff para comparar (${errorText(error)}).`);
      return null;
    }
  }

  async snapshotAt(facts: PullFacts, sha: string, signal?: AbortSignal): Promise<Snapshot | null> {
    const id = `${facts.key}@${sha}`;
    if (this.compareFailed.has(id) || !facts.baseRef) return null;
    try {
      const snapshot = snapshotFromFiles(await this.github.compareFiles(facts.repo, facts.baseRef, sha, signal));
      this.store.saveSnapshot(facts.key, sha, snapshot);
      return snapshot;
    } catch (error) {
      if (isCancelled(error) || signal?.aborted) return null;
      if (isFatal(error)) throw error;
      this.compareFailed.add(id);
      this.store.log('warn', `${facts.key}: não foi possível comparar com o commit ${sha.slice(0, 7)} da última revisão (${errorText(error)}). A próxima revisão será completa.`);
      return null;
    }
  }

  async patchesAt(facts: PullFacts, sha: string, signal?: AbortSignal): Promise<Map<string, string>> {
    const cached = this.diffs.get(`${facts.key}@${sha}`);
    if (cached !== undefined) return new Map(splitDiff(cached).map((s) => [s.path, s.text]));
    try {
      const files = await this.github.compareFiles(facts.repo, facts.baseRef, sha, signal);
      return new Map(files.flatMap((f) => (f.patch ? [[f.filename, f.patch]] : [])));
    } catch (error) {
      if (signal?.aborted) throw new CancelledError();
      if (isCancelled(error) || isFatal(error)) throw error;
      return new Map();
    }
  }

  async changeSince(facts: PullFacts, sha: string, settings: Settings, network: boolean, signal?: AbortSignal): Promise<SnapshotChange | null | undefined> {
    const ignored = pathMatcher(settings.ignoredPaths);
    const after = this.store.snapshot(facts.key, facts.headSha) ?? (network ? await this.headSnapshot(facts, signal) : null);
    if (signal?.aborted || (network && !after)) return null;
    const before = this.store.snapshot(facts.key, sha) ?? (network ? await this.snapshotAt(facts, sha, signal) : null);
    if (!after || !before) return network ? null : undefined;
    return compareSnapshots(before, after, ignored);
  }
}
