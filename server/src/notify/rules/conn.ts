// 클러스터 연결 실패: API 서버에 {n}번 연속 연결하지 못함 (30초 주기 /version 확인 결과)
import type { Finding, Params, StateCtx } from '../types.ts';

export const id = 'conn';
export const needs: string[] = [];

export function evaluate(ctx: StateCtx, p: Params): Finding[] {
  const c = ctx.cluster;
  if (c.failStreak < (p.n ?? 3)) return [];
  return [{ rule: id, cl: c.id, tgt: `cluster/${c.name}`, ns: '', body: `${c.name} 연결 실패 — ${c.lastErr || '응답 없음'}` }];
}
