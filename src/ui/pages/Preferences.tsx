import { CircleArrowUp, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { NotificationMode, Settings, UpdateKind, UpdateStatus } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, PageHeader, Row, Section, Select, Switch } from '../components.tsx';
import { useAppState } from '../context.ts';
import { time } from '../format.ts';

const RELEASES_URL = 'https://github.com/Boteco-do-Prompt/lupa-pr/releases/latest';

const kindText: Record<UpdateKind, string> = {
  deb: 'Instalado pelo pacote .deb: o app baixa sozinho e pede sua senha para instalar.',
  mac: 'O app baixa sozinho e instala ao fechar.',
  squirrel: 'O app baixa sozinho e usa a nova versão na próxima abertura.',
  manual: 'Esta instalação não se atualiza sozinha: o app avisa e você baixa o instalador.',
};

const installText: Record<UpdateKind, string> = {
  deb: 'Instalar (pede senha)',
  mac: 'Reiniciar e atualizar',
  squirrel: 'Reiniciar e atualizar',
  manual: '',
};

function UpdateSection({ update, autoUpdate }: { update: UpdateStatus; autoUpdate: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const busy = update.state === 'checking' || update.state === 'downloading' || update.state === 'installing';
  const act = (action: () => Promise<unknown>) => {
    setError(null);
    action().catch((e: Error) => setError(e.message));
  };
  return (
    <Section title="Atualizações" description={kindText[update.kind]}>
      <Row title={`Versão ${update.current}`} description={update.checkedAt ? `Última verificação: ${time(update.checkedAt)}` : 'Ainda não verificado nesta sessão.'}>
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
      <Row title="Atualizar automaticamente" description="Procura uma nova versão ao abrir e a cada 6 horas, e baixa sozinho.">
        <Switch label="Atualizar automaticamente" checked={autoUpdate} onChange={(value) => api.saveSettings({ autoUpdate: value })} />
      </Row>
    </Section>
  );
}

const notificationText: Record<NotificationMode, string> = {
  all: 'Todas as rodadas',
  important: 'Pendentes de você, mudanças pedidas e falhas',
  failures: 'Só falhas',
  none: 'Nenhuma',
};

export function PreferencesPage() {
  const { settings, update } = useAppState();
  return (
    <>
      <PageHeader title="Preferências" description="Aparência e comportamento do aplicativo nesta máquina." />
      <Section title="Aparência">
        <Row title="Tema">
          <div className="w-48">
            <Select<Settings['theme']>
              label="Tema"
              value={settings.theme}
              onChange={(theme) => api.saveSettings({ theme })}
              options={[
                { value: 'system', label: 'Do sistema' },
                { value: 'light', label: 'Claro' },
                { value: 'dark', label: 'Escuro' },
              ]}
            />
          </div>
        </Row>
      </Section>
      <Section title="Notificações">
        <Row title="Avisar quando" description="Clicar na notificação abre a rodada.">
          <div className="w-80">
            <Select<NotificationMode> label="Notificações" value={settings.notifications} onChange={(notifications) => api.saveSettings({ notifications })} options={(Object.keys(notificationText) as NotificationMode[]).map((value) => ({ value, label: notificationText[value] }))} />
          </div>
        </Row>
      </Section>
      <Section title="Sistema">
        <Row title="Iniciar com o sistema" description="Abre o app escondido na bandeja ao entrar na sessão.">
          <Switch label="Iniciar com o sistema" checked={settings.autostart} onChange={(autostart) => api.saveSettings({ autostart })} />
        </Row>
      </Section>
      {update && <UpdateSection update={update} autoUpdate={settings.autoUpdate} />}
    </>
  );
}
