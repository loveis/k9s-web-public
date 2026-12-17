// 로그인 실패 반복: 같은 아이디로 {n}번 넘게 실패하거나 잠김 (관리자에게만)
import type { AuditCtx, Finding, Params } from '../types.ts';
import { MIN } from './util.ts';

export const id = 'lfail';
export const WINDOW_MS = 10 * MIN;

export function evaluate(ctx: AuditCtx, p: Params, now: number): Finding[] {
  const e = ctx.event;
  if (e.act === 'locked') {
    return [{ rule: id, cl: '', tgt: `user/${e.u}`, ns: '', body: `${e.u} 로그인 ${p.n ?? 5}번 실패 → 잠금${e.msg ? ` (${e.msg})` : ''}${e.ip ? ` · ${e.ip}` : ''}` }];
  }
  if (e.act !== 'login-fail') return [];
  const k = ctx.count({ u: e.u, act: 'login-fail', since: now - WINDOW_MS });
  if (k <= (p.n ?? 5)) return [];
  return [{ rule: id, cl: '', tgt: `user/${e.u}`, ns: '', body: `${e.u} 로그인 ${k}번 실패${e.ip ? ` (${e.ip})` : ''}` }];
}
