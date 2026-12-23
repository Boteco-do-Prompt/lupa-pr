import type {
  ActionResult,
  AgentDraft,
  AgentInfo,
  AgentTarget,
  AgentTestResult,
  ClearOptions,
  ClearResult,
  DataScope,
  DiscoveryPlan,
  DiscoveryPreview,
  DiscoverySettings,
  GithubDetails,
  ModelList,
  Priority,
  ProviderDiagnostics,
  ProviderId,
  ProviderInfo,
  PullAction,
  PullDetail,
  StorageInfo,
  SuggestionKind,
  Suggestions,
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
  RepoOverrides,
  Results,
  RoundDetail,
  RoundEdits,
  Settings,
} from '../service/types.ts';
import { hasUnsavedRound } from './drafts.ts';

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
  suggestions: () => call<Suggestions>('suggestions'),
  loadSuggestions: (kind: SuggestionKind, repos: string[] = []) => call<string[]>('loadSuggestions', kind, repos),
  pull: (key: string) => call<PullDetail | null>('pull', key),
  round: (id: number) => call<RoundDetail | null>('round', id),
  repoOverrides: (name: string) => call<RepoOverrides>('repoOverrides', name),
  saveSettings: (patch: Partial<Settings>) => call<Settings>('saveSettings', patch),
  rediscoverAgents: () => call<AgentInfo[]>('rediscoverAgents'),
  createAgent: (draft: AgentDraft) => call<AgentInfo[]>('createAgent', draft),
  updateAgent: (id: string, patch: Partial<AgentDraft> & { enabled?: boolean }) => call<AgentInfo[]>('updateAgent', id, patch),
  deleteAgent: (id: string) => call<number>('deleteAgent', id),
  moveAgent: (id: string, delta: number) => call<AgentInfo[]>('moveAgent', id, delta),
  setDefaultAgent: (id: string) => call<AgentInfo[]>('setDefaultAgent', id),
  testAgent: (target: AgentTarget) => call<AgentTestResult>('testAgent', target),
  setProviderPath: (id: ProviderId, path: string) => call<ProviderInfo[]>('setProviderPath', id, path),
  providerDiagnostics: (id: ProviderId) => call<ProviderDiagnostics>('providerDiagnostics', id),
  providerModels: (id: ProviderId, refresh = false) => call<ModelList>('providerModels', id, refresh),
  checkNow: () => call('checkNow'),
  copyText: (text: string) => call<void>('copyText', text),
  quit: () => call<void>('quit'),
  reportUiError: (message: string) => call<void>('reportUiError', message),
  reviewUrl: (url: string) => call<string>('reviewUrl', url),
  rerun: (repo: string, number: number, full = false) => call<string>('rerun', repo, number, full),
  ignore: (key: string, ignored: boolean) => call('ignore', key, ignored),
  pullAction: (keys: string[], action: PullAction, value?: Priority) => call<ActionResult[]>('pullAction', keys, action, value),
  cancel: (key: string) => call<string>('cancel', key),
  discoveryPlan: (draft?: Partial<DiscoverySettings>) => call<DiscoveryPlan>('discoveryPlan', draft),
  previewDiscovery: (draft?: Partial<DiscoverySettings>) => call<DiscoveryPreview>('previewDiscovery', draft),
  githubDetails: () => call<GithubDetails>('githubDetails'),
  editRound: (id: number, edits: RoundEdits) => call<RoundDetail>('editRound', id, edits),
  freshen: (id: number) => call<void>('freshen', id),
  publish: async (id: number) => {
    if (hasUnsavedRound(id)) throw Error('Há alterações não salvas. Abra a rodada e salve ou descarte as alterações antes de publicar.');
    return call('publish', id);
  },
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
  results: (days: number) => call<Results>('results', days),
  stats: () => call<DataStats>('stats'),
  oldRounds: (days: number) => call<number>('oldRounds', days),
  storageInfo: () => call<StorageInfo>('storageInfo'),
  openDataDir: () => call('openDataDir'),
  clearData: (scope: DataScope, options: ClearOptions = {}) => call<ClearResult>('clearData', scope, options),
  openUrl: (url: string) => call('openUrl', url),
  onChange: (listener: () => void) => window.reviewer.onChange(listener),
  onNavigate: (listener: (hash: string) => void) => window.reviewer.onNavigate(listener),
};
