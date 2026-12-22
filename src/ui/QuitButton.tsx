import { Power } from 'lucide-react';
import { useState } from 'react';
import { api } from './api.ts';
import { ConfirmDialog } from './components.tsx';
import { useAppState } from './context.ts';
import { useUnsaved } from './drafts.ts';

const LABEL = 'Encerrar aplicativo';

export function QuitButton({ collapsed }: { collapsed: boolean }) {
  const { status, settings } = useAppState();
  const unsaved = useUnsaved();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const quit = () => {
    setClosing(true);
    api.quit().catch(() => setClosing(false));
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted hover:bg-soft hover:text-bad short:h-8" aria-label={LABEL} title={collapsed ? LABEL : undefined}>
        <Power className="size-4" />
        {!collapsed && LABEL}
      </button>
      <ConfirmDialog open={open} title="Encerrar o Lupa PR?" confirmLabel={closing ? 'Encerrando…' : 'Encerrar'} confirmDisabled={closing} danger onConfirm={quit} onCancel={() => setOpen(false)}>
        <div className="flex flex-col gap-2">
          <p>O app sai da bandeja e tudo que ele roda em segundo plano é finalizado. Nenhuma PR é revisada até você abrir o app de novo.</p>
          {status.current && <p>A revisão em andamento ({status.current}) será interrompida e volta para a fila na próxima abertura.</p>}
          {unsaved('') && <p>As alterações não salvas serão perdidas.</p>}
          {settings.autostart && <p>“Iniciar com o sistema” está ligado: o app volta quando você entrar na sessão.</p>}
        </div>
      </ConfirmDialog>
    </>
  );
}
