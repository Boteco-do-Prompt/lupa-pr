import { FlaskConical, Loader2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  checkFailureModes,
  type CheckFailureMode,
  type DecisionMode,
  type DiscoveryPreview,
  type DiscoverySettings,
  type Settings,
  type Suggestions,
} from '../../service/types.ts';
import { api } from '../api.ts';
import {
  Badge,
  Button,
  Card,
  Choice,
  ConfirmDialog,
  Disclosure,
  Field,
  inputClass,
  LinesField,
  Notice,
  NumberField,
  PageHeader,
  Row,
  SaveBar,
  Section,
  Select,
  Switch,
  Tabs,
  textareaClass,
  useBusy,
  useLoad,
} from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { useDraft } from '../drafts.ts';
import { checkFailureText, count, decisionModeText, options, publishChoices } from '../format.ts';
import { TokenPicker, type CustomEntry, type PickerOption } from '../Picker.tsx';
import { href, useParams } from '../router.ts';
import { sourceList } from '../Status.tsx';
import { mergeValues, remoteProps, useRemoteValues } from '../suggestions.ts';

type Tab = 'discovery' | 'rules' | 'schedule';

const tabFields: Record<Tab, (keyof Settings)[]> = {
  discovery: ['discovery'],
  rules: [
    'publishMode',
    'decisionMode',
    'blockOn',
    'footer',
    'reviewPrompt',
    'incremental',
    'answerReplies',
    'instructions',
    'minConfidence',
    'maxComments',
    'allowNits',
    'ignoredPaths',
    'checks',
  ],
  schedule: ['schedule', 'intervalMinutes', 'maxReviewsPerHour'],
};

const DEFAULT_STALE_DAYS = 30;

type Criterion = {
  key: 'direct' | 'team' | 'mentioned' | 'assigned' | 'authored' | 'participated' | 'followUp';
  title: string;
  description: string;
};

const criteria: { label: string; items: Criterion[] }[] = [
  {
    label: 'Pediram sua revisão',
    items: [
      { key: 'direct', title: 'Diretamente a você', description: 'Alguém escolheu você como revisor.' },
      { key: 'team', title: 'A uma equipe sua', description: 'O token do gh precisa do escopo read:org.' },
    ],
  },
  {
    label: 'Envolvem você',
    items: [
      {
        key: 'mentioned',
        title: 'Mencionam você',
        description: 'Seu @login aparece na descrição ou nos comentários.',
      },
      { key: 'assigned', title: 'Atribuídas a você', description: 'Você está em “Assignees”.' },
      {
        key: 'authored',
        title: 'Abertas por você',
        description: 'O app só comenta: nunca aprova nem pede mudanças na sua própria PR.',
      },
      {
        key: 'participated',
        title: 'Que você já revisou ou comentou',
        description: 'Inclui conversas antigas, então pode trazer muitas PRs.',
      },
    ],
  },
  {
    label: 'Depois da sua revisão',
    items: [
      {
        key: 'followUp',
        title: 'Acompanhar por 14 dias',
        description: 'Se você pediu mudanças ou comentou, revisa os commits novos mesmo sem outro pedido.',
      },
    ],
  },
];

const allCriteria = criteria.flatMap((g) => g.items);
const lower = (text: string) => text.toLowerCase();
const has = (list: string[], value: string) => list.some((x) => lower(x) === lower(value));

const OWNER = /^[A-Za-z0-9_.-]{1,100}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const LOGIN = /^[A-Za-z0-9-]{1,39}(\[bot\])?$/;
const MAX_LABEL = 50;

