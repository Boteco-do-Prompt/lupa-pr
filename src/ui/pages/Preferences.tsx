import type { NotificationMode, Settings } from '../../service/types.ts';
import { api } from '../api.ts';
import { PageHeader, Row, Section, Select, Switch } from '../components.tsx';
import { useAppState } from '../context.ts';

const notificationText: Record<NotificationMode, string> = {
  all: 'Todas as rodadas',
  important: 'Pendentes de você, mudanças pedidas e falhas',
  failures: 'Só falhas',
  none: 'Nenhuma',
};

export function PreferencesPage() {
  const { settings } = useAppState();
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
    </>
  );
}
