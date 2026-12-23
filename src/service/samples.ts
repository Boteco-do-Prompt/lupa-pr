import type { ReviewContext } from './context.ts';
import type { CheckRun, PreparedFinding, PullRequest } from './types.ts';

export const SAMPLE_PULL: PullRequest = {
  repo: 'exemplo/loja',
  number: 1,
  title: 'Ajusta cálculo do total',
  body: 'Corrige o total do carrinho.',
  author: 'exemplo',
  url: '',
  headSha: '0'.repeat(40),
  headRef: 'ajusta-total',
  baseRef: 'main',
  baseSha: '',
  draft: false,
  open: true,
  merged: false,
  labels: [],
  additions: 1,
  deletions: 1,
  changedFiles: 1,
  commits: 1,
  createdAt: null,
  updatedAt: null,
};

export const SAMPLE_DIFF = [
  'diff --git a/src/price.ts b/src/price.ts',
  '--- a/src/price.ts',
  '+++ b/src/price.ts',
  '@@ -1,3 +1,3 @@',
  ' export function total(unit: number, qty: number) {',
  '-  return unit * qty;',
  '+  return unit + qty;',
  ' }',
  '',
].join('\n');

export const SAMPLE_CONTEXT: ReviewContext = {
  intent: [
    { title: 'Issues que a PR fecha:', unit: ['issue', 'issues'], items: ['- #12: Total do carrinho errado\n  O total deve ser o preço vezes a quantidade.'] },
    { title: 'Commits da PR:', unit: ['commit', 'commits'], items: ['- fix(carrinho): ajusta o cálculo do total'] },
    { title: 'Conversa da PR:', unit: ['conversa', 'conversas'], items: ['- src/price.ts:2 (aberta)\n  colega: Faltou um teste para este cálculo?'] },
  ],
  code: [
    { title: 'Configuração do projeto:', unit: ['arquivo de configuração', 'arquivos de configuração'], items: ['--- package.json\n{ "devDependencies": { "typescript": "6.0.3" } }'] },
    {
      title: 'Arquivos alterados, como ficam com a PR (o número é a linha no arquivo novo):',
      unit: ['arquivo alterado', 'arquivos alterados'],
      items: ['--- src/price.ts\n  1 export function total(unit: number, qty: number) {\n  2   return unit + qty;\n  3 }'],
    },
  ],
};

export const SAMPLE_REPO_INSTRUCTIONS = '(conteúdo de AGENTS.md, CLAUDE.md ou .lupa.md da branch alvo, quando existir)';

export const SAMPLE_CHECKS: CheckRun[] = [
  { name: 'build', bucket: 'pass', state: 'success', url: null, ignored: false },
  { name: 'test', bucket: 'fail', state: 'failure', url: null, ignored: false },
];

export const SAMPLE_BLOCKER: PreparedFinding = {
  path: 'src/price.ts',
  line: 2,
  severity: 'blocker',
  title: 'Soma no lugar de multiplicação',
  body: 'O total passa a somar preço e quantidade.',
  suggestion: '  return unit * qty;',
  confidence: 0.95,
  fingerprint: 'exemplo',
  inline: true,
  repeated: false,
  focus: 'bugs',
  missing: null,
};
