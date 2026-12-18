import { CheckCircle2, CircleAlert, Copy, ExternalLink, LogIn, LogOut, RefreshCw, Unplug } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { Badge, Button, ConfirmDialog, PageHeader, Row, Section, useBusy } from '../components.tsx';
import { useAppState } from '../context.ts';

const stateText = {
  connected: 'Conectada',
  'app-disconnected': 'Desconectada do app',
  'logged-out': 'Sem login no gh',
  'missing-gh': 'gh não instalado',
  unknown: 'Verificando…',
} as const;

export function AccountPage() {
  const { github } = useAppState();
  const { busy, run, note } = useBusy();
  const [confirm, setConfirm] = useState<'app' | 'logout' | null>(null);

  useEffect(() => {
    void api.refreshAccount();
  }, []);

  const flow = github.loginFlow;
  const connected = github.state === 'connected';

  return (
    <>
      <PageHeader title="Conta GitHub" description="O app usa a conta autenticada no GitHub CLI (gh) desta máquina para ler PRs e publicar revisões." />
      <Section
        title="Situação"
        actions={
          <Button size="sm" disabled={busy} onClick={() => run(() => api.refreshAccount())}>
            <RefreshCw className="size-4" />
            Verificar
          </Button>
        }
      >
        <Row title="Conta" description={github.login ? '@' + github.login : 'Nenhuma conta em uso'}>
          <Badge tone={connected ? 'ok' : 'warn'}>
            {connected ? <CheckCircle2 className="size-3.5" /> : <CircleAlert className="size-3.5" />}
            {stateText[github.state]}
          </Badge>
        </Row>
        {github.state === 'missing-gh' && <p className="text-sm text-muted">Instale o GitHub CLI (pacote <code>gh</code>) e volte aqui.</p>}
      </Section>

      {flow && (
        <Section title="Conclua o login no navegador" description="Abra a página do GitHub e digite o código abaixo. Esta tela atualiza sozinha quando você autorizar.">
          <div className="flex flex-wrap items-center gap-3">
            <code className="rounded-lg bg-soft px-4 py-2 text-2xl font-semibold tracking-widest">{flow.code}</code>
            <Button size="sm" onClick={() => navigator.clipboard.writeText(flow.code)}>
              <Copy className="size-4" />
              Copiar código
            </Button>
            <Button size="sm" variant="primary" onClick={() => api.openUrl(flow.url)}>
              <ExternalLink className="size-4" />
              Abrir github.com/login/device
            </Button>
            <Button size="sm" variant="ghost" onClick={() => api.cancelLogin()}>
              Cancelar
            </Button>
          </div>
        </Section>
      )}

      <Section title="Ações">
        {!connected && github.state !== 'missing-gh' && (
          <Row title="Conectar" description={github.state === 'app-disconnected' ? 'Volta a usar a conta do gh já logada nesta máquina.' : 'Faz login no gh pelo navegador, com um código de uso único.'}>
            <Button variant="primary" disabled={busy || !!flow} onClick={() => run(() => api.connectGithub())}>
              <LogIn className="size-4" />
              Conectar
            </Button>
          </Row>
        )}
        {connected && (
          <Row title="Desconectar do app" description="O app para de ler e publicar, mas o gh continua logado para o terminal e outros programas.">
            <Button disabled={busy} onClick={() => setConfirm('app')}>
              <Unplug className="size-4" />
              Desconectar
            </Button>
          </Row>
        )}
        {(connected || github.state === 'app-disconnected') && (
          <Row title="Sair do gh nesta máquina" description="Executa gh auth logout. Afeta o terminal e qualquer outro programa que use o gh.">
            <Button variant="danger" disabled={busy} onClick={() => setConfirm('logout')}>
              <LogOut className="size-4" />
              Sair do gh
            </Button>
          </Row>
        )}
        {note}
      </Section>

      <ConfirmDialog
        open={confirm === 'app'}
        title="Desconectar o GitHub do app?"
        confirmLabel="Desconectar"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(() => api.disconnectGithub(false), 'GitHub desconectado do app.');
        }}
      >
        A revisão automática para até você conectar de novo. O login do gh continua valendo fora do app.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'logout'}
        title="Sair do gh nesta máquina?"
        confirmLabel="Sair do gh"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(() => api.disconnectGithub(true), 'Sessão do gh encerrada.');
        }}
      >
        Isso executa <code>gh auth logout</code> para @{github.login}. Comandos gh no terminal e outros programas também perdem o acesso até um novo login.
      </ConfirmDialog>
    </>
  );
}
