export const severities = ['blocker', 'major', 'minor', 'nit'] as const;
export type Severity = (typeof severities)[number];

export const providerIds = ['claude', 'codex', 'ollama'] as const;
export type ProviderId = (typeof providerIds)[number];

export const providerLabels: Record<ProviderId, string> = { claude: 'Claude Code', codex: 'Codex', ollama: 'Ollama' };

export type Decision = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';

export const roundStatuses = ['running', 'pending', 'simulated', 'published', 'failed', 'discarded', 'cancelled'] as const;
export type RoundStatus = (typeof roundStatuses)[number];

export const pullSituations = [
  'pending',
  'failed',
  'running',
  'queued',
  'waiting-checks',
  'eligible',
  'unknown',
  'simulated',
  'reviewed',
  'analyzed',
  'no-changes',
  'cancelled',
  'disabled',
  'draft',
  'own',
  'filtered',
  'not-matched',
  'out-of-scope',
  'ignored',
  'closed',
] as const;
export type PullSituation = (typeof pullSituations)[number];

export const hiddenSituations: readonly PullSituation[] = ['ignored', 'closed'];

export const MAX_FAILED_ATTEMPTS = 3;

export const REPLACED_NOTE = 'Descartada automaticamente: uma rodada mais nova desta PR terminou.';

export const pullResults = ['APPROVE', 'REQUEST_CHANGES', 'COMMENT', 'failed', 'cancelled', 'discarded', 'none'] as const;
export type PullResult = (typeof pullResults)[number];

export const discoverySources = ['direct', 'team', 'mentioned', 'assigned', 'authored', 'reviewed', 'commented', 'follow-up', 'manual'] as const;
export type DiscoverySource = (typeof discoverySources)[number];

export const eligibilityCodes = [
  'eligible',
  'queued',
  'running',
  'closed',
  'ignored',
  'disabled',
  'not-matched',
  'draft',
  'out-of-scope',
  'filtered',
  'own',
  'cancelled',
  'analyzed',
  'reviewed',
  'no-changes',
  'failed',
  'waiting-checks',
  'unknown',
] as const;
export type EligibilityCode = (typeof eligibilityCodes)[number];

export type Eligibility = { code: EligibilityCode; eligible: boolean; message: string; checkedAt: string | null };

export const priorities = [1, 0, -1] as const;
export type Priority = (typeof priorities)[number];

export const decisionModes = ['auto', 'never-approve', 'comment-only'] as const;
export type DecisionMode = (typeof decisionModes)[number];

export const publishModes = ['simulate', 'review', 'auto'] as const;
export type PublishMode = (typeof publishModes)[number];

export const notificationModes = ['all', 'important', 'failures', 'none'] as const;
export type NotificationMode = (typeof notificationModes)[number];

export const checkBuckets = ['pass', 'fail', 'pending', 'skip', 'cancel'] as const;
export type CheckBucket = (typeof checkBuckets)[number];

export type CheckRun = { name: string; bucket: CheckBucket; state: string; url: string | null; ignored: boolean };

export const checkFailureModes = ['no-approve', 'request-changes', 'note'] as const;
export type CheckFailureMode = (typeof checkFailureModes)[number];

export type ChecksSettings = {
  enabled: boolean;
  onFailure: CheckFailureMode;
  waitPending: boolean;
  maxWaitMinutes: number;
  ignored: string[];
};

export type FocusSection = { slug: string; name: string; prompts: string[] };

export type Finding = {
  path: string;
  line: number | null;
  severity: Severity;
  title: string;
  body: string;
  suggestion: string | null;
  confidence: number;
  focus: string | null;
  missing: string | null;
};

export type RoundScope = 'full' | 'incremental' | 'replies';

export const replyVerdicts = ['fixed', 'accepted', 'insisted', 'waiting'] as const;
export type ReplyVerdict = (typeof replyVerdicts)[number];

export type AgentReply = { index: number; message: string; verdict: ReplyVerdict };

