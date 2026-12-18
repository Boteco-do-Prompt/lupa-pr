export const severities = ['blocker', 'major', 'minor', 'nit'] as const;
export type Severity = (typeof severities)[number];

export const agentIds = ['claude', 'codex', 'ollama'] as const;
export type AgentId = (typeof agentIds)[number];

export type Decision = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';

export const roundStatuses = ['running', 'pending', 'simulated', 'published', 'failed', 'discarded'] as const;
export type RoundStatus = (typeof roundStatuses)[number];

export const pullStates = ['waiting', 'reviewing', 'pending', 'simulated', 'approved', 'changes', 'commented', 'failed', 'discarded', 'closed'] as const;
export type PullState = (typeof pullStates)[number];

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
};

export type AgentReview = {
  summary: string;
  findings: Finding[];
};

export type PreparedFinding = Finding & {
  fingerprint: string;
  inline: boolean;
  repeated: boolean;
};

export type AgentSetting = { id: AgentId; enabled: boolean; model: string };

export type Schedule = { enabled: boolean; days: number[]; start: string; end: string };

export type Triggers = {
  teamRequests: boolean;
  ownPullRequests: boolean;
  authors: string[];
  labels: string[];
};

export type Settings = {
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
  triggers: Triggers;
  schedule: Schedule;
  repoScope: 'all' | 'selected';
  agents: AgentSetting[];
  secondOpinion: boolean;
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
  agent?: AgentId;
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
  draft: boolean;
  open: boolean;
  labels: string[];
};

export type AgentInfo = {
  id: AgentId;
  label: string;
  installed: boolean;
  authenticated: boolean;
  available: boolean;
  detail: string;
  loginCommand: string | null;
  cooldownUntil: string | null;
  lastError: string | null;
};

export type AgentAttempt = { agent: AgentId; ok: boolean; error?: string; role: 'review' | 'second-opinion' };

export type ServiceState = 'idle' | 'checking' | 'reviewing' | 'paused' | 'error' | 'disconnected' | 'off-hours';

export type ServiceStatus = {
  state: ServiceState;
  message: string;
  lastCheck: string | null;
  nextCheck: string | null;
  current: string | null;
  unselectedPending: { repo: string; count: number }[];
  waitingChecks: { key: string; since: string; pending: string[] }[];
};

export type GithubStatus = {
  state: 'connected' | 'app-disconnected' | 'logged-out' | 'missing-gh' | 'unknown';
  login: string | null;
  loginFlow: { code: string; url: string } | null;
};

export type Overview = {
  today: { reviewed: number; approved: number; changes: number; failed: number };
  pending: number;
  pulls: number;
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
  overview: Overview;
  version: number;
};

export type PullRow = {
  key: string;
  repo: string;
  number: number;
  title: string;
  author: string;
  url: string;
  state: PullState;
  decision: Decision | null;
  rounds: number;
  updatedAt: string;
  ignored: boolean;
};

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
};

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
};

export type FindingRow = PreparedFinding & { id: number };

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

export type ListName = 'pulls' | 'rounds' | 'pending' | 'repos' | 'logs' | 'findings' | 'prompts' | 'prompt-versions' | 'focuses';

export type ListQuery = {
  page: number;
  pageSize: number;
  sort?: string;
  dir?: 'asc' | 'desc';
  search?: string;
  filters?: Record<string, string>;
};

export type ListResult<T> = { rows: T[]; total: number };

export type RoundEdits = {
  summary?: string;
  decision?: Decision;
  findings?: { id: number; severity?: Severity; title?: string; body?: string; suggestion?: string | null; remove?: boolean }[];
};

export type DataStats = { bytes: number; pulls: number; rounds: number; findings: number; logs: number; repos: number; prompts: number };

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
