import { FlaskConical, Info, Loader2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { DiscoveryPlan, DiscoveryPreview, DiscoverySettings } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, Card, Field, inputBase, Notice, PageHeader, Row, Section, Switch, textareaClass } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { href } from '../router.ts';
import { SourceList } from '../Status.tsx';

type ListKey = 'orgs' | 'repos' | 'labels' | 'excludeLabels' | 'authors' | 'excludeAuthors';
const listKeys: ListKey[] = ['orgs', 'repos', 'labels', 'excludeLabels', 'authors', 'excludeAuthors'];
const lines = (l: string[]) => l.join('\n');
const parseLines = (t: string) =>
  t
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);
const textsOf = (d: DiscoverySettings) => Object.fromEntries(listKeys.map((k) => [k, lines(d[k])])) as Record<ListKey, string>;

type Toggle = { key: 'direct' | 'team' | 'mentioned' | 'assigned' | 'authored' | 'participated' | 'followUp'; title: string; description: string };

const criteria: Toggle[] = [
  { key: 'direct', title: 'Revisão pedida diretamente a você', description: 'O caso mais comum: alguém escolheu você como revisor.' },
  { key: 'team', title: 'Revisão pedida a uma equipe sua', description: 'Pedidos para equipes de que você faz parte. O token do gh precisa do escopo read:org.' },
  { key: 'mentioned', title: 'PRs que mencionam você', description: 'Seu @login aparece na descrição ou nos comentários.' },
  { key: 'assigned', title: 'PRs atribuídas a você', description: 'Você está em “Assignees”.' },
  { key: 'authored', title: 'PRs abertas por você', description: 'Autorrevisão: o app só comenta, nunca aprova nem pede mudanças na própria PR.' },
  { key: 'participated', title: 'PRs em que você já revisou ou comentou', description: 'Inclui conversas antigas. Pode trazer muitas PRs.' },
  {
    key: 'followUp',
    title: 'Acompanhar PRs que você revisou',
    description: 'Por 14 dias depois de pedir mudanças ou comentar, a PR continua acompanhada mesmo sem um novo pedido de revisão. Só roda de novo quando houver mudança nova.',
  },
];

function dropped(typed: string, kept: string[]) {
  const keep = new Set(kept.map((k) => k.toLowerCase()));
  return parseLines(typed).filter((x) => !keep.has(x.toLowerCase().replace(/^@/, '')));
}

