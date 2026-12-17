// 파드 Pending 지속: Pending 상태가 {min}분 넘게 이어짐
import type { Finding, Params, StateCtx } from '../types.ts';
import { MIN, minutes } from './util.ts';

export const id = 'pend';
export const needs = ['pods'];

export function evaluate(ctx: StateCtx, p: Params, now: number): Finding[] {
  const out: Finding[] = [];
  for (const r of ctx.rows('pods') ?? []) {
    if (r.deleting || r.phase !== 'Pending' || r.pendingSince == null) continue;
    const age = now - r.pendingSince;
    if (age < (p.min ?? 5) * MIN) continue;
    const why = r.sched?.message ? ` — ${r.sched.message}` : '';
    out.push({ rule: id, cl: ctx.cluster.id, tgt: `pod/${r.name}`, ns: r.ns, body: `pod/${r.name} ${minutes(age)}분째 Pending${why}` });
  }
  return out;
}