const place: CustomEntry = {
  normalize: (t) => t.replace(/^https?:\/\/github\.com\//i, '').replace(/(\.git)?\/*$/, ''),
  action: (t) => `Adicionar ${t.includes('/') ? 'o repositório' : 'a organização'} “${t}”`,
  problem: (t) => (REPO.test(t) || OWNER.test(t) ? null : 'Use o nome da organização ou dono/repositório.'),
};
const label: CustomEntry = {
  action: (t) => `Adicionar “${t}”`,
  problem: (t) => (t.length > MAX_LABEL ? `Labels do GitHub têm até ${MAX_LABEL} caracteres.` : null),
};
const login: CustomEntry = {
  normalize: (t) => t.replace(/^@/, ''),
  action: (t) => `Adicionar “${t}”`,
  problem: (t) => (LOGIN.test(t) ? null : 'Use o login do GitHub, como maria-silva ou dependabot[bot].'),
};
const checkName: CustomEntry = {
  action: (t) => (t.includes('*') ? `Ignorar todos que combinam com “${t}”` : `Ignorar “${t}”`),
  problem: () => null,
};

function toOptions(values: string[], opposite: string[] = [], where = ''): PickerOption[] {
  return values.map((value) => ({
    value,
    label: value,
    unavailable: has(opposite, value) ? `Já está em “${where}”.` : null,
  }));
}

type Updater<T> = (changes: Partial<T>) => void;

function Criteria({ value, update }: { value: DiscoverySettings; update: Updater<DiscoverySettings> }) {
  return (
    <Section
      title="Critérios"
      description="Uma PR entra quando atende a pelo menos um dos critérios ligados."
    >
      <div className="flex flex-col gap-4">
        {criteria.map((group) => (
          <div key={group.label} role="group" aria-label={group.label}>
            <h3 className="text-xs font-medium text-muted">{group.label}</h3>
            <div className="divide-y divide-line">
              {group.items.map((c) => (
                <Row key={c.key} title={c.title} description={c.description}>
                  <Switch
                    label={`${group.label}: ${c.title}`}
                    checked={value[c.key]}
                    onChange={(on) => update({ [c.key]: on })}
                  />
                </Row>
              ))}
            </div>
          </div>
        ))}
      </div>
      {!allCriteria.some((c) => value[c.key]) && (
        <Notice tone="warn" icon={<TriangleAlert className="size-4" />} title="Nenhum critério ligado">
          O app não vai encontrar PRs sozinho. “Revisar agora” e os links colados no Painel continuam
          funcionando.
        </Notice>
      )}
    </Section>
  );
}

function Filters({
  value,
  update,
  known,
}: {
  value: DiscoverySettings;
  update: Updater<DiscoverySettings>;
  known: Suggestions | null;
}) {
  const { settings } = useAppState();
  const inScope = (repo: string) => has(value.repos, repo) || has(value.orgs, repo.split('/')[0]!);
  const narrowed =
    value.repos.length || value.orgs.length
      ? (known?.repos ?? []).filter((r) => inScope(r.value)).map((r) => r.value)
      : [];
  const orgs = useRemoteValues('orgs');
  const repos = useRemoteValues('repos');
  const labels = useRemoteValues('labels', narrowed);
  const people = useRemoteValues('authors', narrowed);
  const off = new Set((known?.repos ?? []).filter((r) => !r.enabled).map((r) => lower(r.value)));
  const enabled = (known?.repos ?? []).filter((r) => r.enabled).length;
  const total = known?.repos.length ?? 0;
  const labelValues = mergeValues(known?.labels, labels.values);
  const loginValues = mergeValues(known?.authors, people.values);
  const places: PickerOption[] = [
    ...mergeValues(known?.orgs, orgs.values).map((o) => ({
      value: o,
      label: o,
      group: 'Organizações e contas',
    })),
    ...mergeValues(known?.repos, repos.values).map((r) => ({
      value: r,
      label: r,
      group: 'Repositórios',
      hint: off.has(lower(r)) ? 'Desligado em Repositórios: não será revisado.' : undefined,
    })),
  ];
  return (
    <Section
      title="Filtros"
      description="Valem para todos os critérios. A PR precisa passar por todos os que estiverem preenchidos."
    >
      <Field
        label="Onde procurar"
        htmlFor="places"
        hint={
          <>
            Também vale o que está em{' '}
            <a className="text-brand hover:underline" href={href(['repos'])}>
              Repositórios
            </a>
            : {settings.repoScope === 'all' ? 'todos, menos os desligados' : 'só os ligados'}
            {total > 0 && ` (${enabled} de ${total} conhecidos)`}.
          </>
        }
      >
        <TokenPicker
          id="places"
          label="Onde procurar"
          placeholder="Qualquer organização ou repositório"
          searchPlaceholder="Buscar organização ou repositório"
          plainGroups
          options={places}
          value={[...value.orgs, ...value.repos]}
          onChange={(next) =>
            update({
              orgs: next.filter((v) => !v.includes('/')),
              repos: next.filter((v) => v.includes('/')),
            })
          }
          custom={place}
          {...remoteProps(orgs, repos)}
        />
      </Field>
      <div className="grid gap-4 @lg:grid-cols-2">
        <Field label="Só com uma destas labels" htmlFor="labels">
          <TokenPicker
            id="labels"
            label="Só com uma destas labels"
            placeholder="Qualquer label"
            options={toOptions(labelValues, value.excludeLabels, 'Nunca com estas labels')}
            value={value.labels}
            onChange={(next) => update({ labels: next })}
            custom={label}
            {...remoteProps(labels)}
          />
        </Field>
        <Field label="Nunca com estas labels" htmlFor="excludeLabels">
          <TokenPicker
            id="excludeLabels"
            label="Nunca com estas labels"
            placeholder="Nenhuma"
            tone="exclude"
            options={toOptions(labelValues, value.labels, 'Só com uma destas labels')}
            value={value.excludeLabels}
            onChange={(next) => update({ excludeLabels: next })}
            custom={label}
            {...remoteProps(labels)}
          />
        </Field>
        <Field label="Só destes autores" htmlFor="authors">
          <TokenPicker
            id="authors"
            label="Só destes autores"
            placeholder="Qualquer autor"
            options={toOptions(loginValues, value.excludeAuthors, 'Nunca destes autores')}
            value={value.authors}
            onChange={(next) => update({ authors: next })}
            custom={login}
            {...remoteProps(people)}
          />
        </Field>
        <Field label="Nunca destes autores" htmlFor="excludeAuthors">
          <TokenPicker
            id="excludeAuthors"
            label="Nunca destes autores"
            placeholder="Nenhum"
            tone="exclude"
            options={toOptions(loginValues, value.authors, 'Só destes autores')}
            value={value.excludeAuthors}
            onChange={(next) => update({ excludeAuthors: next })}
            custom={login}
            {...remoteProps(people)}
          />
        </Field>
      </div>
      <div className="divide-y divide-line border-t border-line">
        <Row
          title="Incluir rascunhos"
          description="“Revisar agora” funciona em rascunhos mesmo com isto desligado."
        >
          <Switch
            label="Incluir rascunhos"
            checked={value.drafts}
            onChange={(on) => update({ drafts: on })}
          />
        </Row>
        <Row title="Deixar de fora PRs paradas" description="Evita trazer PRs esquecidas há meses.">
          <span className="flex items-center gap-4">
            {value.updatedWithinDays > 0 && (
              <NumberField
                label="Dias sem atualização"
                min={1}
                max={365}
                unit="dias sem atualização"
                value={value.updatedWithinDays}
                onChange={(n) => update({ updatedWithinDays: n })}
              />
            )}
            <Switch
              label="Deixar de fora PRs paradas"
              checked={value.updatedWithinDays > 0}
              onChange={(on) => update({ updatedWithinDays: on ? DEFAULT_STALE_DAYS : 0 })}
            />
          </span>
        </Row>
      </div>
    </Section>
  );
}

type Preview = { key: string; data: DiscoveryPreview };

function PreviewResult({ data }: { data: DiscoveryPreview }) {
  const ref = useRef<HTMLDivElement>(null);
  const source = useMemo(() => ({ rows: data.pulls }), [data]);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [data]);
  const entering = data.pulls.filter((p) => !p.excluded).length;
  const failed = data.queries.filter((q) => q.error);
  const partial = data.queries.filter((q) => q.partial);
  const nothing = failed.length > 0 && failed.length === data.queries.length;
  return (
    <div ref={ref} className="flex flex-col gap-3">
      {failed.length > 0 && (
        <Notice
          tone={nothing ? 'bad' : 'warn'}
          icon={<TriangleAlert className="size-4" />}
          title={
            nothing
              ? 'O teste não funcionou: o GitHub não respondeu às buscas'
              : `${count(failed.length, 'busca falhou', 'buscas falharam')}, então o teste está incompleto`
          }
        >
          {failed.map((q) => `${q.label}: ${q.error}`).join(' · ')}
        </Notice>
      )}
      {partial.length > 0 && (
        <Notice tone="warn" icon={<TriangleAlert className="size-4" />} title={`${count(partial.length, 'busca veio incompleta', 'buscas vieram incompletas')} do GitHub`}>
          Algumas PRs podem faltar no teste: {partial.map((q) => q.label).join(' · ')}.
        </Notice>
      )}
      {!nothing && (
        <DataTable<DiscoveryPreview['pulls'][number]>
          title={`Teste: ${count(entering, 'PR entra', 'PRs entram')}, ${count(data.pulls.length - entering, 'fica de fora', 'ficam de fora')}`}
          toolbar={
            <span className="text-xs text-muted">
              Nada foi salvo
              {data.followUp > 0 &&
                `. Mais ${count(data.followUp, 'PR já acompanhada continua', 'PRs já acompanhadas continuam')} na lista`}
              .
            </span>
          }
          source={source}
          prefix="t_"
          rowKey={(r) => r.key}
          empty="O GitHub não devolveu nenhuma PR com esses critérios."
          columns={[
            {
              key: 'title',
              header: 'Pull request',
              className: 'w-full max-w-0 min-w-56',
              render: (r) => (
                <div className="min-w-0">
                  <button
                    type="button"
                    title={r.title}
                    className="block max-w-full cursor-pointer truncate rounded font-medium hover:text-brand"
                    onClick={() => api.openUrl(`https://github.com/${r.key.replace('#', '/pull/')}`)}
                  >
                    {r.title}
                  </button>
                  <span className="text-xs text-muted">
                    {r.key} · {r.author}
                    {r.draft && ' · rascunho'}
                  </span>
                </div>
              ),
            },
            {
              key: 'sources',
              header: 'Encontrada por',
              className: 'hidden whitespace-nowrap @3xl:table-cell',
              render: (r) => <span className="text-muted">{sourceList(r.sources)}</span>,
            },
            {
              key: 'excluded',
              header: 'Resultado',
              className: 'min-w-64 @5xl:min-w-96',
              render: (r) =>
                r.excluded ? (
                  <span className="text-xs text-muted">
                    <span className="font-medium text-fg">Fica de fora.</span> {r.excluded}
                  </span>
                ) : (
                  <Badge tone="ok">Entra</Badge>
                ),
            },
          ]}
        />
      )}
    </div>
  );
}

