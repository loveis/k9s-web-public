// Job 실패: Job 이 backoffLimit 까지 실패함 (최근 24시간 안에 실패한 것만)
import type { Finding, StateCtx } from '../types.ts';
import { DAY } from './util.ts';

export const id = 'job';
export const needs = ['jobs'];

export function evaluate(ctx: StateCtx, _p: unknown, now: number): Finding[] {
  const out: Finding[] = [];
  for (const r of ctx.rows('jobs') ?? []) {
    if (r.deleting || r.cond?.type !== 'Failed') continue;
    if (r.cond.at != null && now - r.cond.at > DAY) continue;
    out.push({ rule: id, cl: ctx.cluster.id, tgt: `job/${r.name}`, ns: r.ns, body: `job/${r.name} 실패 (backoffLimit ${r.backoffLimit} 도달${r.cond.reason ? ` · ${r.cond.reason}` : ''})` });
  }
  return out;
}
