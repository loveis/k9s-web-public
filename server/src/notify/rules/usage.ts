// cpu·mem 규칙 공통: limit 대비 사용량이 {pct}% 를 넘는 상태가 {min}분 이어지는지 본다 (ctx.mem 에 시작 시각을 기억)
import type { Finding, Params, StateCtx } from '../types.ts';
import { MIN, minutes, podLimit } from './util.ts';

export function evaluateUsage(ctx: StateCtx, p: Params, now: number, o: { rule: string; key: 'cpu' | 'mem'; label: string; unit: string }): Finding[] {
  const pods = ctx.rows('pods');
  if (!pods || ctx.metricsAvailable === false) return [];
  const out: Finding[] = [], seen = new Set<string>();
  const prefix = `${o.rule}:`;
  for (const r of pods) {
    const lim = podLimit(r, o.key), used = r[o.key] as number | null;
    if (r.deleting || lim == null || used == null) continue;
    const pct = Math.round((used / lim) * 100);
    const k = prefix + r.uid;
    if (pct <= (p.pct ?? 90)) { ctx.mem.delete(k); continue; }
    seen.add(k);
    const since = (ctx.mem.get(k) as number | undefined) ?? now;
    ctx.mem.set(k, since);
    if (now - since < (p.min ?? 10) * MIN) continue;
    out.push({ rule: o.rule, cl: ctx.cluster.id, tgt: `pod/${r.name}`, ns: r.ns, body: `pod/${r.name} ${o.label} limit 의 ${pct}% (${used}${o.unit}/${lim}${o.unit}) · ${minutes(now - since)}분째` });
  }
  for (const k of [...ctx.mem.keys()]) if (k.startsWith(prefix) && !seen.has(k)) ctx.mem.delete(k);
  return out;
}
