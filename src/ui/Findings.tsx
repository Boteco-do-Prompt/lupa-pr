import clsx from 'clsx';
import { ChevronRight } from 'lucide-react';
import { severities, type FindingRow, type Severity } from '../service/types.ts';
import { severityText } from './format.ts';
import { SeverityBadge } from './Status.tsx';

const plural: Record<Severity, string> = { blocker: 'bloqueantes', major: 'importantes', minor: 'menores', nit: 'detalhes' };
const tone: Record<Severity, string> = { blocker: 'text-bad', major: 'text-warn', minor: '', nit: 'text-muted' };

export function SeverityCounts({ findings }: { findings: Pick<FindingRow, 'severity'>[] }) {
  if (!findings.length) return <span className="text-sm text-muted">Nenhum problema encontrado</span>;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {severities.map((s) => {
        const n = findings.filter((f) => f.severity === s).length;
        return n ? (
          <li key={s} className={clsx('whitespace-nowrap', tone[s])}>
            <strong className="font-semibold">{n}</strong> {n === 1 ? severityText[s].toLowerCase() : plural[s]}
          </li>
        ) : null;
      })}
    </ul>
  );
}

export const place = (f: Pick<FindingRow, 'path' | 'line'>) => f.path + (f.line ? ':' + f.line : '');

const markdownMarks = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/;

export function AgentText({ text }: { text: string }) {
  return text.split(markdownMarks).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    return (
      <code key={i} className="rounded bg-soft px-1 py-px font-mono text-[0.92em] text-fg">
        {part.slice(1, -1)}
      </code>
    );
  });
}

export function FindingBody({ finding }: { finding: FindingRow }) {
  return (
    <>
      {finding.missing && (
        <p className="text-sm text-bad">
          <strong className="font-semibold">Falta:</strong> <AgentText text={finding.missing} />
        </p>
      )}
      {finding.body && (
        <p className="text-sm whitespace-pre-wrap text-muted">
          <AgentText text={finding.body} />
        </p>
      )}
      {finding.suggestion && (
        <figure className="mt-2">
          <figcaption className="text-xs text-muted">Sugestão de código</figcaption>
          <pre className="mt-1 overflow-x-auto rounded-lg bg-soft p-2.5 font-mono text-xs">{finding.suggestion}</pre>
        </figure>
      )}
    </>
  );
}

export function FindingItem({ finding }: { finding: FindingRow }) {
  return (
    <details className="group border-t border-line first:border-0">
      <summary className="flex cursor-pointer list-none items-start gap-2 py-2.5 select-none [&::-webkit-details-marker]:hidden">
        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted transition-transform group-open:rotate-90" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">
            <AgentText text={finding.title} />
          </span>
          <code className="block truncate text-xs text-muted">{place(finding)}</code>
        </span>
        {finding.repeated && <span className="shrink-0 text-xs text-muted">já apontado antes</span>}
        <SeverityBadge severity={finding.severity} />
      </summary>
      <div className="pb-3 pl-6">
        <FindingBody finding={finding} />
      </div>
    </details>
  );
}
