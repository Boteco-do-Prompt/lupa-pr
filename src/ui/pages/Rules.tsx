import { useEffect, useMemo, useState } from 'react';
import { checkFailureModes, type CheckFailureMode, type DecisionMode, type PublishMode, type Settings } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, Check, ConfirmDialog, Field, inputClass, PageHeader, Row, Section, Select, Switch, textareaClass } from '../components.tsx';
import { useAppState } from '../context.ts';
import { checkFailureText, decisionModeText, options, publishModeText } from '../format.ts';
import { href } from '../router.ts';

const days = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const lines = (l: string[]) => l.join('\n');
const parseLines = (t: string) => t.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);

type Draft = Settings & { _authors: string; _labels: string; _paths: string; _checks: string };

const toDraft = (s: Settings): Draft => ({ ...s, _authors: lines(s.triggers.authors), _labels: lines(s.triggers.labels), _paths: lines(s.ignoredPaths), _checks: lines(s.checks.ignored) });

const keys: (keyof Settings)[] = ['reviewPrompt', 'decisionMode', 'publishMode', 'blockOn', 'minConfidence', 'maxComments', 'allowNits', 'checks', 'triggers', 'schedule', 'intervalMinutes', 'maxReviewsPerHour', 'ignoredPaths', 'instructions', 'footer'];

