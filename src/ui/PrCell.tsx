import type { Priority } from '../service/types.ts';
import { PriorityMark } from './Status.tsx';

const MAX_LABELS = 2;

export function PrCell({
  title,
  repo,
  number,
  author,
  to,
  labels = [],
  priority = 0,
}: {
  title: string;
  repo: string;
  number: number;
  author?: string;
  to: string;
  labels?: string[];
  priority?: Priority;
}) {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-2">
        <a href={to} title={title} className="min-w-0 truncate rounded font-medium hover:text-brand">
          {title}
        </a>
        <PriorityMark priority={priority} />
      </div>
      <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
        <span className="max-w-full shrink-0 truncate">
          {repo}#{number}
          {author && ` · ${author}`}
        </span>
        {labels.length > 0 && (
          <span className="hidden h-4 min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-2 overflow-hidden @2xl:flex" title={labels.join(', ')}>
            {labels.slice(0, MAX_LABELS).map((l) => (
              <span key={l} className="max-w-28 truncate rounded bg-soft px-1.5">
                {l}
              </span>
            ))}
            {labels.length > MAX_LABELS && <span>+{labels.length - MAX_LABELS}</span>}
          </span>
        )}
      </p>
    </div>
  );
}
