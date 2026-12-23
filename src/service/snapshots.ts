import { compareSnapshots, pathMatcher, snapshotFromDiff, snapshotFromFiles, type Snapshot, type SnapshotChange } from './diff.ts';
import { GitHub, isFatal, type PullRef } from './github.ts';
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
    this.diffs.set(id, diff);
    while (this.diffs.size > MAX_DIFF_CACHE) this.diffs.delete(this.diffs.keys().next().value!);
    return diff;
  }

  private async headSnapshot(facts: PullFacts): Promise<Snapshot | null> {
    try {
      const snapshot = snapshotFromDiff(await this.pullDiff(facts, facts.headSha));
      this.store.saveSnapshot(facts.key, facts.headSha, snapshot);
      return snapshot;
    } catch (error) {
      if (isFatal(error)) throw error;
      this.store.log('warn', `${facts.key}: não foi possível ler o diff para comparar (${errorText(error)}).`);
      return null;
    }
  }

  async snapshotAt(facts: PullFacts, sha: string): Promise<Snapshot | null> {
    const id = `${facts.key}@${sha}`;
    if (this.compareFailed.has(id) || !facts.baseRef) return null;
    try {
      const snapshot = snapshotFromFiles(await this.github.compareFiles(facts.repo, facts.baseRef, sha));
      this.store.saveSnapshot(facts.key, sha, snapshot);
      return snapshot;
    } catch (error) {
      if (isFatal(error)) throw error;
      this.compareFailed.add(id);
      this.store.log('warn', `${facts.key}: não foi possível comparar com o commit ${sha.slice(0, 7)} da última revisão (${errorText(error)}). A próxima revisão será completa.`);
      return null;
    }
  }

  async changeSince(facts: PullFacts, sha: string, settings: Settings, network: boolean): Promise<SnapshotChange | null | undefined> {
    const ignored = pathMatcher(settings.ignoredPaths);
    const after = this.store.snapshot(facts.key, facts.headSha) ?? (network ? await this.headSnapshot(facts) : null);
    const before = this.store.snapshot(facts.key, sha) ?? (network ? await this.snapshotAt(facts, sha) : null);
    if (!after || !before) return network ? null : undefined;
    return compareSnapshots(before, after, ignored);
  }
}
