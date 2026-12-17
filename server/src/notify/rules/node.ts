// 노드 NotReady · 압박: NotReady 이거나 MemoryPressure · DiskPressure
import type { Finding, StateCtx } from '../types.ts';
import { minutes } from './util.ts';

export const id = 'node';
export const needs = ['nodes'];

export function evaluate(ctx: StateCtx, _p: unknown, now: number): Finding[] {
  const out: Finding[] = [];
  for (const r of ctx.rows('nodes') ?? []) {
    if (r.deleting) continue;
    const why: string[] = [];
    if (r.ready?.status !== 'True') why.push(`NotReady${r.ready?.since ? ` (${minutes(now - r.ready.since)}분)` : ''}`);
    if (r.pressure?.mem) why.push('MemoryPressure');
    if (r.pressure?.disk) why.push('DiskPressure');
    if (!why.length) continue;
    out.push({ rule: id, cl: ctx.cluster.id, tgt: `node/${r.name}`, ns: '', body: `node/${r.name} ${why.join(' · ')}` });
  }
  return out;
}
