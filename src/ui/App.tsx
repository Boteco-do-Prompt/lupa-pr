import clsx from 'clsx';
import {
  Bot,
  ChevronRight,
  CircleArrowUp,
  Clock,
  Database,
  FolderGit2,
  GitPullRequest,
  History,
  KeyRound,
  LayoutDashboard,
  ListOrdered,
  MessageSquareText,
  PanelLeft,
  Pause,
  Play,
  Radar,
  ScrollText,
  SlidersHorizontal,
  SunMoon,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ComponentType } from 'react';
import type { AppState, UiState } from '../service/types.ts';
import { api } from './api.ts';
import { Button } from './components.tsx';
import { ErrorToasts, PageBoundary, useUiErrors } from './errors.tsx';
import { AppContext, CrumbContext, type Crumb } from './context.ts';
import { AccountPage } from './pages/Account.tsx';
import { AgentsPage } from './pages/Agents.tsx';
import { DataPage } from './pages/Data.tsx';
import { DiscoveryPage } from './pages/Discovery.tsx';
import { LogsPage } from './pages/Logs.tsx';
import { OverviewPage } from './pages/Overview.tsx';
import { PendingPage } from './pages/Pending.tsx';
import { PreferencesPage } from './pages/Preferences.tsx';
import { PromptPage } from './pages/Prompt.tsx';
import { PromptsPage } from './pages/Prompts.tsx';
import { PullPage } from './pages/Pull.tsx';
import { PullsPage } from './pages/Pulls.tsx';
import { QueuePage } from './pages/Queue.tsx';
import { ReposPage } from './pages/Repos.tsx';
import { RoundPage } from './pages/Round.tsx';
import { RulesPage } from './pages/Rules.tsx';
import { RunsPage } from './pages/Runs.tsx';
import { href, useRoute } from './router.ts';
import { Logo } from './Mascot.tsx';
import { ServiceBadge } from './Status.tsx';

type NavItem = { id: string; label: string; icon: ComponentType<{ className?: string }>; badge?: (s: AppState) => number };

const groups: { label: string; items: NavItem[] }[] = [
  {
    label: 'Revisão',
    items: [
      { id: 'overview', label: 'Painel', icon: LayoutDashboard },
      { id: 'pulls', label: 'Pull requests', icon: GitPullRequest },
      { id: 'queue', label: 'Fila', icon: ListOrdered, badge: (s) => s.overview.queued },
      { id: 'runs', label: 'Execuções', icon: History },
      { id: 'pending', label: 'Pendentes de você', icon: Clock, badge: (s) => s.overview.pending },
    ],
  },
  {
    label: 'Configuração',
    items: [
      { id: 'discovery', label: 'Descoberta de PRs', icon: Radar },
      { id: 'repos', label: 'Repositórios', icon: FolderGit2 },
      { id: 'agents', label: 'Agentes', icon: Bot },
      { id: 'account', label: 'Conta GitHub', icon: KeyRound },
      { id: 'rules', label: 'Regras de revisão', icon: SlidersHorizontal },
      { id: 'prompts', label: 'Prompts', icon: MessageSquareText },
    ],
  },
  {
    label: 'Sistema',
    items: [
      { id: 'data', label: 'Dados locais', icon: Database },
      { id: 'logs', label: 'Registro de atividade', icon: ScrollText },
      { id: 'preferences', label: 'Preferências', icon: SunMoon },
    ],
  },
];

const labels = Object.fromEntries(groups.flatMap((g) => g.items.map((i) => [i.id, { label: i.label, group: g.label }])));

function Page({ path }: { path: string[] }) {
  const [page = 'overview', id = ''] = path;
  switch (page) {
    case 'pulls':
      return <PullsPage />;
    case 'pull':
      return <PullPage prKey={id} />;
    case 'round':
      return <RoundPage id={Number(id)} />;
    case 'pending':
      return <PendingPage />;
    case 'queue':
      return <QueuePage />;
    case 'runs':
      return <RunsPage />;
    case 'discovery':
      return <DiscoveryPage />;
    case 'repos':
      return <ReposPage />;
    case 'agents':
      return <AgentsPage />;
    case 'account':
      return <AccountPage />;
    case 'rules':
      return <RulesPage />;
    case 'prompts':
      return <PromptsPage />;
    case 'prompt':
      return <PromptPage id={Number(id)} />;
    case 'data':
      return <DataPage />;
    case 'logs':
      return <LogsPage />;
    case 'preferences':
      return <PreferencesPage />;
    default:
      return <OverviewPage />;
  }
}

