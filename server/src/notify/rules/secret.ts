// 민감 정보 접근: 운영(PROD) 클러스터의 Secret 값 보기, 운영 파드에서 셸 실행 (관리자에게만)
import type { AuditCtx, Finding } from '../types.ts';

export const id = 'secret';

/** exec 감사는 세션당 open·cmd·close 3행이다: 첫 명령(cmd)에서 발화하고, 명령 없이 닫히면 close 에서 "(명령 없음)" 으로 발화한다. phase 가 없으면 명령 행으로 본다. */
function execMsg(e: AuditCtx['event']): string | null {
  const d = e.detail as { phase?: string; cmd?: boolean } | undefined;
  if (d?.phase === 'open') return null;
  if (d?.phase === 'close') return d.cmd ? null : '(명령 없음)';
  return e.msg;
}

export function evaluate(ctx: AuditCtx): Finding[] {
  const e = ctx.event, c = ctx.cluster;
  if (e.res !== 'ok' || (e.act !== 'decode' && e.act !== 'exec') || c?.env !== 'prod') return [];
  const msg = e.act === 'exec' ? execMsg(e) : e.msg;
  if (msg === null) return [];
  const body = e.act === 'decode' ? `${e.u} 가 ${e.tgt} 값을 열어 봄 (${c.name})` : `${e.u} 가 운영 파드 ${e.tgt} 에서 셸 실행${msg ? `: ${msg}` : ''}`;
  return [{ rule: id, cl: c.id, tgt: e.tgt, ns: e.ns, body }];
}
