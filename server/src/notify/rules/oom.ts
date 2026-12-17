// 메모리 부족으로 종료: 컨테이너가 최근 30분 안에 OOMKilled 로 종료됨
import type { Finding, StateCtx } from '../types.ts';
import { MIN } from './util.ts';

export const id = 'oom';
export const needs = ['pods'];
export const WINDOW_MS = 30 * MIN;

export function evaluate(ctx: StateCtx, _p: unknown, now: number): Finding[] {
  const out: Finding[] = [];
  for (const r of ctx.rows('pods') ?? []) {
    if (r.deleting) continue;
    for (const c of (r.ctn ?? []) as Record<string, any>[]) {
      const recent = c.lastTerm?.reason === 'OOMKilled' && (c.lastTerm.at == null || now - c.lastTerm.at <= WINDOW_MS);
      if (!recent && !(c.state === 'terminated' && c.reason === 'OOMKilled')) continue;
      const lim = c.lim?.mem ? ` (limit ${c.lim.mem}Mi)` : '';
      out.push({ rule: id, cl: ctx.cluster.id, tgt: `pod/${r.name}`, ns: r.ns, body: `pod/${r.name} 컨테이너 ${c.name} OOMKilled${lim}` });
      break;
    }
  }
  return out;
}
