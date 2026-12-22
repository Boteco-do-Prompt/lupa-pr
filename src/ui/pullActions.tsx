import { ArrowDown, ArrowUp, ArrowUpDown, Equal, ExternalLink, Eye, EyeOff, Play, Power, PowerOff, ScanSearch, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { Priority, PullAction, PullRow } from '../service/types.ts';
import { api } from './api.ts';
import { Button, ConfirmDialog, Menu, summarizeResults, useBusy, type MenuItem } from './components.tsx';

export type PullTarget = Pick<PullRow, 'key' | 'url' | 'open' | 'ignored' | 'disabled' | 'priority' | 'queue'>;

const verbs: Record<PullAction, string> = {
  ignore: 'Ignoradas',
  restore: 'Restauradas',
  disable: 'Automação desligada',
  enable: 'Automação ligada',
  priority: 'Prioridade alterada',
  review: 'Adicionadas à fila',
  'full-review': 'Adicionadas à fila',
  cancel: 'Canceladas',
};

type Pending = { targets: PullTarget[]; action: 'ignore' | 'cancel'; done?: () => void };

export function usePullActions() {
  const { busy, run, note, setMessage } = useBusy();
  const [pending, setPending] = useState<Pending | null>(null);

  const apply = (targets: PullTarget[], action: PullAction, value?: Priority, done?: () => void) =>
    run(async () => {
      const results = await api.pullAction(
        targets.map((t) => t.key),
        action,
        value,
      );
      setMessage({ text: summarizeResults(results, verbs[action]), error: results.length > 0 && results.every((r) => !r.ok) });
      done?.();
    });

  const request = (targets: PullTarget[], action: PullAction, value?: Priority, done?: () => void) => {
    if (!targets.length) return;
    const running = targets.some((t) => t.queue?.status === 'running');
    if (action === 'ignore' && (targets.length > 1 || running)) setPending({ targets, action, done });
    else if (action === 'cancel' && (running || targets.length > 1)) setPending({ targets, action, done });
    else void apply(targets, action, value, done);
  };

  const items = (t: PullTarget, options: { automation?: boolean } = {}): MenuItem[] => {
    const running = t.queue?.status === 'running';
    const cannotRun = !t.open ? 'A PR está fechada.' : t.ignored ? 'Restaure a PR antes.' : running ? 'Já está em revisão.' : undefined;
    return [
      { label: 'Abrir no GitHub', icon: ExternalLink, onSelect: () => void api.openUrl(t.url) },
      'separator',
      { label: 'Revisar agora', icon: Play, disabled: !!cannotRun, hint: cannotRun ?? 'Entra na frente da fila automática.', onSelect: () => request([t], 'review') },
      {
        label: 'Revisão completa',
        icon: ScanSearch,
        disabled: !!cannotRun,
        hint: cannotRun ?? 'Analisa o diff inteiro, sem limitar ao que mudou desde a última revisão.',
        onSelect: () => request([t], 'full-review'),
      },
      { label: running ? 'Cancelar a revisão em andamento' : 'Tirar da fila', icon: XCircle, disabled: !t.queue, hint: t.queue ? undefined : 'A PR não está na fila.', onSelect: () => request([t], 'cancel') },
      'separator',
      { label: 'Prioridade alta', icon: ArrowUp, disabled: t.priority === 1, onSelect: () => request([t], 'priority', 1) },
      { label: 'Prioridade normal', icon: Equal, disabled: t.priority === 0, onSelect: () => request([t], 'priority', 0) },
      { label: 'Prioridade baixa', icon: ArrowDown, disabled: t.priority === -1, onSelect: () => request([t], 'priority', -1) },
      'separator',
      ...(options.automation === false
        ? []
        : [
            t.disabled
              ? { label: 'Ligar revisão automática', icon: Power, onSelect: () => request([t], 'enable') }
              : { label: 'Desligar revisão automática', icon: PowerOff, hint: '“Revisar agora” continua funcionando.', onSelect: () => request([t], 'disable') },
          ]),
      t.ignored
        ? { label: 'Restaurar', icon: Eye, onSelect: () => request([t], 'restore') }
        : { label: 'Ignorar PR', icon: EyeOff, danger: true, hint: 'Sai da fila e da lista principal. Nada muda no GitHub.', onSelect: () => request([t], 'ignore') },
    ];
  };

  const bulk = (rows: PullTarget[], clear: () => void, view?: string) => (
    <>
      <Button size="sm" disabled={busy} onClick={() => request(rows, 'review', undefined, clear)}>
        <Play className="size-4" />
        Revisar agora
      </Button>
      <Menu
        label="Prioridade das selecionadas"
        size="sm"
        trigger={
          <>
            <ArrowUpDown className="size-4" />
            Prioridade
          </>
        }
        items={[
          { label: 'Alta', icon: ArrowUp, onSelect: () => request(rows, 'priority', 1, clear) },
          { label: 'Normal', icon: Equal, onSelect: () => request(rows, 'priority', 0, clear) },
          { label: 'Baixa', icon: ArrowDown, onSelect: () => request(rows, 'priority', -1, clear) },
        ]}
      />
      <Button size="sm" disabled={busy} onClick={() => request(rows, 'disable', undefined, clear)}>
        <PowerOff className="size-4" />
        Desligar automação
      </Button>
      <Button size="sm" disabled={busy} onClick={() => request(rows, 'enable', undefined, clear)}>
        <Power className="size-4" />
        Ligar automação
      </Button>
      {rows.some((r) => r.queue) && (
        <Button size="sm" disabled={busy} onClick={() => request(rows.filter((r) => r.queue), 'cancel', undefined, clear)}>
          <XCircle className="size-4" />
          Tirar da fila
        </Button>
      )}
      {view === 'ignored' || rows.every((r) => r.ignored) ? (
        <Button size="sm" disabled={busy} onClick={() => request(rows, 'restore', undefined, clear)}>
          <Eye className="size-4" />
          Restaurar
        </Button>
      ) : (
        <Button size="sm" variant="danger" disabled={busy} onClick={() => request(rows, 'ignore', undefined, clear)}>
          <EyeOff className="size-4" />
          Ignorar
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={clear}>
        Limpar seleção
      </Button>
    </>
  );

  const running = pending?.targets.some((t) => t.queue?.status === 'running') ?? false;
  const dialog = pending && (
    <ConfirmDialog
      open
      danger
      title={pending.action === 'ignore' ? `Ignorar ${pending.targets.length} PR(s)?` : pending.targets.length > 1 ? `Tirar ${pending.targets.length} PR(s) da fila?` : 'Cancelar a revisão em andamento?'}
      confirmLabel={pending.action === 'ignore' ? 'Ignorar' : 'Cancelar execução'}
      onCancel={() => setPending(null)}
      onConfirm={() => {
        const { targets, action, done } = pending;
        setPending(null);
        void apply(targets, action, undefined, done);
      }}
    >
      {pending.action === 'ignore' ? (
        <>
          Elas saem da fila e da lista principal e não voltam nas próximas sincronizações.{running && ' A revisão em andamento será cancelada.'} Nada muda no GitHub. Para desfazer, use “Restaurar” na
          aba Ignoradas.
        </>
      ) : (
        <>
          {running && 'O agente é interrompido e nada é publicado. '}O commit atual não volta sozinho para a fila: só com um novo commit ou com “Revisar agora”. O cancelamento não conta como falha.
        </>
      )}
    </ConfirmDialog>
  );

  return { busy, note, request, items, bulk, dialog };
}
