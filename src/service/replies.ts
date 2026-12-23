import { createHash } from 'node:crypto';
import { isRelevantComment, type RemoteComment, type RemoteConversation, type RemoteThread } from './context.ts';
import { fingerprint, isAutomaticComment, severityLabel } from './review.ts';
import { count } from './text.ts';
import { severities, type AgentReply, type PreparedFinding, type ReplyVerdict, type Severity, type ThreadReply } from './types.ts';

export type PostedFinding = { path: string; title: string; severity: string; dismissed: string | null };

export type AnsweredThread = {
  threadId: string;
  commentId: number;
  path: string;
  line: number | null;
  resolved: boolean;
  title: string;
  severity: Severity;
  fingerprint: string;
  opening: string;
  exchange: { author: string; body: string }[];
  rebuttals: number;
  answerId: number;
  answeredAt: string;
};

const MAX_ANSWERED_THREADS = 15;
const MAX_EXCHANGE = 6;
const MAX_REBUTTALS = 2;

export const answerHash = (text: string) => createHash('sha256').update(text).digest('hex');

export const replyLabel: Record<Exclude<ReplyVerdict, 'waiting'>, string> = {
  accepted: '✅ Motivo aceito: apontamento desconsiderado',
  fixed: '✅ Corrigido',
  insisted: '💬 O apontamento continua valendo',
};

const opensWith = (body: string, label: string) => body.startsWith(`**${label}**`);

export function isAutomaticReply(body: string) {
  return Object.values(replyLabel).some((label) => opensWith(body, label));
}

export function replyBody(reply: Pick<ThreadReply, 'verdict' | 'message'>) {
  if (reply.verdict === 'waiting') return '';
  return `**${replyLabel[reply.verdict]}**${reply.message.trim() ? `\n\n${reply.message.trim()}` : ''}`;
}

export function closesThread(reply: Pick<ThreadReply, 'verdict'>) {
  return reply.verdict === 'accepted' || reply.verdict === 'fixed';
}

function publishedFinding(thread: RemoteThread, body: string, posted: ReadonlyMap<string, PostedFinding>) {
  const [head = '', ...rest] = body.split('\n');
  const heading = head.replace(/^\*\*|\*\*$/g, '');
  const known = [...posted].find(([, p]) => p.path === thread.path && heading.endsWith(` · ${p.title}`));
  const parts = heading.split(' · ').slice(1);
  const title = known?.[1].title ?? (parts.length > 1 ? parts.slice(1) : parts).join(' · ');
  return {
    title,
    fingerprint: known?.[0] ?? fingerprint(thread.path, title),
    severity: severities.find((s) => heading.startsWith(severityLabel[s])) ?? ('minor' as const),
    opening: rest.join('\n').trim(),
  };
}

export function threadExchange(thread: RemoteThread, pullAuthor: string, viewer: string) {
  const automatic = (c: RemoteComment) => c.author.toLowerCase() === viewer.toLowerCase() && isAutomaticReply(c.body);
  const exchange = thread.comments.slice(1).filter((c) => automatic(c) || isRelevantComment(c, pullAuthor));
  return { exchange, automatic };
}

export function answeredThreads(conversation: RemoteConversation, pullAuthor: string, viewer: string, posted: ReadonlyMap<string, PostedFinding>): AnsweredThread[] {
  const mine = (author: string) => author.toLowerCase() === viewer.toLowerCase();
  return conversation.threads
    .flatMap((thread) => {
      const [first] = thread.comments;
      if (!first || !mine(first.author) || !isAutomaticComment(first.body)) return [];
      const { exchange, automatic } = threadExchange(thread, pullAuthor, viewer);
      const last = exchange.at(-1);
      if (!last || automatic(last)) return [];
      const published = publishedFinding(thread, first.body, posted);
      if (thread.resolved && typeof posted.get(published.fingerprint)?.dismissed === 'string') return [];
      return [
        {
          threadId: thread.id,
          commentId: thread.commentId,
          path: thread.path,
          line: thread.line,
          resolved: thread.resolved,
          ...published,
          exchange: exchange.slice(-MAX_EXCHANGE).map(({ author, body }) => ({ author, body })),
          rebuttals: exchange.filter((c) => automatic(c) && opensWith(c.body, replyLabel.insisted)).length,
          answerId: last.id,
          answeredAt: last.at,
        },
      ];
    })
    .slice(-MAX_ANSWERED_THREADS);
}

export function newAnswers(answers: readonly AnsweredThread[], evaluated: ReadonlySet<number>) {
  return answers.filter((a) => !a.resolved && a.rebuttals < MAX_REBUTTALS && !evaluated.has(a.answerId));
}

export function repliesSummary(replies: readonly ThreadReply[]) {
  const parts = ([
    ['accepted', 'motivo aceito', 'motivos aceitos'],
    ['fixed', 'corrigido', 'corrigidos'],
    ['insisted', 'contestado', 'contestados'],
    ['waiting', 'à espera de correção', 'à espera de correção'],
  ] as const).flatMap(([verdict, one, many]) => {
    const n = replies.filter((r) => r.verdict === verdict).length;
    return n ? [count(n, one, many)] : [];
  });
  return `Respostas avaliadas: ${parts.join(', ')}.`;
}

export function settleReplies(answers: readonly AnsweredThread[], replies: readonly AgentReply[]): ThreadReply[] {
  return answers.map((answer, index) => {
    const reply = replies.find((r) => r.index === index);
    const verdict = reply?.verdict ?? 'waiting';
    const last = answer.exchange.at(-1)!;
    const stalled = verdict === 'insisted' && answer.rebuttals >= MAX_REBUTTALS;
    const silent = stalled || (verdict === 'insisted' && !reply!.message);
    return {
      threadId: answer.threadId,
      commentId: answer.commentId,
      path: answer.path,
      line: answer.line,
      resolved: answer.resolved,
      title: answer.title,
      severity: answer.severity,
      fingerprint: answer.fingerprint,
      author: last.author,
      answer: last.body.trim().slice(0, 2000),
      answerId: answer.answerId,
      answerHash: answerHash(last.body),
      verdict: silent ? 'waiting' : verdict,
      message: silent || verdict === 'waiting' ? '' : reply!.message,
      stalled,
      outcome: null,
    };
  });
}

export function worthListing(reply: ThreadReply) {
  return reply.verdict !== 'waiting' && !(reply.verdict === 'fixed' && reply.resolved);
}

export function keepReplyEdits(replies: readonly ThreadReply[], drafted: readonly ThreadReply[]) {
  return replies.map((reply): ThreadReply => {
    const known = drafted.find((d) => d.edited && d.threadId === reply.threadId && d.answerId === reply.answerId);
    return known && reply.verdict !== 'fixed' ? { ...reply, verdict: known.verdict, message: known.message, edited: true } : reply;
  });
}

export function pendingFinding(reply: ThreadReply, published: PreparedFinding | null): PreparedFinding {
  const { path, line, severity, title, fingerprint } = reply;
  const base = published ?? { path, line, severity, title, body: '', suggestion: null, confidence: 1, focus: null, missing: null };
  return { ...base, line: line ?? base.line, fingerprint, inline: false, repeated: true };
}
