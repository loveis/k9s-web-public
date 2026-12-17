// 운영 클러스터 쓰기 작업: PROD 클러스터에서 삭제 · 스케일 · 재시작 · YAML 적용 등 (관리자에게만)
import type { AuditCtx, Finding } from '../types.ts';

export const id = 'prodw';
export const WRITE_ACTS: ReadonlySet<string> = new Set(['delete', 'scale', 'restart', 'apply', 'edit', 'trigger', 'suspend', 'cordon']);
export const ACT_LABEL: Record<string, string> = { delete: '삭제', scale: '스케일', restart: '재시작', apply: 'YAML 적용', edit: 'YAML 적용', trigger: '수동 실행', suspend: '중지·재개', cordon: 'cordon' };

export function evaluate(ctx: AuditCtx): Finding[] {
  const e = ctx.event, c = ctx.cluster;
  if (e.res !== 'ok' || !WRITE_ACTS.has(e.act) || c?.env !== 'prod') return [];
  return [{ rule: id, cl: c.id, tgt: e.tgt, ns: e.ns, body: `${e.u} 가 ${c.name} 에서 ${e.tgt} ${ACT_LABEL[e.act]}${e.msg ? ` (${e.msg})` : ''}` }];
}
