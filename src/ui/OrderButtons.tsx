import { ChevronDown, ChevronUp } from 'lucide-react';

const style = 'grid h-4 w-6 cursor-pointer place-items-center rounded text-muted hover:bg-line hover:text-fg disabled:cursor-default disabled:opacity-30';

export function OrderButtons({ position, name, last, disabled, onMove }: { position: number; name: string; last?: boolean; disabled?: boolean; onMove: (delta: number) => void }) {
  return (
    <span className="flex items-center gap-1">
      <span className="w-6 font-medium tabular-nums">{position}º</span>
      <span className="flex flex-col">
        <button type="button" aria-label={`Subir ${name}`} disabled={disabled || position === 1} onClick={() => onMove(-1)} className={style}>
          <ChevronUp className="size-3.5" />
        </button>
        <button type="button" aria-label={`Descer ${name}`} disabled={disabled || last} onClick={() => onMove(1)} className={style}>
          <ChevronDown className="size-3.5" />
        </button>
      </span>
    </span>
  );
}
