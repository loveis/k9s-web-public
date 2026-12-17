// 클러스터 권한 판정: 유효 권한 = min(grant, cluster.ro), grant 없으면 404, 변경에 view 면 403 + 감사 deny
import type { Db } from '../db/db.ts';
import { writeAudit } from '../audit/audit.ts';

export type Level = 'view' | 'edit';

/** edit 이 필요한 작업 (U2: exec·decode·port-forward 포함). 디자인 MUT + 셸·Secret 값·포트포워드. */
export const EDIT_ACTIONS: ReadonlySet<string> = new Set([
  'delete', 'scale', 'restart', 'edit', 'apply', 'trigger', 'suspend', 'cordon', 'exec', 'decode', 'port-forward',
]);
export const requiresEdit = (action: string): boolean => EDIT_ACTIONS.has(action);

/**
 * 보호된 네임스페이스에서 막는 작업. 읽기(목록·상세·로그)는 허용한다.
 * 어느 클러스터가 k9s-web 을 호스팅하는지는 이름만으로 알 수 없어서 모든 클러스터·모든 사용자(관리자 포함)에 적용한다.
 */
export const PROTECTED_ACTIONS: ReadonlySet<string> = new Set(['exec', 'decode', 'apply', 'delete', 'port-forward']);
export const PROTECTED_NS_MESSAGE = '보호된 네임스페이스라 변경할 수 없습니다';

export interface ClusterRow { id: string; name: string; ro: number }
export interface UserRef { id: string; role: 'admin' | 'user' }

/** 디자인 perm(): 관리자는 항상 edit, 일반 사용자는 grant. 없으면 null. */
export function grantOf(db: Db, user: UserRef, cid: string): Level | null {
  if (user.role === 'admin') return 'edit';
  const r = db.prepare('SELECT level FROM grants WHERE user_id = ? AND cluster_id = ?').get(user.id, cid) as { level: Level } | undefined;
  return r?.level ?? null;
}

/** 유효 권한 = min(grant, ro). ro 클러스터는 관리자도 view. */
export const effectiveLevel = (grant: Level | null, ro: boolean | number): Level | null =>
  grant === null ? null : ro ? 'view' : grant;

/** 디자인 roWhy(): 변경을 막는 이유 (없으면 빈 문자열) */
export function roWhy(grant: Level | null, ro: boolean | number): string {
  return ro ? '클러스터 읽기 전용' : grant !== 'edit' ? '보기 권한만' : '';
}

/** deny 감사 행 폭주 방지: 사용자당 분당 DENY_AUDIT_MAX 건까지만 기록하고 넘치면 세기만 하고 버린다 */
export const DENY_AUDIT_MAX = 30;
const DENY_WINDOW_MS = 60_000;
export const denyAuditState = { dropped: 0 };
const denyWin = new Map<string, { start: number; n: number }>();
export function denyAuditAllowed(userId: string, now: number = Date.now()): boolean {
  const w = denyWin.get(userId);
  if (!w || now - w.start >= DENY_WINDOW_MS) {
    if (denyWin.size > 10_000) denyWin.clear();
    denyWin.set(userId, { start: now, n: 1 });
    return true;
  }
  if (w.n >= DENY_AUDIT_MAX) { denyAuditState.dropped++; return false; }
  w.n++;
  return true;
}
/** 테스트용 초기화 */
export function resetDenyAudit(): void { denyWin.clear(); denyAuditState.dropped = 0; }

export interface AuthzCtx { ip?: string; reqId?: string; ns?: string; tgt?: string; protectedNs: readonly string[] }
export type AuthzResult =
  | { ok: true; cluster: ClusterRow; level: Level }
  | { ok: false; status: 404 | 403; error: 'not_found' | 'forbidden' | 'protected_namespace'; message: string };

/**
 * 클러스터 경로 접근 판정 한 곳.
 * - 클러스터가 없거나 grant 가 없으면 404 (존재 여부를 숨긴다)
 * - action 이 edit 필요인데 유효 권한이 view 면 403 + audit(res='deny')
 * - action 이 PROTECTED_ACTIONS 이고 ctx.ns 가 ctx.protectedNs 에 있으면 역할과 무관하게 403 protected_namespace + deny
 *   (REST·/ws/exec·pf-command 가 모두 이 함수를 거치므로 강제 지점은 여기 하나다. `ctx.protectedNs` 는 필수라서 새 라우트가 빠뜨리면 typecheck 가 실패한다)
 */
export function authorizeCluster(db: Db, user: UserRef, cid: string, action: string | null, ctx: AuthzCtx): AuthzResult {
  const cluster = db.prepare('SELECT id, name, ro FROM clusters WHERE id = ?').get(cid) as ClusterRow | undefined;
  const grant = cluster ? grantOf(db, user, cid) : null;
  if (!cluster || grant === null) return { ok: false, status: 404, error: 'not_found', message: '찾을 수 없습니다.' };
  const level = effectiveLevel(grant, cluster.ro) as Level;
  if (action && requiresEdit(action) && level !== 'edit') {
    const why = roWhy(grant, cluster.ro);
    if (denyAuditAllowed(user.id)) writeAudit(db, { act: action, u: user.id, tgt: ctx.tgt ?? '', ns: ctx.ns, cl: cluster.name, res: 'deny', msg: why, ip: ctx.ip, reqId: ctx.reqId });
    return { ok: false, status: 403, error: 'forbidden', message: why };
  }
  if (action && PROTECTED_ACTIONS.has(action) && ctx.ns && ctx.protectedNs.includes(ctx.ns)) {
    if (denyAuditAllowed(user.id)) writeAudit(db, { act: action, u: user.id, tgt: ctx.tgt ?? '', ns: ctx.ns, cl: cluster.name, res: 'deny', msg: PROTECTED_NS_MESSAGE, ip: ctx.ip, reqId: ctx.reqId });
    return { ok: false, status: 403, error: 'protected_namespace', message: PROTECTED_NS_MESSAGE };
  }
  return { ok: true, cluster, level };
}
