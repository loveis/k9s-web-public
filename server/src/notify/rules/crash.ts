// 파드 재시작 반복: CrashLoopBackOff 이거나 {min}분 안에 {n}번 넘게 재시작
import type { Finding, Params, StateCtx } from '../types.ts';
import { MIN } from './util.ts';

export const id = 'crash';
export const needs = ['pods'];

interface Sample { t: number; r: number }
const KEEP = 'crash:';

export function evaluate(ctx: StateCtx, p: Params, now: number): Finding[] {
  const pods = ctx.rows('pods');
  if (!pods) return [];
  const win = (p.min ?? 10) * MIN, n = p.n ?? 3;
  const out: Finding[] = [], seen = new Set<string>();
  for (const r of pods) {
    if (r.deleting) continue;
    const key = KEEP + r.uid;
    seen.add(key);
    let hist = ((ctx.mem.get(key) as Sample[] | undefined) ?? []).filter((s) => now - s.t <= win);
    const last = hist[hist.length - 1];
    if (!last || last.r !== r.restarts || now - last.t >= MIN) hist.push({ t: now, r: r.restarts });
    ctx.mem.set(key, hist);
    const delta = r.restarts - hist[0]!.r;
    if (r.status === 'CrashLoopBackOff') {
      out.push({ rule: id, cl: ctx.cluster.id, tgt: `pod/${r.name}`, ns: r.ns, body: `pod/${r.name} CrashLoopBackOff · 누적 재시작 ${r.restarts}번` });
    } else if (delta > n) {
      out.push({ rule: id, cl: ctx.cluster.id, tgt: `pod/${r.name}`, ns: r.ns, body: `pod/${r.name} ${p.min ?? 10}분 안에 ${delta}번 재시작` });
    }
  }
  for (const k of [...ctx.mem.keys()]) if (k.startsWith(KEEP) && !seen.has(k)) ctx.mem.delete(k);
  return out;
}
