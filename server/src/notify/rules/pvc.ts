// PVC 용량: 사용량이 {pct}% 이상 (kubelet stats 를 읽을 수 없으면 측정 불가)
import type { Finding, Params, StateCtx } from '../types.ts';

export const id = 'pvc';
export const needs = ['pvc'];
export const UNMEASURABLE = '측정 불가 — kubelet stats(nodes/proxy)를 읽을 권한이 없음';

export const measurable = (ctx: StateCtx): string | null => (ctx.kubeletStats === false ? UNMEASURABLE : null);

const gi = (b: number): string => `${(b / 1024 ** 3).toFixed(b >= 10 * 1024 ** 3 ? 0 : 1)}Gi`;

export function evaluate(ctx: StateCtx, p: Params): Finding[] {
  if (measurable(ctx)) return [];
  const out: Finding[] = [];
  for (const r of ctx.rows('pvc') ?? []) {
    if (r.deleting) continue;
    const u = ctx.pvcUsage(r.ns, r.name);
    if (!u || u.cap <= 0) continue;
    const pct = Math.round((u.used / u.cap) * 100);
    if (pct < (p.pct ?? 90)) continue;
    out.push({ rule: id, cl: ctx.cluster.id, tgt: `pvc/${r.name}`, ns: r.ns, body: `pvc/${r.name} 사용량 ${pct}% (${gi(u.used)} / ${gi(u.cap)})` });
  }
  return out;
}
