// 권한 거부 반복: 같은 사용자가 {min}분 안에 {n}번 넘게 거부됨 (관리자에게만)
import type { AuditCtx, Finding, Params } from '../types.ts';
import { MIN } from './util.ts';

export const id = 'deny';

export function evaluate(ctx: AuditCtx, p: Params, now: number): Finding[] {
  const e = ctx.event;
  if (e.res !== 'deny') return [];
  const min = p.min ?? 10;
  const k = ctx.count({ u: e.u, res: 'deny', since: now - min * MIN });
  if (k <= (p.n ?? 3)) return [];
  return [{ rule: id, cl: '', tgt: `user/${e.u}`, ns: '', body: `${e.u} ${min}분 안에 ${k}번 거부 (${e.msg})` }];
}
