import { TriangleAlert, X } from 'lucide-react';
import { Component, useEffect, useState, type ReactNode } from 'react';
import { api } from './api.ts';
import { Button, Notice } from './components.tsx';

const REPEAT_WINDOW_MS = 5_000;
const MAX_VISIBLE = 3;

type UiError = { id: number; message: string };

export function errorMessage(reason: unknown) {
  const text = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : '';
  return text.trim() || 'Erro inesperado na interface.';
}

function report(message: string) {
  api.reportUiError(message).catch(() => undefined);
}

export function useUiErrors() {
  const [errors, setErrors] = useState<UiError[]>([]);
  useEffect(() => {
    let seq = 0;
    const recent = new Map<string, number>();
    const show = (reason: unknown) => {
      const message = errorMessage(reason);
      const now = Date.now();
      if (now - (recent.get(message) ?? 0) < REPEAT_WINDOW_MS) return;
      recent.set(message, now);
      setErrors((list) => [...list.slice(1 - MAX_VISIBLE), { id: ++seq, message }]);
      report(message);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      event.preventDefault();
      show(event.reason);
    };
    const onError = (event: ErrorEvent) => {
      event.preventDefault();
      show(event.error ?? event.message);
    };
    window.addEventListener('unhandledrejection', onRejection);
    window.addEventListener('error', onError);
    return () => {
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('error', onError);
    };
  }, []);
  const dismiss = (id: number) => setErrors((list) => list.filter((e) => e.id !== id));
  return { errors, dismiss };
}

export function ErrorToasts({ errors, onDismiss }: { errors: UiError[]; onDismiss: (id: number) => void }) {
  if (!errors.length) return null;
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {errors.map((e) => (
        <div key={e.id} role="alert" className="pointer-events-auto flex items-start gap-3 rounded-xl border border-bad/40 bg-card px-4 py-3 shadow-lg">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-bad" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium">Não foi possível concluir a ação</p>
            <p className="break-words text-muted">{e.message}</p>
          </div>
          <button type="button" aria-label="Fechar aviso" className="cursor-pointer text-muted hover:text-fg" onClick={() => onDismiss(e.id)}>
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export class PageBoundary extends Component<{ page: string; children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error) {
    report(`Erro ao mostrar a tela: ${errorMessage(error)}`);
  }

  override componentDidUpdate(previous: { page: string }) {
    if (this.state.error && previous.page !== this.props.page) this.setState({ error: null });
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <Notice
        tone="bad"
        icon={<TriangleAlert className="size-4 text-bad" />}
        title="Esta tela encontrou um erro"
        action={
          <Button size="sm" onClick={() => this.setState({ error: null })}>
            Tentar de novo
          </Button>
        }
      >
        {errorMessage(this.state.error)} O erro foi anotado no Registro de atividade; as outras telas continuam funcionando.
      </Notice>
    );
  }
}