export type AgentReview = {
  summary: string;
  findings: Finding[];
  replies: AgentReply[];
};

export type ReplyOutcome = 'sent' | 'unresolved' | 'failed';

export type ThreadReply = {
  threadId: string;
  commentId: number;
  path: string;
  line: number | null;
  resolved: boolean;
  title: string;
  severity: Severity;
  fingerprint: string;
  author: string;
  answer: string;
  answerId: number;
  answerHash?: string;
  remoteId?: number;
  sending?: boolean;
  verdict: ReplyVerdict;
  message: string;
  edited?: boolean;
  stalled: boolean;
  outcome: ReplyOutcome | null;
};

export type PreparedFinding = Finding & {
  fingerprint: string;
  inline: boolean;
  repeated: boolean;
  edited?: boolean;
};

export type AgentSetting = { id: string; name: string; provider: ProviderId; model: string; enabled: boolean };

export type AgentDraft = Pick<AgentSetting, 'name' | 'provider' | 'model'>;

export type AgentTarget = { id?: string; provider?: ProviderId; model?: string };

export type ProviderSetting = { path: string; seen: boolean };

export type Schedule = { enabled: boolean; days: number[]; start: string; end: string };

export type DiscoverySettings = {
  direct: boolean;
  team: boolean;
  mentioned: boolean;
  assigned: boolean;
  authored: boolean;
  participated: boolean;
  followUp: boolean;
  drafts: boolean;
  orgs: string[];
  repos: string[];
  labels: string[];
  excludeLabels: string[];
  authors: string[];
  excludeAuthors: string[];
  updatedWithinDays: number;
};

export type Settings = {
  answerReplies: boolean;
  paused: boolean;
  intervalMinutes: number;
  maxReviewsPerHour: number;
  decisionMode: DecisionMode;
  publishMode: PublishMode;
  blockOn: 'blocker' | 'major';
  minConfidence: number;
  maxComments: number;
  allowNits: boolean;
  checks: ChecksSettings;
  discovery: DiscoverySettings;
  incremental: boolean;
  schedule: Schedule;
  repoScope: 'all' | 'selected';
  agents: AgentSetting[];
  providers: Record<ProviderId, ProviderSetting>;
  secondOpinion: boolean;
  confirmAgent: string;
  ignoredPaths: string[];
  footer: string;
  instructions: string;
  reviewPrompt: number;
  confirmPrompt: number;
  githubDisconnected: boolean;
  autostart: boolean;
  autoUpdate: boolean;
  notifications: NotificationMode;
  theme: 'system' | 'light' | 'dark';
};

export type RepoOverrides = {
  decisionMode?: DecisionMode;
  publishMode?: PublishMode;
  agent?: string;
  model?: string;
  instructions?: string;
  ignoredPaths?: string[];
  focus?: Record<string, boolean>;
  allowNits?: boolean;
  prompt?: number;
};