export function RulesPage() {
  const { settings } = useAppState();
  const [draft, setDraft] = useState<Draft>(() => toDraft(settings));
  const [message, setMessage] = useState<string | null>(null);
  const [confirmAuto, setConfirmAuto] = useState(false);
  const [prompts, setPrompts] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => {
    api.options().then((o) => {
      setPrompts(o.prompts.filter((p) => p.kind === 'review'));
    });
  }, []);

  const patch = useMemo(() => {
    const next: Partial<Settings> = {};
    const current: Settings = {
      ...draft,
      triggers: { ...draft.triggers, authors: parseLines(draft._authors), labels: parseLines(draft._labels) },
      ignoredPaths: parseLines(draft._paths),
      checks: { ...draft.checks, ignored: parseLines(draft._checks) },
    };
    for (const key of keys) if (JSON.stringify(current[key]) !== JSON.stringify(settings[key])) (next as Record<string, unknown>)[key] = current[key];
    return next;
  }, [draft, settings]);
  const dirty = Object.keys(patch).length > 0;

  useEffect(() => {
    if (!dirty) setDraft(toDraft(settings));
  }, [settings]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const save = () => {
    if (patch.publishMode === 'auto' && settings.publishMode !== 'auto') return setConfirmAuto(true);
    persist();
  };
  const persist = () =>
    api
      .saveSettings(patch)
      .then(() => setMessage('Regras salvas.'))
      .catch((e: Error) => setMessage(e.message));

  return (
    <div className="flex flex-col gap-5 pb-20">
      <PageHeader title="Regras de revisão" description="Valem para todos os repositórios, exceto o que for personalizado em Repositórios." />

      <Section title="Decisão e publicação">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Modo de decisão" htmlFor="decisionMode" hint="“Nunca aprovar” troca a aprovação por um comentário; quem aprova é você.">
            <Select<DecisionMode> id="decisionMode" value={draft.decisionMode} onChange={(v) => set('decisionMode', v)} options={options(decisionModeText)} />
          </Field>
          <Field label="Publicação" htmlFor="publishMode" hint="“Revisar antes” deixa cada rodada em Pendentes de você para editar e publicar.">
            <Select<PublishMode> id="publishMode" value={draft.publishMode} onChange={(v) => set('publishMode', v)} options={options(publishModeText)} />
          </Field>
          <Field label="Pedir mudanças quando houver" htmlFor="blockOn">
            <Select id="blockOn" value={draft.blockOn} onChange={(v) => set('blockOn', v)} options={[{ value: 'blocker', label: 'Apontamento bloqueante' }, { value: 'major', label: 'Apontamento importante ou bloqueante' }]} />
          </Field>
          <Field label="Rodapé da revisão" htmlFor="footer">
            <input id="footer" className={inputClass} value={draft.footer} onChange={(e) => set('footer', e.target.value)} />
          </Field>
        </div>
      </Section>

      <Section title="Análise">
        <Field
          label="Prompt de revisão"
          htmlFor="reviewPrompt"
          hint={
            <>
              O prompt base que o agente segue. Crie e compare versões em{' '}
              <a className="text-brand hover:underline" href={href(['prompts'])}>
                Prompts
              </a>
              ; cada repositório pode usar outro. Os focos que entram na revisão ficam em{' '}
              <a className="text-brand hover:underline" href={href(['prompts'], { tab: 'focos' })}>
                Prompts › Focos
              </a>
              .
            </>
          }
        >
          <Select id="reviewPrompt" value={String(draft.reviewPrompt)} onChange={(v) => set('reviewPrompt', Number(v))} options={prompts.map((p) => ({ value: String(p.id), label: p.name }))} />
        </Field>
        <Check label="Aceitar apontamentos de detalhe (nit)" checked={draft.allowNits} onChange={(v) => set('allowNits', v)} />
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={`Confiança mínima: ${Math.round(draft.minConfidence * 100)}%`} htmlFor="confidence" hint="Apontamentos abaixo disso são descartados.">
            <input id="confidence" type="range" min={0} max={1} step={0.05} value={draft.minConfidence} onChange={(e) => set('minConfidence', Number(e.target.value))} />
          </Field>
          <Field label="Máximo de apontamentos por rodada" htmlFor="maxComments">
            <input id="maxComments" type="number" min={0} max={50} className={inputClass} value={draft.maxComments} onChange={(e) => set('maxComments', Number(e.target.value))} />
          </Field>
        </div>
        <Field label="Instruções para todas as revisões" htmlFor="instructions" hint="Somadas aos arquivos AGENTS.md, CLAUDE.md e .lupa.md da branch alvo de cada repositório.">
          <textarea id="instructions" className={textareaClass} rows={4} value={draft.instructions} onChange={(e) => set('instructions', e.target.value)} placeholder="Ex.: Use as convenções do time para tratamento de erros." />
        </Field>
        <Field label="Arquivos ignorados" htmlFor="paths" hint="Um padrão por linha. Aceita * e **.">
          <textarea id="paths" className={textareaClass} rows={4} value={draft._paths} onChange={(e) => set('_paths', e.target.value)} />
        </Field>
      </Section>

      <Section title="Gatilhos" description="Quais PRs entram na revisão automática. “Revisar uma PR específica” no Painel ignora estes filtros.">
        <Row title="Pedidos para as suas equipes" description="Além dos pedidos diretos para você.">
          <Switch label="Pedidos para equipes" checked={draft.triggers.teamRequests} onChange={(v) => set('triggers', { ...draft.triggers, teamRequests: v })} />
        </Row>
        <Row title="Autorrevisão das suas PRs" description="Revisa as PRs que você abriu, só com comentários.">
          <Switch label="Autorrevisão" checked={draft.triggers.ownPullRequests} onChange={(v) => set('triggers', { ...draft.triggers, ownPullRequests: v })} />
        </Row>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Somente destes autores" htmlFor="authors" hint="Um login por linha. Vazio aceita todos.">
            <textarea id="authors" className={textareaClass} rows={3} value={draft._authors} onChange={(e) => set('_authors', e.target.value)} />
          </Field>
          <Field label="Somente com uma destas labels" htmlFor="labels" hint="Uma por linha. Vazio aceita todas.">
            <textarea id="labels" className={textareaClass} rows={3} value={draft._labels} onChange={(e) => set('_labels', e.target.value)} />
          </Field>
        </div>
      </Section>

      <Section title="Checks da PR" description="O app lê os checks do commit (GitHub Actions e outros CIs), mostra o resultado ao agente e no texto da revisão, e não aprova uma PR com check falhando.">
        <Row title="Verificar os checks" description="Sem isso, a revisão ignora o CI.">
          <Switch label="Verificar checks" checked={draft.checks.enabled} onChange={(v) => set('checks', { ...draft.checks, enabled: v })} />
        </Row>
        {draft.checks.enabled && (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Quando algum check falhar" htmlFor="checkFailure">
                <Select<CheckFailureMode>
                  id="checkFailure"
                  value={draft.checks.onFailure}
                  onChange={(v) => set('checks', { ...draft.checks, onFailure: v })}
                  options={checkFailureModes.map((m) => ({ value: m, label: checkFailureText[m] }))}
                />
              </Field>
              <Field label="Esperar checks em andamento por até (minutos)" htmlFor="maxWait" hint="Depois desse prazo, revisa mesmo assim e avisa no texto. Revisões pedidas por link não esperam.">
                <input
                  id="maxWait"
                  type="number"
                  min={0}
                  max={720}
                  className={inputClass}
                  disabled={!draft.checks.waitPending}
                  value={draft.checks.maxWaitMinutes}
                  onChange={(e) => set('checks', { ...draft.checks, maxWaitMinutes: Number(e.target.value) })}
                />
              </Field>
            </div>
            <Row title="Esperar os checks terminarem antes de revisar" description="Evita revisar um commit cujo CI ainda não respondeu.">
              <Switch label="Esperar checks" checked={draft.checks.waitPending} onChange={(v) => set('checks', { ...draft.checks, waitPending: v })} />
            </Row>
            <Field label="Checks ignorados" htmlFor="ignoredChecks" hint="Um nome por linha; aceita * (ex.: deploy-preview*). Útil para checks opcionais ou instáveis.">
              <textarea id="ignoredChecks" className={textareaClass} rows={3} value={draft._checks} onChange={(e) => set('_checks', e.target.value)} />
            </Field>
          </>
        )}
      </Section>

      <Section title="Agenda e limites">
        <Row title="Revisar só em horário definido" description="Fora do horário, as PRs esperam a próxima janela.">
          <Switch label="Horário de revisão" checked={draft.schedule.enabled} onChange={(v) => set('schedule', { ...draft.schedule, enabled: v })} />
        </Row>
        {draft.schedule.enabled && (
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex gap-1">
              {days.map((d, i) => {
                const on = draft.schedule.days.includes(i);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set('schedule', { ...draft.schedule, days: on ? draft.schedule.days.filter((x) => x !== i) : [...draft.schedule.days, i].sort() })}
                    className={'h-9 w-11 cursor-pointer rounded-lg border text-sm ' + (on ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted')}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
            <Field label="Início" htmlFor="start">
              <input id="start" type="time" className={inputClass} value={draft.schedule.start} onChange={(e) => set('schedule', { ...draft.schedule, start: e.target.value })} />
            </Field>
            <Field label="Fim" htmlFor="end">
              <input id="end" type="time" className={inputClass} value={draft.schedule.end} onChange={(e) => set('schedule', { ...draft.schedule, end: e.target.value })} />
            </Field>
          </div>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Verificar a cada (minutos)" htmlFor="interval">
            <input id="interval" type="number" min={1} max={120} className={inputClass} value={draft.intervalMinutes} onChange={(e) => set('intervalMinutes', Number(e.target.value))} />
          </Field>
          <Field label="Máximo de rodadas por hora" htmlFor="perHour" hint="Protege sua cota dos agentes.">
            <input id="perHour" type="number" min={1} max={100} className={inputClass} value={draft.maxReviewsPerHour} onChange={(e) => set('maxReviewsPerHour', Number(e.target.value))} />
          </Field>
        </div>
      </Section>

      {(dirty || message) && (
        <div className="fixed right-0 bottom-0 left-0 z-10 border-t border-line bg-card/95 backdrop-blur">
          <div className="mx-auto flex max-w-[1600px] items-center justify-end gap-3 px-6 py-3">
            <span className="mr-auto text-sm text-muted">{dirty ? 'Há alterações não salvas.' : message}</span>
            {dirty ? (
              <>
                <Button onClick={() => setDraft(toDraft(settings))}>Descartar</Button>
                <Button variant="primary" onClick={save}>
                  Salvar
                </Button>
              </>
            ) : (
              <Button variant="ghost" onClick={() => setMessage(null)}>
                Fechar
              </Button>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmAuto}
        title="Publicar revisões direto em seu nome?"
        confirmLabel="Ativar publicação direta"
        onCancel={() => setConfirmAuto(false)}
        onConfirm={() => {
          setConfirmAuto(false);
          void persist();
        }}
      >
        Cada rodada será enviada ao GitHub pela sua conta assim que terminar, podendo aprovar a PR ou pedir mudanças conforme o modo de decisão. Você pode voltar para “Revisar antes de publicar” quando quiser.
      </ConfirmDialog>
    </div>
  );
}