function DiscoveryTab({ value, update }: { value: DiscoverySettings; update: Updater<DiscoverySettings> }) {
  const { settings, github } = useAppState();
  const key = JSON.stringify(value);
  const { data: known } = useLoad(() => api.suggestions(), []);
  const { data: plan } = useLoad(() => api.discoveryPlan(value), [key, settings.repoScope]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const { busy, run, note } = useBusy();
  const connected = github.state === 'connected';
  const test = () => run(async () => setPreview({ key, data: await api.previewDiscovery(value) }));
  return (
    <div className="@container flex flex-col gap-5">
      <div className="grid items-start gap-5 @4xl:grid-cols-[minmax(0,1fr)_18rem] @6xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid min-w-0 items-start gap-5 @8xl:grid-cols-2">
          <Criteria value={value} update={update} />
          <Filters value={value} update={update} known={known} />
        </div>
        <Card className="flex flex-col gap-4 p-5 @4xl:sticky @4xl:top-6">
          <h2 className="font-semibold">O que o app vai procurar</h2>
          <ul className="flex list-disc flex-col gap-1.5 pl-4 text-sm">
            {(plan?.summary ?? []).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <Button
            disabled={busy || !connected}
            onClick={test}
            title={connected ? 'Faz as buscas agora, sem salvar nada.' : 'Conecte o GitHub para testar.'}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
            {busy ? 'Buscando…' : 'Testar agora'}
          </Button>
          {note}
          {!!plan?.queries.length && (
            <Disclosure title={`Buscas no GitHub (${plan.queries.length})`}>
              <ul className="flex flex-col gap-2 text-xs">
                {plan.queries.map((q) => (
                  <li key={q.source + q.query}>
                    <p className="font-medium">{q.label}</p>
                    <code className="mt-0.5 block rounded bg-soft px-2 py-1 break-all">{q.query}</code>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted">
                Rodam a cada sincronização. O GitHub permite 30 buscas por minuto, e cada uma traz até 300
                PRs.
              </p>
            </Disclosure>
          )}
        </Card>
      </div>
      {preview?.key === key && <PreviewResult data={preview.data} />}
    </div>
  );
}

function RulesTab({ value, update }: { value: Settings; update: Updater<Settings> }) {
  const { data: choices } = useLoad(() => api.options(), []);
  const { data: known } = useLoad(() => api.suggestions(), []);
  const prompts = (choices?.prompts ?? []).filter((p) => p.kind === 'review');
  const checks = value.checks;
  const setChecks = (changes: Partial<Settings['checks']>) => update({ checks: { ...checks, ...changes } });
  const commentOnly = value.decisionMode === 'comment-only';
  return (
    <div className="@container">
      <div className="grid items-start gap-5 @6xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-5">
          <Section title="Publicação e decisão">
            <Choice
              label="Quando uma revisão termina"
              value={value.publishMode}
              onChange={(publishMode) => update({ publishMode })}
              options={publishChoices}
              columns
            />
            <div className="grid items-start gap-4 @2xl:grid-cols-2">
              <Field label="O que o app pode decidir" htmlFor="decisionMode">
                <Select<DecisionMode>
                  id="decisionMode"
                  value={value.decisionMode}
                  onChange={(decisionMode) => update({ decisionMode })}
                  options={options(decisionModeText)}
                />
              </Field>
              {!commentOnly && (
                <Field label="Pedir mudanças quando houver" htmlFor="blockOn" hint="Regra da issue descumprida ou validação faltando sempre pede mudanças, seja qual for a severidade.">
                  <Select
                    id="blockOn"
                    value={value.blockOn}
                    onChange={(blockOn) => update({ blockOn })}
                    options={[
                      { value: 'blocker', label: 'Apontamento bloqueante' },
                      { value: 'major', label: 'Apontamento importante ou bloqueante' },
                    ]}
                  />
                </Field>
              )}
            </div>
            <Field label="Assinatura no fim da revisão" htmlFor="footer">
              <input
                id="footer"
                className={inputClass}
                maxLength={300}
                placeholder="Sem assinatura"
                value={value.footer}
                onChange={(e) => update({ footer: e.target.value })}
              />
            </Field>
          </Section>

          <Section title="Análise">
            <Field
              label="Prompt de revisão"
              htmlFor="reviewPrompt"
              hint={
                <>
                  Crie e compare versões em{' '}
                  <a className="text-brand hover:underline" href={href(['prompts'])}>
                    Prompts
                  </a>
                  , onde também ficam os{' '}
                  <a className="text-brand hover:underline" href={href(['prompts'], { tab: 'focos' })}>
                    focos da revisão
                  </a>
                  .
                </>
              }
            >
              <Select
                id="reviewPrompt"
                value={String(value.reviewPrompt)}
                onChange={(v) => update({ reviewPrompt: Number(v) })}
                options={prompts.map((p) => ({ value: String(p.id), label: p.name }))}
              />
            </Field>
            <Row
              title="Revisar só o que mudou"
              description="Depois da primeira revisão, o agente recebe só os arquivos que mudaram desde a última. O que ficou pendente nos outros continua valendo. Desligado, toda rodada analisa o diff inteiro."
            >
              <Switch
                label="Revisar só o que mudou"
                checked={value.incremental}
                onChange={(incremental) => update({ incremental })}
              />
            </Row>
            <Row
              title="Avaliar respostas sem esperar um commit"
              description="Quando alguém responde a um apontamento, o app espera 10 minutos sem mensagens novas e avalia só a resposta, sem refazer a revisão. Desligado, a resposta entra na próxima revisão."
            >
              <Switch
                label="Avaliar respostas sem esperar um commit"
                checked={value.answerReplies}
                onChange={(answerReplies) => update({ answerReplies })}
              />
            </Row>
            <Field
              label="Instruções para todas as revisões"
              htmlFor="instructions"
              hint="Somadas aos arquivos AGENTS.md, CLAUDE.md e .lupa.md de cada repositório."
            >
              <textarea
                id="instructions"
                className={textareaClass}
                rows={4}
                value={value.instructions}
                onChange={(e) => update({ instructions: e.target.value })}
                placeholder="Ex.: siga as convenções do time para tratamento de erros."
              />
            </Field>
            <Field
              label="Arquivos que não entram na revisão"
              htmlFor="paths"
              hint="Um padrão por linha. * vale para um nome e ** para qualquer pasta, como **/*.lock."
            >
              <LinesField
                id="paths"
                value={value.ignoredPaths}
                onChange={(ignoredPaths) => update({ ignoredPaths })}
              />
            </Field>
          </Section>
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <Section
            title="Apontamentos"
            description="O que o agente encontra só vira comentário se passar por estes limites."
          >
            <div className="divide-y divide-line">
              <Row
                title="Confiança mínima"
                description="Apontamentos em que o agente confia menos do que isso são descartados."
              >
                <label className="flex shrink-0 items-center gap-3 text-sm">
                  <input
                    type="range"
                    aria-label="Confiança mínima"
                    aria-valuetext={`${Math.round(value.minConfidence * 100)}%`}
                    className="w-36 accent-[var(--brand)]"
                    min={0}
                    max={1}
                    step={0.05}
                    value={value.minConfidence}
                    onChange={(e) => update({ minConfidence: Number(e.target.value) })}
                  />
                  <span className="w-10 text-right font-medium tabular-nums">
                    {Math.round(value.minConfidence * 100)}%
                  </span>
                </label>
              </Row>
              <Row title="Máximo por rodada" description="Ficam os mais graves.">
                <NumberField
                  label="Máximo de apontamentos por rodada"
                  min={0}
                  max={50}
                  value={value.maxComments}
                  onChange={(maxComments) => update({ maxComments })}
                />
              </Row>
              <Row
                title="Aceitar detalhes"
                description="Observações de estilo e preferência, que não impedem a aprovação."
              >
                <Switch
                  label="Aceitar detalhes"
                  checked={value.allowNits}
                  onChange={(allowNits) => update({ allowNits })}
                />
              </Row>
            </div>
          </Section>

          <Section
            title="Checks da PR"
            description="Com os checks ligados, o agente sabe o resultado do CI e o app não aprova uma PR com check falhando."
          >
            <div className="divide-y divide-line">
              <Row
                title="Levar os checks em conta"
                description="GitHub Actions e outros CIs que publicam o resultado no commit."
              >
                <Switch
                  label="Levar os checks em conta"
                  checked={checks.enabled}
                  onChange={(enabled) => setChecks({ enabled })}
                />
              </Row>
              {checks.enabled && (
                <Row
                  title="Esperar terminarem antes de revisar"
                  description="Passado o prazo, revisa mesmo assim e avisa no texto. “Revisar agora” não espera."
                >
                  <span className="flex items-center gap-4">
                    {checks.waitPending && (
                      <NumberField
                        label="Prazo máximo em minutos"
                        min={0}
                        max={720}
                        unit="min no máximo"
                        value={checks.maxWaitMinutes}
                        onChange={(maxWaitMinutes) => setChecks({ maxWaitMinutes })}
                      />
                    )}
                    <Switch
                      label="Esperar os checks terminarem"
                      checked={checks.waitPending}
                      onChange={(waitPending) => setChecks({ waitPending })}
                    />
                  </span>
                </Row>
              )}
            </div>
            {checks.enabled && (
              <div className="grid items-start gap-4 @xl:grid-cols-2">
                <Field label="Se algum check falhar" htmlFor="checkFailure">
                  <Select<CheckFailureMode>
                    id="checkFailure"
                    value={checks.onFailure}
                    onChange={(onFailure) => setChecks({ onFailure })}
                    options={checkFailureModes.map((m) => ({ value: m, label: checkFailureText[m] }))}
                  />
                </Field>
                <Field
                  label="Checks ignorados"
                  htmlFor="ignoredChecks"
                  hint="Para checks opcionais ou instáveis. Digite com * para um grupo, como deploy-*."
                >
                  <TokenPicker
                    id="ignoredChecks"
                    label="Checks ignorados"
                    placeholder="Nenhum"
                    options={toOptions(mergeValues(known?.checks, []))}
                    value={checks.ignored}
                    onChange={(ignored) => setChecks({ ignored })}
                    custom={checkName}
                    empty="Nenhum check visto ainda. Digite o nome."
                  />
                </Field>
              </div>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}

const days = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function ScheduleTab({ value, update }: { value: Settings; update: Updater<Settings> }) {
  const { schedule } = value;
  const set = (changes: Partial<Settings['schedule']>) => update({ schedule: { ...schedule, ...changes } });
  const overnight = schedule.start > schedule.end;
  const never = schedule.enabled && (!schedule.days.length || schedule.start === schedule.end);
  return (
    <div className="max-w-6xl">
      <Section
        title="Ritmo e horário"
        description="Limites da fila automática. “Revisar agora” não espera por nenhum deles."
      >
        <div className="divide-y divide-line">
          <Row title="Procurar PRs a cada" description="“Sincronizar agora”, no Painel, procura na hora.">
            <NumberField
              label="Intervalo entre sincronizações"
              min={1}
              max={120}
              unit="min"
              value={value.intervalMinutes}
              onChange={(intervalMinutes) => update({ intervalMinutes })}
            />
          </Row>
          <Row
            title="Máximo de rodadas por hora"
            description="Protege a cota dos seus agentes. As revisões pedidas por você entram na conta."
          >
            <NumberField
              label="Máximo de rodadas por hora"
              min={1}
              max={100}
              value={value.maxReviewsPerHour}
              onChange={(maxReviewsPerHour) => update({ maxReviewsPerHour })}
            />
          </Row>
          <Row title="Revisar só em horário definido" description="Fora do horário as PRs esperam na fila.">
            <Switch
              label="Revisar só em horário definido"
              checked={schedule.enabled}
              onChange={(enabled) => set({ enabled })}
            />
          </Row>
        </div>
        {schedule.enabled && (
          <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
            <div role="group" aria-label="Dias da semana" className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">Dias</span>
              <div className="flex flex-wrap gap-1">
                {days.map((day, i) => {
                  const on = schedule.days.includes(i);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={on}
                      aria-label={day}
                      onClick={() =>
                        set({
                          days: on ? schedule.days.filter((x) => x !== i) : [...schedule.days, i].sort(),
                        })
                      }
                      className={
                        'h-9 w-11 cursor-pointer rounded-lg border text-sm ' +
                        (on
                          ? 'border-brand bg-brand/10 font-medium text-brand'
                          : 'border-line text-muted hover:bg-soft')
                      }
                    >
                      {day.slice(0, 3)}
                    </button>
                  );
                })}
              </div>
            </div>
            <Field label="Das" htmlFor="start">
              <input
                id="start"
                type="time"
                className={inputClass}
                value={schedule.start}
                onChange={(e) => e.target.value && set({ start: e.target.value })}
              />
            </Field>
            <Field label="Até" htmlFor="end">
              <input
                id="end"
                type="time"
                className={inputClass}
                value={schedule.end}
                onChange={(e) => e.target.value && set({ end: e.target.value })}
              />
            </Field>
            {overnight && (
              <p className="pb-2 text-sm text-muted">Vira a noite, até {schedule.end} do dia seguinte.</p>
            )}
          </div>
        )}
        {never && (
          <Notice
            tone="warn"
            icon={<TriangleAlert className="size-4" />}
            title="Assim a fila automática nunca roda"
          >
            {schedule.days.length ? 'O início e o fim são iguais.' : 'Escolha pelo menos um dia.'}
          </Notice>
        )}
      </Section>
    </div>
  );
}

export function AutomationPage() {
  const { settings } = useAppState();
  const { get, set } = useParams();
  const draft = useDraft('automation', settings);
  const { busy, run, note, setMessage } = useBusy();
  const [confirming, setConfirming] = useState(false);
  const requested = get('tab');
  const tab: Tab = requested === 'rules' || requested === 'schedule' ? requested : 'discovery';
  const changed = (t: Tab) => draft.dirty && tabFields[t].some((field) => field in draft.patch);
  const change = (changes: Partial<Settings>) => {
    setMessage(null);
    draft.update(changes);
  };
  const persist = () => {
    setConfirming(false);
    const discovery = changed('discovery');
    void run(
      () => api.saveSettings(draft.patch).then(draft.settle),
      discovery
        ? 'Salvo. A lista de PRs está sendo atualizada; o histórico continua como estava.'
        : 'Salvo. Vale a partir da próxima revisão.',
    );
  };
  const save = () => (draft.patch.publishMode === 'auto' ? setConfirming(true) : persist());

  return (
    <>
      <PageHeader
        title="Automação de revisões"
        description="Quais PRs o app encontra sozinho, como ele revisa e quando. Cada repositório pode ter as próprias regras em Repositórios."
      />
      <Tabs<Tab>
        label="Partes da automação"
        value={tab}
        onChange={(next) => set({ tab: next === 'discovery' ? undefined : next })}
        tabs={[
          { value: 'discovery', label: 'Descoberta de PRs', dirty: changed('discovery') },
          { value: 'rules', label: 'Regras de revisão', dirty: changed('rules') },
          { value: 'schedule', label: 'Agenda e limites', dirty: changed('schedule') },
        ]}
      />
      {tab === 'discovery' && (
        <DiscoveryTab
          value={draft.value.discovery}
          update={(changes) => change({ discovery: { ...draft.value.discovery, ...changes } })}
        />
      )}
      {tab === 'rules' && <RulesTab value={draft.value} update={change} />}
      {tab === 'schedule' && <ScheduleTab value={draft.value} update={change} />}
      <SaveBar dirty={draft.dirty} busy={busy} note={note} onSave={save} onReset={draft.reset} />
      <ConfirmDialog
        open={confirming}
        title="Publicar revisões direto em seu nome?"
        confirmLabel="Ativar e salvar"
        onCancel={() => setConfirming(false)}
        onConfirm={persist}
      >
        Cada revisão vai para o GitHub pela sua conta assim que terminar,{' '}
        {draft.value.decisionMode === 'auto'
          ? 'podendo aprovar a PR ou pedir mudanças'
          : draft.value.decisionMode === 'never-approve'
            ? 'podendo pedir mudanças'
            : 'sempre como comentário'}
        . Você pode voltar atrás quando quiser.
      </ConfirmDialog>
    </>
  );
}
