// 처음 보는 IP 로그인: 최근 {d}일 동안 쓰지 않은 IP 에서 로그인 (관리자에게만)
import type { AuditCtx, Finding, Params } from '../types.ts';
import { DAY } from './util.ts';

export const id = 'newip';

export function evaluate(ctx: AuditCtx, p: Params, now: number): Finding[] {
  const e = ctx.event;
  if (e.act !== 'login' || e.res !== 'ok' || !e.ip) return [];
  const seen = ctx.count({ u: e.u, act: 'login', res: 'ok', ip: e.ip, since: now - (p.d ?? 30) * DAY, beforeId: e.id });
  if (seen > 0) return [];
  return [{ rule: id, cl: '', tgt: `user/${e.u}`, ns: '', body: `${e.u} 가 처음 보는 IP ${e.ip} 에서 로그인` }];
}
