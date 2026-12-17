// 이미지 받기 실패: ImagePullBackOff · ErrImagePull
import type { Finding, StateCtx } from '../types.ts';

export const id = 'img';
export const needs = ['pods'];
const BAD = new Set(['ImagePullBackOff', 'ErrImagePull']);

export function evaluate(ctx: StateCtx): Finding[] {
  const out: Finding[] = [];
  for (const r of ctx.rows('pods') ?? []) {
    if (r.deleting) continue;
    const c = ((r.ctn ?? []) as Record<string, any>[]).find((x) => BAD.has(x.reason));
    if (!BAD.has(r.status) && !c) continue;
    out.push({ rule: id, cl: ctx.cluster.id, tgt: `pod/${r.name}`, ns: r.ns, body: `pod/${r.name} ${c?.reason ?? r.status}${c?.image ? ` — ${c.image} 를 받지 못함` : ''}` });
  }
  return out;
}
