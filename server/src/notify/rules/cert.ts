// TLS 인증서 만료: 만료 {d}일 전부터 하루 한 번 (secret.tlsNotAfter)
import type { Finding, Params, StateCtx } from '../types.ts';
import { DAY } from './util.ts';

export const id = 'cert';
export const needs = ['secrets'];

export function evaluate(ctx: StateCtx, p: Params, now: number): Finding[] {
  const out: Finding[] = [];
  for (const r of ctx.rows('secrets') ?? []) {
    if (r.deleting || r.tlsNotAfter == null) continue;
    const left = (r.tlsNotAfter as number) - now;
    if (left > (p.d ?? 30) * DAY) continue;
    const when = left < 0 ? `${Math.ceil(-left / DAY)}일 전에 만료됨` : `${Math.max(1, Math.floor(left / DAY))}일 뒤 만료`;
    out.push({ rule: id, cl: ctx.cluster.id, tgt: `secret/${r.name}`, ns: r.ns, body: `secret/${r.name} ${when}`, reAlertMs: DAY });
  }
  return out;
}
