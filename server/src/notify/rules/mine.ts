// 내 작업 결과: 내가 시작한 재시작 · 스케일 · 수동 실행이 끝나거나 실패함 (작업한 사람에게만)
import type { AuditCtx, Finding } from '../types.ts';

export const id = 'mine';
const LABEL: Record<string, string> = { restart: '재시작', scale: '스케일', trigger: '수동 실행' };

export function evaluate(ctx: AuditCtx): Finding[] {
  const e = ctx.event;
  if (!LABEL[e.act] || (e.res !== 'ok' && e.res !== 'fail')) return [];
  return [{ rule: id, cl: ctx.cluster?.id ?? '', tgt: e.tgt, ns: e.ns, actor: e.u, body: `${e.tgt} ${LABEL[e.act]} ${e.res === 'ok' ? '완료' : '실패'}${e.msg ? ` · ${e.msg}` : ''}` }];
}