function applyTheme(theme: AppState['settings']['theme']) {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function App() {
  const [state, setState] = useState<UiState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar') === 'collapsed');
  const [extra, setExtra] = useState<Crumb[]>([]);
  const route = useRoute();
  const page = route.path[0] ?? 'overview';
  const uiErrors = useUiErrors();

  const refresh = useCallback(() => {
    api
      .state()
      .then((next) => {
        setState(next);
        setError(null);
        applyTheme(next.settings.theme);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    refresh();
    let pending: ReturnType<typeof setTimeout> | undefined;
    const off = api.onChange(() => {
      clearTimeout(pending);
      pending = setTimeout(refresh, 150);
    });
    const offNav = api.onNavigate((hash) => {
      window.location.hash = hash;
    });
    const timer = setInterval(refresh, 30_000);
    return () => {
      off();
      offNav();
      clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    document.querySelector('main')?.scrollTo(0, 0);
  }, [route.path.join('/')]);

  const toggleSidebar = () => {
    localStorage.setItem('sidebar', collapsed ? 'open' : 'collapsed');
    setCollapsed(!collapsed);
  };

  const base = labels[page];
  const crumbs: Crumb[] = base ? [{ label: base.group }, { label: base.label, href: extra.length ? href([page]) : undefined }] : [];
  const allCrumbs = extra.length ? extra : crumbs;

  if (!state) return <div className="p-8 text-muted">{error ? 'Não foi possível carregar: ' + error : 'Carregando…'}</div>;

  return (
    <AppContext.Provider value={state}>
      <CrumbContext.Provider value={setExtra}>
        <div className="flex h-screen overflow-hidden">
          <aside className={clsx('flex shrink-0 flex-col border-r border-line bg-card transition-[width]', collapsed ? 'w-14' : 'w-60')}>
            <div className="flex h-14 items-center gap-2 border-b border-line px-3">
              <Logo className="size-8 shrink-0" />
              {!collapsed && <span className="font-semibold">Lupa PR</span>}
            </div>
            <nav className="flex-1 overflow-y-auto px-2 py-3">
              {groups.map((group) => (
                <div key={group.label} className="mb-4">
                  {!collapsed && <p className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-muted uppercase">{group.label}</p>}
                  {group.items.map((item) => {
                    const active = page === item.id || (item.id === 'pulls' && (page === 'pull' || page === 'round'));
                    const count = item.badge?.(state) ?? 0;
                    const Icon = item.icon;
                    return (
                      <a
                        key={item.id}
                        href={href([item.id])}
                        title={collapsed ? item.label : undefined}
                        aria-current={active ? 'page' : undefined}
                        className={clsx('flex h-9 items-center gap-2.5 rounded-lg px-2 text-sm', active ? 'bg-soft font-medium text-fg' : 'text-muted hover:bg-soft hover:text-fg')}
                      >
                        <Icon className="size-4 shrink-0" />
                        {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                        {!collapsed && count > 0 && <span className="rounded-full bg-brand px-1.5 text-[11px] font-semibold text-brand-fg">{count}</span>}
                      </a>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="border-t border-line p-2">
              <button type="button" onClick={toggleSidebar} className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm text-muted hover:bg-soft" aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'}>
                <PanelLeft className="size-4" />
                {!collapsed && 'Recolher menu'}
              </button>
            </div>
          </aside>
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-card px-6">
              <nav aria-label="Navegação estrutural" className="flex min-w-0 flex-1 items-center gap-1 text-sm">
                {allCrumbs.map((c, i) => (
                  <span key={i} className="flex min-w-0 items-center gap-1">
                    {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted" />}
                    {c.href ? (
                      <a href={c.href} className="truncate text-muted hover:text-fg">
                        {c.label}
                      </a>
                    ) : (
                      <span className={clsx('truncate', i === allCrumbs.length - 1 ? 'font-medium' : 'text-muted')}>{c.label}</span>
                    )}
                  </span>
                ))}
              </nav>
              {state.update?.state === 'ready' && (
                <Button size="sm" variant="secondary" title={state.update.message} onClick={() => api.installUpdate()}>
                  <CircleArrowUp className="size-4 text-brand" />
                  Atualizar para {state.update.latest}
                </Button>
              )}
              <ServiceBadge state={state} />
              <Button size="sm" variant={state.settings.paused ? 'primary' : 'secondary'} onClick={() => api.saveSettings({ paused: !state.settings.paused })}>
                {state.settings.paused ? <Play className="size-4" /> : <Pause className="size-4" />}
                {state.settings.paused ? 'Retomar' : 'Pausar'}
              </Button>
            </header>
            <main className="flex-1 overflow-y-auto">
              <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-5 px-6 py-6">
                <PageBoundary key={route.path.join('/')}>
                  <Page path={route.path} />
                </PageBoundary>
              </div>
            </main>
          </div>
        </div>
        <ErrorToasts errors={uiErrors.errors} onDismiss={uiErrors.dismiss} />
      </CrumbContext.Provider>
    </AppContext.Provider>
  );
}
