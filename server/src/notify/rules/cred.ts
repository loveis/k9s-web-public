// 접속 인증서 · 토큰 만료: kubeconfig 인증서나 토큰 만료 {d}일 전 (clusters.cred_not_after)
import type { Finding, Params, StateCtx } from '../types.ts';
import { DAY } from './util.ts';

export const id = 'cred';
export const needs: string[] = [];

export function evaluate(ctx: StateCtx, p: Params, now: number): Finding[] {
  const c = ctx.cluster;
  if (c.credNotAfter == null) return [];
  const left = c.credNotAfter - now;
  if (left > (p.d ?? 14) * DAY) return [];
  const when = left < 0 ? `${Math.ceil(-left / DAY)}일 전에 만료됨` : `${Math.max(1, Math.floor(left / DAY))}일 뒤 만료`;
  return [{ rule: id, cl: c.id, tgt: `cluster/${c.name}`, ns: '', body: `${c.name} 접속 인증서·토큰 ${when}`, reAlertMs: DAY }];
}
