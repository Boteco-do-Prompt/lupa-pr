import type {
  AgentId,
  UiState,
  UpdateStatus,
  DataStats,
  FinalPromptPreview,
  FocusDraft,
  GithubStatus,
  ListName,
  ListQuery,
  ListResult,
  PromptDetail,
  PromptDraft,
  PromptKind,
  PromptTestResult,
  PullRow,
  RepoOverrides,
  RoundDetail,
  RoundEdits,
  Settings,
} from '../service/types.ts';

type Bridge = {
  call: (method: string, ...args: unknown[]) => Promise<unknown>;
  onChange: (listener: () => void) => () => void;
  onNavigate: (listener: (hash: string) => void) => () => void;
};

declare global {
  interface Window {
    reviewer: Bridge;
  }
}

const call = <T>(method: string, ...args: unknown[]) => window.reviewer.call(method, ...args) as Promise<T>;

export const api = {
  state: () => call<UiState>('state'),
  checkUpdate: () => call<UpdateStatus | null>('checkUpdate'),
  installUpdate: () => call<UpdateStatus | null>('installUpdate'),
  list: <T>(name: ListName, query: ListQuery) => call<ListResult<T>>('list', name, query),
  options: () =>
    call<{
      owners: string[];
      repos: string[];
      prompts: { id: number; name: string; kind: PromptKind; focusId: number | null }[];
      focuses: { id: number; slug: string; name: string; enabled: boolean }[];
    }>('options'),
  pull: (key: string) => call<PullRow | null>('pull', key),
  round: (id: number) => call<RoundDetail | null>('round', id),
  repoOverrides: (name: string) => call<RepoOverrides>('repoOverrides', name),
  saveSettings: (patch: Partial<Settings>) => call<Settings>('saveSettings', patch),
  refreshAgents: () => call('refreshAgents'),
  testAgent: (id: AgentId) => call<{ ok: boolean; ms: number; message: string }>('testAgent', id),
  checkNow: () => call('checkNow'),
  reviewUrl: (url: string) => call('reviewUrl', url),
  rerun: (repo: string, number: number) => call('rerun', repo, number),
  ignore: (key: string, ignored: boolean) => call('ignore', key, ignored),
  editRound: (id: number, edits: RoundEdits) => call<RoundDetail>('editRound', id, edits),
  publish: (id: number) => call('publish', id),
  discard: (id: number) => call('discard', id),
  loadRepositories: () => call<number>('loadRepositories'),
  setReposEnabled: (names: string[], enabled: boolean) => call('setReposEnabled', names, enabled),
  setOwnerEnabled: (owner: string, enabled: boolean) => call('setOwnerEnabled', owner, enabled),
  setRepoOverrides: (name: string, overrides: RepoOverrides) => call('setRepoOverrides', name, overrides),
  refreshAccount: () => call<GithubStatus>('refreshAccount'),
  connectGithub: () => call<GithubStatus>('connectGithub'),
  cancelLogin: () => call('cancelLogin'),
  disconnectGithub: (logout: boolean) => call<GithubStatus>('disconnectGithub', logout),
  promptDetail: (id: number) => call<PromptDetail | null>('promptDetail', id),
  promptVersion: (id: number) => call<{ id: number; promptId: number; body: string; savedAt: string } | null>('promptVersion', id),
  createPrompt: (input: { name: string; kind: PromptKind; description?: string; body?: string; from?: number; focusId?: number }) => call<number>('createPrompt', input),
  updatePrompt: (id: number, draft: PromptDraft) => call<PromptDetail>('updatePrompt', id, draft),
  resetPrompt: (id: number) => call<PromptDetail>('resetPrompt', id),
  restorePromptVersion: (id: number) => call<PromptDetail>('restorePromptVersion', id),
  deletePrompt: (id: number) => call('deletePrompt', id),
  setDefaultPrompt: (id: number) => call('setDefaultPrompt', id),
  previewFinalPrompt: (repo?: string) => call<FinalPromptPreview>('previewFinalPrompt', repo),
  previewPrompt: (kind: PromptKind, body: string, target?: { promptId?: number; focusId?: number }) => call<string>('previewPrompt', kind, body, target),
  testPrompt: (kind: PromptKind, body: string, target?: { promptId?: number; focusId?: number }) => call<PromptTestResult>('testPrompt', kind, body, target),
  setPromptFocus: (id: number, patch: { focusId?: number; enabled?: boolean }) => call<PromptDetail>('setPromptFocus', id, patch),
  createFocus: (input: { name: string; description?: string }) => call<{ focusId: number; promptId: number }>('createFocus', input),
  updateFocus: (id: number, draft: FocusDraft) => call('updateFocus', id, draft),
  moveFocus: (id: number, delta: number) => call('moveFocus', id, delta),
  deleteFocus: (id: number) => call('deleteFocus', id),
  stats: () => call<DataStats>('stats'),
  clearData: (kind: 'old-rounds' | 'history' | 'logs' | 'agents' | 'settings', days = 30) => call<number>('clearData', kind, days),
  openUrl: (url: string) => call('openUrl', url),
  onChange: (listener: () => void) => window.reviewer.onChange(listener),
  onNavigate: (listener: (hash: string) => void) => window.reviewer.onNavigate(listener),
};
