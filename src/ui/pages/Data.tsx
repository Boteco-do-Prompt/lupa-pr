import { Eraser } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DataStats } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, ConfirmDialog, inputClass, PageHeader, Row, Section, Stat, useBusy } from '../components.tsx';
import { useAppState } from '../context.ts';
import { bytes } from '../format.ts';

type Kind = 'old-rounds' | 'history' | 'logs' | 'agents' | 'settings';

const confirmText: Record<Kind, { title: string; body: string; label: string }> = {
  'old-rounds': { title: 'Apagar rodadas antigas?', body: 'As rodadas mais antigas que o prazo e seus apontamentos serão apagados.', label: 'Apagar' },
  history: { title: 'Apagar todo o histórico?', body: 'Todas as rodadas, apontamentos e PRs sem marcação serão apagados. As PRs abertas voltam a aparecer na próxima verificação.', label: 'Apagar histórico' },
  logs: { title: 'Limpar o registro de atividade?', body: 'Todas as entradas do registro serão apagadas.', label: 'Limpar' },
  agents: { title: 'Limpar cache dos agentes?', body: 'As pausas temporárias por cota ou login são removidas e os agentes são verificados de novo.', label: 'Limpar' },
  settings: { title: 'Restaurar os ajustes padrão?', body: 'Regras, ranking de agentes, escopo de repositórios e preferências voltam ao padrão. Configurações por repositório são mantidas.', label: 'Restaurar' },
};

export function DataPage() {
  const { version } = useAppState();
  const [stats, setStats] = useState<DataStats | null>(null);
  const [days, setDays] = useState(30);
  const [confirm, setConfirm] = useState<Kind | null>(null);
  const { busy, run, note } = useBusy();

  useEffect(() => {
    api.stats().then(setStats);
  }, [version]);

  const execute = (kind: Kind) =>
    run(async () => {
      const removed = await api.clearData(kind, days);
      setStats(await api.stats());
      return removed;
    }, 'Concluído.');

  return (
    <>
      <PageHeader title="Dados locais" description="Tudo fica num banco SQLite nesta máquina. Nada é enviado para servidores do app." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Tamanho do banco" value={stats ? bytes(stats.bytes) : '—'} />
        <Stat label="PRs" value={stats?.pulls ?? '—'} />
        <Stat label="Rodadas" value={stats?.rounds ?? '—'} />
        <Stat label="Apontamentos" value={stats?.findings ?? '—'} />
        <Stat label="Repositórios" value={stats?.repos ?? '—'} />
        <Stat label="Registros de atividade" value={stats?.logs ?? '—'} />
      </div>
      <Section title="Limpeza" description="O app guarda à parte quais comentários já publicou, para não repeti-los nas PRs abertas mesmo depois de uma limpeza.">
        <Row title="Rodadas antigas" description="Apaga rodadas iniciadas há mais dias que o informado.">
          <div className="flex items-center gap-2">
            <input type="number" min={1} max={3650} className={inputClass + ' w-24'} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Dias" />
            <span className="text-sm text-muted">dias</span>
            <Button disabled={busy} onClick={() => setConfirm('old-rounds')}>
              <Eraser className="size-4" />
              Apagar
            </Button>
          </div>
        </Row>
        <Row title="Todo o histórico" description="Rodadas, apontamentos e PRs. Mantém repositórios, regras e PRs ignoradas.">
          <Button variant="danger" disabled={busy} onClick={() => setConfirm('history')}>
            Apagar histórico
          </Button>
        </Row>
        <Row title="Registro de atividade">
          <Button disabled={busy} onClick={() => setConfirm('logs')}>
            Limpar registro
          </Button>
        </Row>
        <Row title="Cache dos agentes" description="Remove pausas por cota/login e verifica os agentes de novo.">
          <Button disabled={busy} onClick={() => setConfirm('agents')}>
            Limpar cache
          </Button>
        </Row>
        <Row title="Ajustes" description="Volta regras, ranking e preferências ao padrão.">
          <Button variant="danger" disabled={busy} onClick={() => setConfirm('settings')}>
            Restaurar padrão
          </Button>
        </Row>
        {note}
      </Section>
      {confirm && (
        <ConfirmDialog
          open
          title={confirmText[confirm].title}
          confirmLabel={confirmText[confirm].label}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const kind = confirm;
            setConfirm(null);
            void execute(kind);
          }}
        >
          {confirmText[confirm].body}
        </ConfirmDialog>
      )}
    </>
  );
}
