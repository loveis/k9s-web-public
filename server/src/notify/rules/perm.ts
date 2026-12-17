// 권한 · 역할 변경: 사용자 권한, 관리자 역할, 클러스터 읽기 전용 설정이 바뀜 (관리자에게만)
import type { AuditCtx, Finding } from '../types.ts';

export const id = 'perm';
const LABEL: Record<string, string> = { 'user-grant': '클러스터 권한', 'user-role': '역할 변경', 'cluster-ro': '읽기 전용 설정' };

export function evaluate(ctx: AuditCtx): Finding[] {
  const e = ctx.event;
  if (e.res !== 'ok' || !LABEL[e.act]) return [];
  return [{ rule: id, cl: '', tgt: `${e.act === 'cluster-ro' ? 'cluster' : 'user'}/${e.tgt}`, ns: '', body: `${e.u} 가 ${e.tgt} ${LABEL[e.act]} — ${e.msg}` }];
}
