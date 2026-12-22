import { Bot, Clock, Hourglass, KeyRound, PauseCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { MAX_FAILED_ATTEMPTS, type UiState } from '../service/types.ts';
import { Button, Notice, type Tone } from './components.tsx';
import { useAppState } from './context.ts';
import { relative } from './format.ts';
import { go } from './router.ts';

export type Blocker = { id: 'github' | 'paused' | 'off-hours' | 'limit' | 'agents'; tone: Tone; icon: ReactNode; title: string; text: string; action?: { label: string; run: () => void } };

function missingAgents({ agents, providers }: UiState, stopped: boolean): Blocker | null {
  if (!providers.some((p) => p.checkedAt) || agents.some((a) => a.available)) return null;
  const next = agents.filter((a) => a.enabled && a.cooldownUntil).sort((a, b) => a.cooldownUntil!.localeCompare(b.cooldownUntil!))[0];
  const setup = providers.some((p) => p.ready) ? 'Crie um agente para o app poder revisar.' : 'Instale e faça login no Claude Code ou no Codex, ou use um modelo local pelo Ollama.';
  const effect = stopped
    ? 'Nada é revisado até um deles voltar.'
    : `Cada revisão que começa agora falha, e com ${MAX_FAILED_ATTEMPTS} falhas no mesmo commit a PR só volta se você pedir. Se for demorar, pause o serviço.`;
  return {
    id: 'agents',
    tone: 'warn',
    icon: <Bot className="size-4" />,
    title: !agents.length ? 'Nenhum agente cadastrado' : agents.some((a) => a.enabled) ? 'Nenhum agente disponível agora' : 'Nenhum agente ligado',
    text: [agents.length ? effect : setup, next && `${next.name} volta ${relative(next.cooldownUntil)}.`].filter(Boolean).join(' '),
    action: { label: 'Ver agentes', run: () => go(['agents']) },
  };
}

function stoppedQueue({ status, settings, github, overview }: UiState, manual: boolean): Blocker | null {
  if (github.state === 'missing-gh')
    return {
      id: 'github',
      tone: 'warn',
      icon: <KeyRound className="size-4" />,
      title: 'GitHub CLI (gh) não encontrado',
      text: 'O app usa a conta do gh para ler as PRs e publicar. Instale o gh e faça login.',
      action: { label: 'Resolver', run: () => go(['account']) },
    };
  if (github.state === 'app-disconnected' || github.state === 'logged-out')
    return {
      id: 'github',
      tone: 'warn',
      icon: <KeyRound className="size-4" />,
      title: 'GitHub desconectado',
      text: 'Nada é revisado até você conectar a sua conta do GitHub.',
      action: { label: 'Conectar', run: () => go(['account']) },
    };
  if (settings.paused)
    return {
      id: 'paused',
      tone: 'neutral',
      icon: <PauseCircle className="size-4" />,
      title: 'Revisão automática pausada',
      text: 'A fila fica parada até você retomar.' + (manual ? ' “Revisar agora” continua funcionando.' : ''),
    };
  if (status.state === 'off-hours')
    return {
      id: 'off-hours',
      tone: 'neutral',
      icon: <Clock className="size-4" />,
      title: 'Fora do horário de revisão',
      text: 'A fila automática volta na próxima janela.' + (manual ? ' “Revisar agora” roda na hora.' : ''),
      action: { label: 'Ajustar horário', run: () => go(['automation'], { tab: 'schedule' }) },
    };
  if (status.limitUntil && Date.parse(status.limitUntil) > Date.now())
    return {
      id: 'limit',
      tone: 'warn',
      icon: <Hourglass className="size-4" />,
      title: `Limite de ${settings.maxReviewsPerHour} rodadas por hora atingido`,
      text: `${overview.lastHour} na última hora. A fila automática volta ${relative(status.limitUntil)}.` + (manual ? ' “Revisar agora” não espera.' : ''),
      action: { label: 'Ajustar limite', run: () => go(['automation'], { tab: 'schedule' }) },
    };
  return null;
}

export function queueBlockers(state: UiState): Blocker[] {
  const stopped = stoppedQueue(state, state.agents.some((a) => a.available));
  return [stopped, missingAgents(state, !!stopped)].filter((b) => b !== null);
}

export function QueueBlockers() {
  return queueBlockers(useAppState()).map((blocker) => (
    <Notice
      key={blocker.id}
      tone={blocker.tone}
      icon={blocker.icon}
      title={blocker.title}
      action={
        blocker.action && (
          <Button size="sm" onClick={blocker.action.run}>
            {blocker.action.label}
          </Button>
        )
      }
    >
      {blocker.text}
    </Notice>
  ));
}
