import { CheckCircle2, CircleAlert, ExternalLink, LogIn, LogOut, RefreshCw, TriangleAlert, Unplug } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { GithubStatus } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, ConfirmDialog, CopyButton, Loading, LoadError, Notice, PageHeader, Row, Section, useBusy, useLoad } from '../components.tsx';
import { useAppState } from '../context.ts';
import { relative, time } from '../format.ts';

const NEEDED_SCOPES: Record<string, string> = { repo: 'o app não lê repositórios privados', 'read:org': 'o app não acha pedidos de revisão feitos a equipes' };
const LOW_QUOTA = 0.1;

const resourceText: Record<string, string> = { core: 'Leitura e publicação', search: 'Busca de PRs', graphql: 'Consultas em lote' };

const stateText: Record<GithubStatus['state'], { label: string; help: string }> = {
  connected: { label: 'Conectada', help: 'O app lê PRs e publica revisões com esta conta.' },
  'app-disconnected': { label: 'Desconectada do app', help: 'O gh continua logado para o terminal, mas o app não usa a conta.' },
  'logged-out': { label: 'Sem login', help: 'Faça login pelo navegador, com um código de uso único.' },
  'missing-gh': { label: 'gh não instalado', help: 'Instale o GitHub CLI (pacote gh) e verifique de novo.' },
  unknown: { label: 'Verificando…', help: 'Consultando o gh desta máquina.' },
};

function Access() {
  const { data, error, loading, reload } = useLoad(() => api.githubDetails(), []);
  const missing = data?.scopes ? Object.keys(NEEDED_SCOPES).filter((s) => !data.scopes!.includes(s)) : [];
  return (
    <Section
      title="Permissões e cota"
      description="O token fica com o gh e nunca aparece aqui. O app só lê as permissões e quanto resta da cota."
      actions={
        <Button size="sm" disabled={loading} onClick={reload}>
          <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} />
          Atualizar
        </Button>
      }
    >
      {error ? (
        <LoadError message={error} onRetry={reload} />
      ) : !data ? (
        <Loading />
      ) : (
        <>
          {missing.length > 0 && (
            <Notice
              tone="warn"
              icon={<TriangleAlert className="size-4" />}
              title={missing.length > 1 ? 'Faltam permissões no token' : 'Falta uma permissão no token'}
              action={
                <CopyButton size="sm" text={`gh auth refresh -s ${missing.join(',')}`} copied="Comando copiado" title="Cole no terminal para completar as permissões">
                  Copiar comando
                </CopyButton>
              }
            >
              {missing.map((s) => `Sem ${s}, ${NEEDED_SCOPES[s]}.`).join(' ')} Rode <code>gh auth refresh -s {missing.join(',')}</code> no terminal.
            </Notice>
          )}
          <p className="text-sm">
            <span className="text-muted">Permissões do token: </span>
            {data.scopes === null ? 'o gh não informou. Tokens de granularidade fina não listam as permissões.' : data.scopes.join(', ') || 'nenhuma'}
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th scope="col" className="py-1.5 font-medium">
                  Cota do GitHub
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Restam
                </th>
                <th scope="col" className="py-1.5 pl-6 font-medium">
                  Renova
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rate.map((r) => (
                <tr key={r.resource} className="border-b border-line last:border-0">
                  <td className="py-2">{resourceText[r.resource] ?? r.resource}</td>
                  <td className={'py-2 text-right tabular-nums ' + (r.remaining < r.limit * LOW_QUOTA ? 'font-medium text-warn' : '')}>
                    {r.remaining.toLocaleString('pt-BR')} de {r.limit.toLocaleString('pt-BR')}
                  </td>
                  <td className="py-2 pl-6 whitespace-nowrap text-muted" title={time(r.reset)}>
                    {relative(r.reset)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted">Se a cota acabar, o app espera a renovação sozinho e avisa no Painel.</p>
        </>
      )}
    </Section>
  );
}

export function AccountPage() {
  const { github } = useAppState();
  const { busy, run, note } = useBusy();
  const [confirm, setConfirm] = useState<'app' | 'logout' | null>(null);

  useEffect(() => {
    void api.refreshAccount();
  }, []);

  const flow = github.loginFlow;
  const connected = github.state === 'connected';
  const canConnect = github.state === 'app-disconnected' || github.state === 'logged-out';
  const { label, help } = stateText[github.state];

  return (
    <>
      <PageHeader
        title="Conta GitHub"
        description="O app usa a conta logada no GitHub CLI (gh) desta máquina."
        actions={
          <Button disabled={busy} onClick={() => run(() => api.refreshAccount(), 'Conta verificada.')}>
            <RefreshCw className="size-4" />
            Verificar de novo
          </Button>
        }
      />
      <Section title={github.login ? `@${github.login}` : 'Nenhuma conta em uso'} description={help} actions={<Badge tone={connected ? 'ok' : github.state === 'unknown' ? 'neutral' : 'warn'}>{connected ? <CheckCircle2 className="size-3.5" /> : <CircleAlert className="size-3.5" />}{label}</Badge>}>
        {flow && (
          <div className="flex flex-col gap-3 rounded-lg border border-brand/40 p-4">
            <p className="text-sm">
              <span className="font-medium">Digite este código no GitHub.</span> Esta tela atualiza sozinha quando você autorizar.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <code className="rounded-lg bg-soft px-4 py-2 text-2xl font-semibold tracking-widest">{flow.code}</code>
              <CopyButton text={flow.code} copied="Código copiado">
                Copiar código
              </CopyButton>
              <Button variant="primary" onClick={() => api.openUrl(flow.url)}>
                <ExternalLink className="size-4" />
                Abrir o GitHub
              </Button>
              <Button variant="ghost" onClick={() => api.cancelLogin()}>
                Cancelar
              </Button>
            </div>
          </div>
        )}
        <div className="divide-y divide-line">
          {canConnect && !flow && (
            <Row title="Conectar ao app" description={github.state === 'app-disconnected' ? 'Volta a usar a conta que já está logada no gh.' : 'Faz login no gh pelo navegador.'}>
              <Button variant="primary" disabled={busy} onClick={() => run(() => api.connectGithub())}>
                <LogIn className="size-4" />
                Conectar
              </Button>
            </Row>
          )}
          {connected && (
            <Row title="Desconectar do app" description="O app para de ler e publicar. O gh continua logado no terminal.">
              <Button disabled={busy} onClick={() => setConfirm('app')}>
                <Unplug className="size-4" />
                Desconectar
              </Button>
            </Row>
          )}
          {(connected || github.state === 'app-disconnected') && (
            <Row title="Sair do gh nesta máquina" description="Afeta também o terminal e qualquer outro programa que use o gh.">
              <Button variant="danger" className="shrink-0" disabled={busy} onClick={() => setConfirm('logout')}>
                <LogOut className="size-4" />
                Sair do gh
              </Button>
            </Row>
          )}
        </div>
        {note}
      </Section>
      {connected && <Access />}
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
        danger
        title="Sair do gh nesta máquina?"
        confirmLabel="Sair do gh"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(() => api.disconnectGithub(true), 'Sessão do gh encerrada.');
        }}
      >
        Roda <code>gh auth logout</code> para @{github.login}. O terminal e os outros programas que usam o gh também perdem o acesso até um novo login.
      </ConfirmDialog>
    </>
  );
}
