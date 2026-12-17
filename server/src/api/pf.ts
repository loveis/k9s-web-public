// 포트포워드 명령 API (U1): 서버는 터널을 만들지 않고 권한(edit)·감사만 처리한 뒤 복사해 쓸 kubectl 명령 문자열을 돌려준다
import { authorizeCluster } from '../authz/perm.ts';
import { pfCommand, validPort } from '../../../shared/kubectl-cmd.js';
import { audit, send, sendErr, type ApiCtx } from './http.ts';
import { NAME_RE } from './resources.ts';

const KIND: Record<string, 'pod' | 'svc'> = { pods: 'pod', pod: 'pod', svc: 'svc' };

export async function handlePf(c: ApiCtx): Promise<boolean> {
  const m = /^\/api\/c\/([A-Za-z0-9_-]+)\/pf-command$/.exec(c.path);
  if (!m || c.method !== 'POST') return false;
  const cid = m[1]!;
  const b = await c.body();
  const kind = typeof b?.kind === 'string' ? KIND[b.kind] : undefined;
  const ns = typeof b?.ns === 'string' ? b.ns : '', name = typeof b?.name === 'string' ? b.name : '';
  // 검증 전 값이 deny 감사에 들어가므로 형식이 맞지 않으면 비운다(임의 길이·내용 차단)
  const tgt = kind && NAME_RE.test(name) ? `${kind}/${name}` : '';
  // 권한 판정이 먼저다: view 사용자는 입력 모양과 상관없이 403 + deny 감사
  const a = authorizeCluster(c.db, c.auth.user, cid, 'port-forward', { ip: c.ip, reqId: c.reqId, ns: NAME_RE.test(ns) ? ns : '', tgt, protectedNs: c.config.protectedNs });
  if (!a.ok) { sendErr(c, a.status, a.error, a.message || undefined); return true; }
  const local = b?.local, remote = b?.remote;
  if (!b || !kind || !NAME_RE.test(ns) || !NAME_RE.test(name) || !validPort(local) || !validPort(remote)) { sendErr(c, 400, 'invalid_request', '대상 또는 포트가 올바르지 않습니다.'); return true; }
  const cmd = pfCommand({ ns, kind, name, local, remote, context: a.cluster.name });
  const copied = b.copied === true;
  audit(c, { act: 'port-forward', tgt, ns, cl: a.cluster.name, msg: `localhost:${local} → ${remote}${copied ? ' · 명령 복사' : ''}`, detail: { copied } });
  send(c.res, 200, { ok: true, cmd });
  return true;
}