export function DiscoveryPage() {
  const { settings, github } = useAppState();
  const [form, setForm] = useState<DiscoverySettings>(settings.discovery);
  const [texts, setTexts] = useState(() => textsOf(settings.discovery));
  const [plan, setPlan] = useState<DiscoveryPlan | null>(null);
  const [preview, setPreview] = useState<DiscoveryPreview | null>(null);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const current = useMemo<DiscoverySettings>(() => ({ ...form, ...Object.fromEntries(listKeys.map((k) => [k, parseLines(texts[k])])) }), [form, texts]);
  const dirty = JSON.stringify(current) !== JSON.stringify(settings.discovery);

  useEffect(() => {
    if (dirty) return;
    setForm(settings.discovery);
    setTexts(textsOf(settings.discovery));
  }, [settings.discovery]);

  const key = JSON.stringify(current);
  useEffect(() => {
    const timer = setTimeout(() => {
      api
        .discoveryPlan(current)
        .then(setPlan)
        .catch(() => setPlan(null));
    }, 250);
    return () => clearTimeout(timer);
  }, [key]);

  const set = <K extends keyof DiscoverySettings>(k: K, value: DiscoverySettings[K]) => setForm((f) => ({ ...f, [k]: value }));
  const setText = (k: ListKey, value: string) => setTexts((t) => ({ ...t, [k]: value }));
  const save = () =>
    api
      .saveSettings({ discovery: plan?.discovery ?? current })
      .then(() => setMessage({ text: 'Critérios salvos. A lista de PRs está sendo atualizada agora; histórico e preferências por PR continuam como estavam.', error: false }))
      .catch((e: Error) => setMessage({ text: e.message, error: true }));
  const test = () => {
    setTesting(true);
    setPreview(null);
    api
      .previewDiscovery(current)
      .then(setPreview)
      .catch((e: Error) => setMessage({ text: e.message, error: true }))
      .finally(() => setTesting(false));
  };

  const invalid = plan ? listKeys.flatMap((k) => dropped(texts[k], plan.discovery[k]).map((x) => ({ k, x }))) : [];
  const nothing = !criteria.some((c) => current[c.key]);
  const entering = preview?.pulls.filter((p) => !p.excluded).length ?? 0;

  return (
    <div className="flex flex-col gap-5 pb-20">
      <PageHeader
        title="Descoberta de PRs"
        description="Quais PRs o app procura no GitHub. Uma PR entra se atender a qualquer critério ligado e passar por todos os filtros. Vale para a sincronização automática e para “Sincronizar agora”."
      />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="flex flex-col gap-5">
          <Section title="Critérios" description="Combine quantos quiser. A mesma PR achada por vários critérios aparece uma vez só, com todas as origens.">
            <div className="divide-y divide-line">
              {criteria.map((c) => (
                <Row key={c.key} title={c.title} description={c.description}>
                  <Switch label={c.title} checked={form[c.key]} onChange={(v) => set(c.key, v)} />
                </Row>
              ))}
            </div>
            {nothing && (
              <Notice tone="warn" icon={<TriangleAlert className="size-4" />} title="Nenhum critério ligado">
                A sincronização não vai encontrar PRs novas. Revisões pedidas por link continuam funcionando.
              </Notice>
            )}
          </Section>
          <Section
            title="Filtros"
            description={
              <>
                Valem para todos os critérios. O escopo de{' '}
                <a className="text-brand hover:underline" href={href(['repos'])}>
                  Repositórios
                </a>{' '}
                também vale.
              </>
            }
          >
            <Row title="Incluir rascunhos (draft)" description="Rascunhos ficam de fora por padrão. “Revisar agora” funciona em rascunhos.">
              <Switch label="Incluir rascunhos" checked={form.drafts} onChange={(v) => set('drafts', v)} />
            </Row>
            <Field label="Só PRs atualizadas nos últimos (dias)" htmlFor="updatedWithin" hint="0 desliga o limite. Útil para não trazer PRs paradas há meses.">
              <input id="updatedWithin" type="number" min={0} max={365} className={inputBase + ' w-32'} value={form.updatedWithinDays} onChange={(e) => set('updatedWithinDays', Number(e.target.value))} />
            </Field>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Somente nestas organizações" htmlFor="orgs" hint="Uma por linha. Vazio aceita todas.">
                <textarea id="orgs" className={textareaClass} rows={3} value={texts.orgs} onChange={(e) => setText('orgs', e.target.value)} placeholder="minha-empresa" />
              </Field>
              <Field label="Somente nestes repositórios" htmlFor="repos" hint="dono/repo, um por linha. Com mais de um item, a busca traz tudo e o app filtra.">
                <textarea id="repos" className={textareaClass} rows={3} value={texts.repos} onChange={(e) => setText('repos', e.target.value)} placeholder="minha-empresa/api" />
              </Field>
              <Field label="Somente com uma destas labels" htmlFor="labels" hint="Uma por linha. Vazio aceita todas.">
                <textarea id="labels" className={textareaClass} rows={3} value={texts.labels} onChange={(e) => setText('labels', e.target.value)} />
              </Field>
              <Field label="Nunca com estas labels" htmlFor="excludeLabels" hint="Uma por linha. Ex.: wip, não revisar.">
                <textarea id="excludeLabels" className={textareaClass} rows={3} value={texts.excludeLabels} onChange={(e) => setText('excludeLabels', e.target.value)} />
              </Field>
              <Field label="Somente destes autores" htmlFor="authors" hint="Um login por linha. Vazio aceita todos.">
                <textarea id="authors" className={textareaClass} rows={3} value={texts.authors} onChange={(e) => setText('authors', e.target.value)} />
              </Field>
              <Field label="Ignorar estes autores" htmlFor="excludeAuthors" hint="Um login por linha. Ex.: dependabot[bot].">
                <textarea id="excludeAuthors" className={textareaClass} rows={3} value={texts.excludeAuthors} onChange={(e) => setText('excludeAuthors', e.target.value)} />
              </Field>
            </div>
          </Section>
        </div>
        <div className="flex flex-col gap-5 xl:sticky xl:top-0 xl:self-start">
          <Card className="flex flex-col gap-3 p-5">
            <h2 className="font-semibold">Resumo</h2>
            {plan ? (
              <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
                {plan.summary.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Calculando…</p>
            )}
            {invalid.length > 0 && (
              <Notice tone="warn" icon={<TriangleAlert className="size-4" />} title="Itens ignorados por formato inválido">
                {invalid.map((i) => i.x).join(', ')}
              </Notice>
            )}
          </Card>
          <Card className="flex flex-col gap-3 p-5">
            <div className="flex items-center gap-2">
              <h2 className="flex-1 font-semibold">Buscas no GitHub</h2>
              <Badge>{plan?.queries.length ?? 0} por sincronização</Badge>
            </div>
            <ul className="flex flex-col gap-2">
              {plan?.queries.map((q) => (
                <li key={q.source + q.query} className="text-xs">
                  <p className="font-medium">{q.label}</p>
                  <code className="mt-0.5 block rounded bg-soft px-2 py-1 break-all">{q.query}</code>
                </li>
              ))}
            </ul>
            <p className="flex items-start gap-1.5 text-xs text-muted">
              <Info className="mt-0.5 size-3.5 shrink-0" />O GitHub permite 30 buscas por minuto. Cada busca traz até 300 PRs.
            </p>
            <Button disabled={testing || github.state !== 'connected'} onClick={test} title={github.state !== 'connected' ? 'Conecte o GitHub para testar.' : 'Faz as buscas agora, sem salvar nada.'}>
              {testing ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
              {testing ? 'Buscando…' : 'Testar critérios'}
            </Button>
          </Card>
        </div>
      </div>

      {preview && (
        <>
          <Notice tone="brand" icon={<FlaskConical className="size-4" />} title={`Teste: ${entering} PR(s) entrariam, ${preview.pulls.length - entering} ficariam de fora`}>
            {preview.queries.map((q) => `${q.label}: ${q.error ? 'falhou (' + q.error + ')' : q.count}`).join(' · ')}
            {preview.followUp > 0 && ` · Acompanhamento: ${preview.followUp} PR(s) já conhecidas`}
            . Nada foi salvo.
          </Notice>
          <DataTable<DiscoveryPreview['pulls'][number]>
            title="PRs encontradas no teste"
            source={{ rows: preview.pulls }}
            prefix="t_"
            rowKey={(r) => r.key}
            defaultPageSize={25}
            empty="Nenhuma PR encontrada com esses critérios."
            columns={[
              { key: 'key', header: 'PR', render: (r) => <span className="font-medium">{r.key}</span> },
              { key: 'title', header: 'Título', render: (r) => <span className="line-clamp-1 max-w-[50ch]">{r.title}</span> },
              { key: 'author', header: 'Autor', render: (r) => r.author },
              { key: 'sources', header: 'Encontrada por', render: (r) => <SourceList sources={r.sources} max={3} /> },
              {
                key: 'excluded',
                header: 'Resultado',
                render: (r) => (r.excluded ? <span className="text-xs text-muted">Fica de fora: {r.excluded}</span> : <Badge tone="ok">Entra</Badge>),
              },
            ]}
          />
        </>
      )}

      {(dirty || message) && (
        <div className="fixed right-0 bottom-0 left-0 z-10 border-t border-line bg-card/95 backdrop-blur">
          <div className="mx-auto flex max-w-[1600px] items-center justify-end gap-3 px-6 py-3">
            <span className={'mr-auto text-sm ' + (message?.error ? 'text-bad' : 'text-muted')}>
              {dirty ? 'Há alterações não salvas. PRs que deixarem de atender aos critérios saem da fila; o histórico continua.' : message?.text}
            </span>
            {dirty ? (
              <>
                <Button
                  onClick={() => {
                    setForm(settings.discovery);
                    setTexts(textsOf(settings.discovery));
                  }}
                >
                  Descartar
                </Button>
                <Button variant="primary" onClick={save}>
                  Salvar critérios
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
    </div>
  );
}

