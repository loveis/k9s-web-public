// 롤아웃 실패 · 레플리카 부족: 준비된 레플리카가 원하는 수보다 적은 상태가 {min}분 이어짐 (ProgressDeadlineExceeded 는 즉시)
import type { Finding, Params, StateCtx } from '../types.ts';
import { MIN, minutes, wlTgt } from './util.ts';

export const id = 'roll';
export const needs = ['deploy', 'sts', 'ds'];

export function evaluate(ctx: StateCtx, p: Params, now: number): Finding[] {
  const out: Finding[] = [];
  for (const kind of needs) {
    for (const r of ctx.rows(kind) ?? []) {
      if (r.deleting || r.rep <= 0 || r.ready >= r.rep) continue;
      const stuck = r.progressing?.reason === 'ProgressDeadlineExceeded';
      const age = r.notReadySince == null ? 0 : now - r.notReadySince;
      if (!stuck && age < (p.min ?? 10) * MIN) continue;
      out.push({ rule: id, cl: ctx.cluster.id, tgt: wlTgt(r), ns: r.ns, body: `${wlTgt(r)} 준비 ${r.ready}/${r.rep} · ${stuck ? '진행 기한을 넘김' : `${minutes(age)}분째 진행 안 됨`}` });
    }
  }
  return out;
}
