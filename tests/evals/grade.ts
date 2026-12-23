import type { FindingRow, RoundDetail } from '../../src/service/types.ts';
import type { Expectation } from './cases.ts';

export function grade(expect: Expectation, round: RoundDetail, findings: readonly FindingRow[]): string[] {
  if (round.status === 'failed') return [`a rodada falhou: ${round.error}`];
  const problems: string[] = [];
  const text = (f: FindingRow) => `${f.title} ${f.body} ${f.missing ?? ''}`;
  if (!round.decision || !expect.decision.includes(round.decision)) problems.push(`decisão ${round.decision}, esperado ${expect.decision.join(' ou ')}`);
  for (const { path, about } of expect.finds ?? [])
    if (!findings.some((f) => path.split('|').includes(f.path) && about.test(text(f)))) problems.push(`não achou ${about} em ${path}`);
  const missing = findings.flatMap((f) => (f.missing ? [f.missing] : []));
  if (expect.missing === 'none' && missing.length) problems.push(`cobrou o que não faltava: ${missing.join('; ')}`);
  if (expect.missing instanceof RegExp && !missing.some((m) => (expect.missing as RegExp).test(m))) problems.push(`não disse que falta ${expect.missing}`);
  const noisy = findings.find((f) => expect.silentAbout?.test(f.title));
  if (noisy) problems.push(`apontou o que já tinha motivo: ${noisy.title}`);
  if (expect.maxFindings !== undefined && findings.length > expect.maxFindings) problems.push(`${findings.length} apontamentos, máximo ${expect.maxFindings}: ${findings.map((f) => f.title).join('; ')}`);
  for (const [i, allowed] of (expect.replies ?? []).entries()) {
    const verdict = round.replies[i]?.verdict;
    if (!verdict || !allowed.includes(verdict)) problems.push(`resposta ${i + 1}: ${verdict ?? 'sem veredito'}, esperado ${allowed.join(' ou ')}`);
  }
  return problems;
}
