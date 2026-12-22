import { CircleArrowUp, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { NotificationMode, Settings, UpdateKind, UpdateStatus } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, PageHeader, Row, Section, Select, Switch, useBusy } from '../components.tsx';
import { useAppState } from '../context.ts';
import { options, relative } from '../format.ts';

const RELEASES_URL = 'https://github.com/Boteco-do-Prompt/lupa-pr/releases/latest';

const kindText: Record<UpdateKind, string> = {
  deb: 'Instalado pelo pacote .deb: o app baixa sozinho e pede sua senha para instalar.',
  mac: 'O app baixa sozinho e instala ao fechar.',
  squirrel: 'O app baixa sozinho e usa a nova versão na próxima abertura.',
  manual: 'Esta instalação não se atualiza sozinha: quando sai uma versão nova, você baixa o instalador.',
};

const installText: Record<UpdateKind, string> = {
  deb: 'Instalar (pede senha)',
  mac: 'Reiniciar e atualizar',
  squirrel: 'Reiniciar e atualizar',
  manual: '',
};

function UpdateSection({ update, autoUpdate }: { update: UpdateStatus; autoUpdate: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const automatic = update.kind === 'manual' ? 'Avisar quando sair uma versão nova' : 'Atualizar automaticamente';
  const busy = update.state === 'checking' || update.state === 'downloading' || update.state === 'installing';
  const act = (action: () => Promise<unknown>) => {
    setError(null);
    action().catch((e: Error) => setError(e.message));
  };
  return (
    <Section title="Atualizações" description={kindText[update.kind]}>
      <Row title={`Versão ${update.current}`} description={update.checkedAt ? `Verificada ${relative(update.checkedAt)}` : 'Ainda não verificada desde que o app abriu.'}>
        <div className="flex items-center gap-2">
          {update.state === 'ready' && (
            <Button size="sm" variant="primary" onClick={() => act(api.installUpdate)}>
              <CircleArrowUp className="size-4" />
              {installText[update.kind]}
            </Button>
          )}
          {update.state === 'available' && (
            <Button size="sm" variant="primary" onClick={() => act(() => api.openUrl(update.url ?? RELEASES_URL))}>
              <ExternalLink className="size-4" />
              Baixar a versão {update.latest}
            </Button>
          )}
          <Button size="sm" disabled={busy || update.state === 'ready'} onClick={() => act(api.checkUpdate)}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            Verificar agora
          </Button>
        </div>
      </Row>
      {(update.message || error) && (
        <p role="status" className={update.state === 'error' || error ? 'text-sm text-bad' : 'text-sm text-muted'}>
          {error ?? update.message}
          {update.latest && update.state !== 'up-to-date' && update.url && (
            <>
              {' '}
              <a className="underline hover:text-fg" href={update.url} onClick={(e) => { e.preventDefault(); act(() => api.openUrl(update.url!)); }}>
                Ver novidades da {update.latest}
              </a>
            </>
          )}
        </p>
      )}
      <div className="border-t border-line">
        <Row title={automatic} description={`Procura uma versão nova ao abrir o app e a cada 6 horas${update.kind === 'manual' ? ', e avisa aqui e no topo da janela' : ', e já deixa baixada'}.`}>
          <Switch label={automatic} checked={autoUpdate} onChange={(value) => act(() => api.saveSettings({ autoUpdate: value }))} />
        </Row>
      </div>
    </Section>
  );
}

const notificationText: Record<NotificationMode, string> = {
  all: 'Todas as rodadas',
  important: 'Pendências, mudanças pedidas e falhas',
  failures: 'Só falhas',
  none: 'Nenhuma',
};

export function PreferencesPage() {
  const { settings, update } = useAppState();
  const { run, note } = useBusy();
  const save = (patch: Partial<Settings>) => void run(() => api.saveSettings(patch));
  return (
    <>
      <PageHeader title="Preferências" description="Como o app se comporta nesta máquina. As mudanças valem na hora." />
      <Section title="Aplicativo">
        <div className="divide-y divide-line">
          <Row title="Tema">
            <span className="w-48 shrink-0">
              <Select<Settings['theme']>
                label="Tema"
                value={settings.theme}
                onChange={(theme) => save({ theme })}
                options={[
                  { value: 'system', label: 'Do sistema' },
                  { value: 'light', label: 'Claro' },
                  { value: 'dark', label: 'Escuro' },
                ]}
              />
            </span>
          </Row>
          <Row title="Notificações" description="Clicar numa notificação abre a rodada.">
            <span className="w-80 min-w-0">
              <Select<NotificationMode> label="Notificações" value={settings.notifications} onChange={(notifications) => save({ notifications })} options={options(notificationText)} />
            </span>
          </Row>
          <Row title="Iniciar com o sistema" description="Abre escondido na bandeja quando você entra na sessão.">
            <Switch label="Iniciar com o sistema" checked={settings.autostart} onChange={(autostart) => save({ autostart })} />
          </Row>
        </div>
        {note}
      </Section>
      {update && <UpdateSection update={update} autoUpdate={settings.autoUpdate} />}
    </>
  );
}
