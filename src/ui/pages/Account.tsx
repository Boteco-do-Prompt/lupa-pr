import { CheckCircle2, CircleAlert, ExternalLink, LogIn, LogOut, RefreshCw, Unplug } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { GithubDetails } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, ConfirmDialog, CopyButton, PageHeader, Row, Section, useBusy } from '../components.tsx';
import { useAppState } from '../context.ts';
import { relative, time } from '../format.ts';

const resourceText: Record<string, string> = { core: 'API REST', search: 'Busca', graphql: 'GraphQL' };

function TokenDetails() {
  const [details, setDetails] = useState<GithubDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = () => {
    setLoading(true);
    api
      .githubDetails()
      .then((d) => {
        setDetails(d);
        setError(null);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);
  const scopes = details?.scopes;
  const missing = scopes ? ['repo', 'read:org'].filter((s) => !scopes.includes(s)) : [];
  return (
    <Section
      title="Permissões e limites da API"
      description="O token fica com o gh; o app só lê os escopos e quanto ainda resta da cota. O token nunca aparece aqui."
      actions={
        <Button size="sm" disabled={loading} onClick={load}>
          <RefreshCw className="size-4" />
          Atualizar
        </Button>
      }
    >
      {error && <p className="text-sm text-bad">{error}</p>}
      {details && (
        <>
          <Row title="Escopos do token" description={scopes === null ? 'O gh não informou os escopos (tokens de granularidade fina não listam escopos).' : undefined}>
            <div className="flex flex-wrap justify-end gap-1">
              {scopes?.map((s) => (
                <Badge key={s}>{s}</Badge>
              ))}
            </div>
          </Row>
          {missing.length > 0 && (
            <p className="text-sm text-warn">
              Faltam escopos: {missing.join(', ')}. Sem <code>repo</code> o app não lê repositórios privados; sem <code>read:org</code> não acha pedidos de revisão para equipes. Rode{' '}
              <code>gh auth refresh -s {missing.join(',')}</code> no terminal.
            </p>
          )}
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-1 font-medium">Recurso</th>
                <th className="py-1 font-medium">Restante</th>
                <th className="py-1 font-medium">Renova</th>
              </tr>
            </thead>
            <tbody>
              {details.rate.map((r) => (
                <tr key={r.resource} className="border-t border-line">
                  <td className="py-1.5">{resourceText[r.resource] ?? r.resource}</td>
                  <td className={'py-1.5 ' + (r.remaining < r.limit * 0.1 ? 'text-warn' : '')}>
                    {r.remaining} de {r.limit}
                  </td>
                  <td className="py-1.5 text-muted" title={time(r.reset)}>
                    {relative(r.reset)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted">A busca de PRs gasta da cota “Busca” (30 por minuto). Se ela acabar, o app espera a renovação sozinho e avisa no Painel.</p>
        </>
      )}
    </Section>
  );
}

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

      {connected && <TokenDetails />}

      {flow && (
        <Section title="Conclua o login no navegador" description="Abra a página do GitHub e digite o código abaixo. Esta tela atualiza sozinha quando você autorizar.">
          <div className="flex flex-wrap items-center gap-3">
            <code className="rounded-lg bg-soft px-4 py-2 text-2xl font-semibold tracking-widest">{flow.code}</code>
            <CopyButton size="sm" text={flow.code} copied="Código copiado">
              Copiar código
            </CopyButton>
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