export type PullRequest = {
  repo: string;
  number: number;
  title: string;
  body: string;
  author: string;
  url: string;
  headSha: string;
  baseRef: string;
  baseSha: string;
  headRef: string;
  draft: boolean;
  open: boolean;
  merged: boolean;
  labels: string[];
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  commits: number | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type GithubReview = { id: number; state: string; commitId: string | null; submittedAt: string | null; hasBody: boolean; byApp?: boolean };

export const agentStatuses = ['available', 'checking', 'missing', 'not-running', 'no-models', 'model-missing', 'unauthenticated', 'error', 'cooldown', 'disabled'] as const;
export type AgentStatus = (typeof agentStatuses)[number];

export type AgentSource = 'custom' | 'path' | 'shell' | 'known' | 'service';

export type ProviderProbe = {
  id: ProviderId;
  installed: boolean;
  authenticated: boolean | null;
  version: string | null;
  path: string | null;
  source: AgentSource | null;
  detail: string;
  error: string | null;
  authDetail: string | null;
  models: string[];
  checkedAt: string | null;
  durationMs: number | null;
};

export type ProviderInfo = ProviderProbe & {
  label: string;
  status: AgentStatus;
  reason: string;
  ready: boolean;
  customPath: string;
  cooldownUntil: string | null;
  loginCommand: string | null;
  installUrl: string;
  capabilities: string[];
};

export type AgentInfo = AgentSetting & {
  providerLabel: string;
  modelLabel: string;
  status: AgentStatus;
  reason: string | null;
  available: boolean;
  rank: number;
  active: boolean;
  confirms: boolean;
  repos: number;
  cooldownUntil: string | null;
};

export type ModelOption = { id: string; label: string; description: string; unavailable: string | null };

export type ModelSource = 'catalog' | 'bundled' | 'aliases' | 'local' | 'unknown';

export type ModelList = {
  provider: ProviderId;
  source: ModelSource;
  options: ModelOption[];
  custom: boolean;
  defaultLabel: string | null;
  note: string;
};

export type AgentCheck = { label: string; ok: boolean | null; detail: string };

export type ShellPathInfo = { status: 'pending' | 'ok' | 'failed' | 'skipped'; detail: string; dirs: number };

export type ProviderDiagnostics = {
  id: ProviderId;
  status: AgentStatus;
  reason: string | null;
  checks: AgentCheck[];
  checkedAt: string | null;
  durationMs: number | null;
  shell: ShellPathInfo;
  platform: string;
  searched: { total: number; path: number; shell: number; known: number };
};

export type AgentTestResult = { ok: boolean; ms: number; message: string };

export type AgentUsage = { total: number; output: number | null };

export type AgentAttempt = { agent: string; model?: string; ok: boolean; error?: string; role: 'review' | 'second-opinion'; usage?: AgentUsage };

export type OutcomeCounts = { total: number; fixed: number; open: number; dismissed: number; removed: number; edited: number };
export type FocusResultRow = OutcomeCounts & { slug: string | null; name: string };
export type AgentUsageRow = { agent: string; model: string; calls: number; failures: number; measured: number; tokens: number; output: number };
export type Results = OutcomeCounts & { days: number; focuses: FocusResultRow[]; agents: AgentUsageRow[] };

export type ServiceState = 'idle' | 'checking' | 'reviewing' | 'paused' | 'error' | 'disconnected' | 'off-hours';

export type ServiceStatus = {
  state: ServiceState;
  message: string;
  lastCheck: string | null;
  nextCheck: string | null;
  current: string | null;
  step: string | null;
  runningSince: string | null;
  unselectedPending: { repo: string; count: number }[];
  waitingChecks: { key: string; since: string; pending: string[] }[];
  limitUntil: string | null;
};

export type GithubStatus = {
  state: 'connected' | 'app-disconnected' | 'logged-out' | 'missing-gh' | 'unknown';
  login: string | null;
  loginFlow: { code: string; url: string } | null;
};

export type Overview = {
  today: { reviewed: number; approved: number; changes: number; failed: number };
  pending: number;
  failing: number;
  pulls: number;
  queued: number;
  lastHour: number;
};

export type UiState = AppState & { update: UpdateStatus | null };

export type UpdateKind = 'deb' | 'mac' | 'squirrel' | 'manual';

export type UpdateState = 'idle' | 'checking' | 'up-to-date' | 'downloading' | 'ready' | 'available' | 'installing' | 'error';

export type UpdateStatus = {
  current: string;
  kind: UpdateKind;
  state: UpdateState;
  latest: string | null;
  url: string | null;
  checkedAt: string | null;
  message: string;
};

export type AppState = {
  status: ServiceStatus;
  settings: Settings;
  github: GithubStatus;
  agents: AgentInfo[];
  providers: ProviderInfo[];
  overview: Overview;
  version: number;
};

export type QueueInfo = {
  status: 'queued' | 'running';
  position: number | null;
  manual: boolean;
  enqueuedAt: string;
  notBefore: string | null;
  note: string | null;
};

export type PullRow = {
  key: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  url: string;
  branch: string;
  baseRef: string;
  headSha: string;
  draft: boolean;
  open: boolean;
  merged: boolean;
  labels: string[];
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  commits: number | null;
  createdAt: string | null;
  remoteUpdatedAt: string | null;
  syncedAt: string | null;
  situation: PullSituation;
  result: PullResult;
  decision: Decision | null;
  rounds: number;
  reviewRoundId: number | null;
  reviewOutdated: boolean;
  updatedAt: string;
  reviewedSha: string | null;
  reviewedAt: string | null;
  reviewedState: string | null;
  reviewedBy: 'app' | 'github' | null;
  newCommits: boolean;
  ignored: boolean;
  disabled: boolean;
  priority: Priority;
  sources: DiscoverySource[];
  eligibility: Eligibility;
  queue: QueueInfo | null;
};

export type GithubReviewRow = GithubReview & { prKey: string };

export type QueueRow = QueueInfo & {
  key: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  headSha: string;
  priority: Priority;
  startedAt: string | null;
  eligibility: Eligibility;
};

export type RoundStep = { at: string; label: string };

export const pullActions = ['ignore', 'restore', 'disable', 'enable', 'priority', 'review', 'full-review', 'cancel'] as const;
export type PullAction = (typeof pullActions)[number];

export type ActionResult = { key: string; ok: boolean; message: string };

export type DeliveryState = { phase: 'checking' | 'posting' | 'replies'; automatic: boolean; retryAt: string | null; checkedMissing: boolean };

export type RoundRow = {
  id: number;
  prKey: string;
  repo: string;
  number: number;
  title: string;
  seq: number;
  headSha: string;
  status: RoundStatus;
  decision: Decision | null;
  agent: string;
  findings: number;
  durationMs: number | null;
  startedAt: string;
  publishedAt: string | null;
  error: string | null;
  promptId: number | null;
  promptName: string | null;
  trigger: 'auto' | 'manual';
  scope: RoundScope;
  outdated: boolean;
  closed: boolean;
  updating: 'queued' | 'running' | null;
  delivery: DeliveryState | null;
};

export type HistoryRow = { key: string; at: string } & (
  | { kind: 'round'; round: RoundRow; dismissed: boolean }
  | { kind: 'github'; review: GithubReviewRow; counts: boolean }
);

export type RoundDetail = RoundRow & {
  author: string;
  url: string;
  summary: string;
  body: string;
  githubUrl: string | null;
  attempts: AgentAttempt[];
  notes: string[];
  edited: boolean;
  checks: CheckRun[];
  focuses: { slug: string; name: string }[];
  baseSha: string | null;
  scopeFiles: string[];
  steps: RoundStep[];
  finishedAt: string | null;
  newer: { id: number; seq: number } | null;
  pullReason: string | null;
  replies: ThreadReply[];
};

export type FindingRow = PreparedFinding & { id: number };

export type PullDetail = {
  pull: PullRow;
  review: RoundDetail | null;
  findings: FindingRow[];
  running: { roundId: number; startedAt: string; step: string | null } | null;
  failure: { roundId: number; error: string; at: string } | null;
  waiting: string[];
};

export type RepoRow = {
  name: string;
  owner: string;
  enabled: boolean;
  explicit: boolean;
  overrides: RepoOverrides;
  pulls: number;
  rounds: number;
  seenAt: string;
};

export type LogRow = { id: number; at: string; level: string; message: string };

export type ListName = 'pulls' | 'rounds' | 'pending' | 'queue' | 'history' | 'repos' | 'logs' | 'findings' | 'prompts' | 'prompt-versions' | 'focuses';

export type ListQuery = {
  page: number;
  pageSize: number;
  sort?: string;
  dir?: 'asc' | 'desc';
  search?: string;
  filters?: Record<string, string | string[]>;
};

export type Facets = Record<string, { value: string; count: number }[]>;

export type ListResult<T> = { rows: T[]; total: number; facets?: Facets };

export type RoundEdits = {
  summary?: string;
  decision?: Decision;
  findings?: { id: number; severity?: Severity; title?: string; body?: string; suggestion?: string | null; missing?: string | null; remove?: boolean }[];
  replies?: { threadId: string; verdict?: ReplyVerdict; message?: string }[];
};

export const storageGroups = ['history', 'pulls', 'snapshots', 'log', 'prompts', 'settings'] as const;
export type StorageGroup = (typeof storageGroups)[number];

export type DataStats = {
  bytes: number;
  walBytes: number;
  freeBytes: number;
  groupBytes: Record<StorageGroup, number> | null;
  pulls: number;
  rounds: number;
  findings: number;
  logs: number;
  repos: number;
  prompts: number;
  customPrompts: number;
  promptVersions: number;
  focuses: number;
  queue: number;
  githubReviews: number;
  snapshots: number;
  posted: number;
  agentStatus: number;
  settings: number;
  preferences: number;
};

export const dataScopes = ['cache', 'old-rounds', 'history', 'logs', 'queue', 'synced', 'settings', 'factory'] as const;
export type DataScope = (typeof dataScopes)[number];

export type ClearOptions = { days?: number; forgetPosted?: boolean; includeRepoSettings?: boolean };

export type ClearResult = { scope: DataScope; removed: number; message: string };

export type StorageInfo = { dataDir: string; dbFile: string; windowBytes: number | null; updatesBytes: number | null };

export type DiscoveryQuery = { source: DiscoverySource; label: string; query: string };

export type DiscoveryPlan = { queries: DiscoveryQuery[]; summary: string[]; discovery: DiscoverySettings };

export type DiscoveryPreview = {
  queries: (DiscoveryQuery & { count: number; partial: boolean; error: string | null })[];
  pulls: { key: string; title: string; author: string; sources: DiscoverySource[]; draft: boolean; excluded: string | null }[];
  followUp: number;
  summary: string[];
};

export type Suggestion = { value: string; count: number; enabled?: boolean };

export const suggestionKinds = ['orgs', 'repos', 'labels', 'authors'] as const;
export type SuggestionKind = (typeof suggestionKinds)[number];

export type Suggestions = Record<SuggestionKind | 'checks', Suggestion[]>;

export type GithubDetails = { scopes: string[] | null; rate: { resource: string; limit: number; remaining: number; reset: string }[] };

export const promptKinds = ['review', 'focus', 'confirm'] as const;
export type PromptKind = (typeof promptKinds)[number];

export const promptVariables = ['repo', 'number', 'base'] as const;

export type PromptRow = {
  id: number;
  name: string;
  kind: PromptKind;
  focusId: number | null;
  focusName: string | null;
  enabled: boolean;
  description: string;
  builtin: boolean;
  customized: boolean;
  isDefault: boolean;
  repos: number;
  rounds: number;
  changes: number;
  findingsAvg: number | null;
  updatedAt: string;
};

export type PromptDetail = PromptRow & { body: string; original: string | null };

export type PromptVersionRow = { id: number; promptId: number; savedAt: string; length: number; preview: string };

export type PromptDraft = { name?: string; description?: string; body?: string };

export type FinalPromptFocus = {
  slug: string;
  name: string;
  state: 'used' | 'off' | 'repo-off' | 'repo-on' | 'no-prompt';
  prompts: { id: number; name: string }[];
};

export type FinalPromptPreview = {
  repo: string | null;
  base: { id: number; name: string };
  focuses: FinalPromptFocus[];
  allowNits: boolean;
  checks: boolean;
  prompt: string;
};

export type PromptTestResult = {
  ok: boolean;
  agent: string;
  ms: number;
  message: string;
  summary: string;
  findings: { severity: string; title: string; path: string; line: number | null; confirmed?: boolean; focus?: string | null }[];
};

export type FocusRow = {
  id: number;
  slug: string;
  name: string;
  description: string;
  builtin: boolean;
  enabled: boolean;
  position: number;
  prompts: number;
  activePrompts: number;
  findings: number;
};

export type FocusDraft = { name?: string; description?: string; enabled?: boolean };
