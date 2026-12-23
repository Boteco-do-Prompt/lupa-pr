import clsx from 'clsx';
import {
  Bot,
  ChartColumn,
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
  ScrollText,
  Settings,
  Workflow,
} from 'lucide-react';
import { useCallback, useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import type { AppState, UiState } from '../service/types.ts';
import { api } from './api.ts';
import { Button } from './components.tsx';
import { ErrorToasts, PageBoundary, useUiErrors } from './errors.tsx';
import { AppContext, CrumbContext, type Crumb } from './context.ts';
import { useUnsaved } from './drafts.ts';
import { AccountPage } from './pages/Account.tsx';
import { AgentsPage } from './pages/Agents.tsx';
import { AutomationPage } from './pages/Automation.tsx';
import { DataPage } from './pages/Data.tsx';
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
import { ResultsPage } from './pages/Results.tsx';
import { RoundPage } from './pages/Round.tsx';
import { RunsPage } from './pages/Runs.tsx';
import { go, href, useRoute } from './router.ts';
import { Logo } from './Mascot.tsx';
import { QuitButton } from './QuitButton.tsx';
import { ServiceBadge } from './Status.tsx';

type NavItem = { id: string; label: string; icon: ComponentType<{ className?: string }>; badge?: (s: AppState) => number; inside?: string[]; draft?: string };

const NARROW = '(max-width: 900px)';
const FORM_PAGES = ['agents', 'account', 'data', 'preferences'];

const groups: { label: string; items: NavItem[] }[] = [
  {
    label: 'Revisão',
    items: [
      { id: 'overview', label: 'Painel', icon: LayoutDashboard },
      { id: 'pulls', label: 'Pull requests', icon: GitPullRequest, inside: ['pull', 'round'] },
      { id: 'pending', label: 'Pendentes de você', icon: Clock, badge: (s) => s.overview.pending, draft: 'round-' },
      { id: 'queue', label: 'Fila', icon: ListOrdered, badge: (s) => s.overview.queued },
      { id: 'runs', label: 'Execuções', icon: History },
      { id: 'results', label: 'Resultados', icon: ChartColumn },
    ],
  },
  {
    label: 'Configuração',
    items: [
      { id: 'automation', label: 'Automação', icon: Workflow, draft: 'automation' },
      { id: 'repos', label: 'Repositórios', icon: FolderGit2 },
      { id: 'agents', label: 'Agentes', icon: Bot },
      { id: 'prompts', label: 'Prompts', icon: MessageSquareText, inside: ['prompt'], draft: 'prompt-' },
      { id: 'account', label: 'Conta GitHub', icon: KeyRound },
    ],
  },
  {
    label: 'Sistema',
    items: [
      { id: 'data', label: 'Dados locais', icon: Database },
      { id: 'logs', label: 'Registro de atividade', icon: ScrollText },
      { id: 'preferences', label: 'Preferências', icon: Settings },
    ],
  },
];

function useNarrow() {
  return useSyncExternalStore(
    (listener) => {
      const query = window.matchMedia(NARROW);
      query.addEventListener('change', listener);
      return () => query.removeEventListener('change', listener);
    },
    () => window.matchMedia(NARROW).matches,
  );
}

function NavLink({ item, active, collapsed, count, unsaved }: { item: NavItem; active: boolean; collapsed: boolean; count: number; unsaved: boolean }) {
  const Icon = item.icon;
  const notes = [count > 0 && String(count), unsaved && 'alterações não salvas'].filter(Boolean).join(', ');
  return (
    <a
      href={href([item.id])}
      title={collapsed ? item.label + (notes && ` (${notes})`) : undefined}
      aria-label={notes ? `${item.label}: ${notes}` : item.label}
      aria-current={active ? 'page' : undefined}
      className={clsx('relative flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm short:h-8', active ? 'bg-soft font-medium text-fg' : 'text-muted hover:bg-soft/60 hover:text-fg')}
    >
      <Icon className="size-4 shrink-0" />
      {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
      {unsaved && <span aria-hidden title="Alterações não salvas" className={clsx('size-2 shrink-0 rounded-full bg-warn', collapsed && 'absolute right-1 bottom-1')} />}
      {count > 0 && (
        <span aria-hidden className={clsx('rounded-full bg-brand font-semibold text-brand-fg', collapsed ? 'absolute top-0.5 right-0 px-1 text-[10px]/3.5' : 'px-1.5 text-[11px]')}>
          {collapsed && count > 9 ? '9+' : count}
        </span>
      )}
    </a>
  );
}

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
    case 'results':
      return <ResultsPage />;
    case 'automation':
      return <AutomationPage />;
    case 'repos':
      return <ReposPage />;
    case 'agents':
      return <AgentsPage />;
    case 'account':
      return <AccountPage />;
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
  const [preferred, setPreferred] = useState(() => localStorage.getItem('sidebar') === 'collapsed');
  const [peeking, setPeeking] = useState(false);
  const [crumbs, setCrumbs] = useState<Crumb[]>([]);
  const narrow = useNarrow();
  const unsaved = useUnsaved();
  const collapsed = narrow ? !peeking : preferred;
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
    setPeeking(false);
  }, [route.path.join('/')]);

  const toggleSidebar = () => {
    if (narrow) return setPeeking(!peeking);
    localStorage.setItem('sidebar', collapsed ? 'open' : 'collapsed');
    setPreferred(!collapsed);
  };

  if (!state) return <div className="p-8 text-muted">{error ? 'Não foi possível carregar: ' + error : 'Carregando…'}</div>;

  return (
    <AppContext.Provider value={state}>
      <CrumbContext.Provider value={setCrumbs}>
        <div className="flex h-screen overflow-hidden">
          <aside className={clsx('flex shrink-0 flex-col border-r border-line bg-card transition-[width]', collapsed ? 'w-14' : 'w-60')}>
            <div className="flex h-14 items-center gap-2 border-b border-line px-3">
              <Logo className="size-8 shrink-0" />
              {!collapsed && <span className="font-semibold">Lupa PR</span>}
            </div>
            <nav aria-label="Principal" className={clsx('flex-1 overflow-y-auto px-2 py-3 short:py-2', collapsed && '[scrollbar-width:none]')}>
              {groups.map((group, index) => (
                <div key={group.label} role="group" aria-label={group.label} className={clsx('mb-4 short:mb-1.5', collapsed && index > 0 && 'border-t border-line pt-4 short:pt-1.5')}>
                  {!collapsed && <p className="px-2.5 pb-1 text-xs font-medium text-muted">{group.label}</p>}
                  {group.items.map((item) => (
                    <NavLink key={item.id} item={item} collapsed={collapsed} active={page === item.id || !!item.inside?.includes(page)} count={item.badge?.(state) ?? 0} unsaved={!!item.draft && unsaved(item.draft)} />
                  ))}
                </div>
              ))}
            </nav>
            <div className="border-t border-line p-2">
              <button type="button" onClick={toggleSidebar} className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted hover:bg-soft hover:text-fg short:h-8" aria-expanded={!collapsed} aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'} title={collapsed ? 'Expandir menu' : undefined}>
                <PanelLeft className="size-4" />
                {!collapsed && 'Recolher menu'}
              </button>
              <QuitButton collapsed={collapsed} />
            </div>
          </aside>
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-card px-6">
              <nav aria-label="Navegação estrutural" className="flex min-w-0 flex-1 items-center gap-1 text-sm">
                {crumbs.map((c, i) => (
                  <span key={i} className="flex min-w-0 items-center gap-1">
                    {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted" />}
                    {c.href ? (
                      <a href={c.href} className="truncate text-muted hover:text-fg">
                        {c.label}
                      </a>
                    ) : (
                      <span className={clsx('truncate', i === crumbs.length - 1 ? 'font-medium' : 'text-muted')}>{c.label}</span>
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
              {state.update?.state === 'available' && (
                <Button size="sm" onClick={() => go(['preferences'])}>
                  <CircleArrowUp className="size-4 text-brand" />
                  Versão {state.update.latest} disponível
                </Button>
              )}
              <ServiceBadge state={state} />
              <Button size="sm" variant={state.settings.paused ? 'primary' : 'secondary'} onClick={() => api.saveSettings({ paused: !state.settings.paused })}>
                {state.settings.paused ? <Play className="size-4" /> : <Pause className="size-4" />}
                {state.settings.paused ? 'Retomar' : 'Pausar'}
              </Button>
            </header>
            <main className="flex-1 overflow-y-auto">
              <div className="mx-auto w-full max-w-[1600px] px-6 py-6">
                <div className={clsx('flex flex-col gap-5', FORM_PAGES.includes(page) && 'max-w-6xl')}>
                  <PageBoundary page={route.path.join('/')}>
                    <Page key={route.path.join('/')} path={route.path} />
                  </PageBoundary>
                </div>
              </div>
            </main>
          </div>
        </div>
        <ErrorToasts errors={uiErrors.errors} onDismiss={uiErrors.dismiss} />
      </CrumbContext.Provider>
    </AppContext.Provider>
  );
}
