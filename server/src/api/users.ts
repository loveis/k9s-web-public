// 사용자·권한 관리 API (관리자 전용): CRUD, 임시 비밀번호 초기화, 클러스터 grant 설정
import { randomInt } from 'node:crypto';
import { setPassword } from '../auth/password-service.ts';
import { revokeUserSessions } from '../auth/session.ts';
import { hashPassword } from '../crypto/password.ts';
import { audit, requireAdmin, send, sendErr, type ApiCtx, type Obj } from './http.ts';

const ID_RE = /^[A-Za-z0-9._-]{2,40}$/;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** 디자인 genPw(): 9자 영문 + 특수문자 + 숫자 */
export function genTempPw(): string {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const pick = (s: string): string => s[randomInt(s.length)]!;
  let p = '';
  for (let i = 0; i < 9; i++) p += pick(A);
  return p.slice(0, 4) + pick('!@#$%^*') + p.slice(4) + pick('23456789');
}

interface UserRow { id: string; name: string; email: string; role: 'admin' | 'user'; enabled: number; tmp: number; pw_at: number | null; last_login_at: number | null; prev_login_at: number | null }

function userView(c: ApiCtx, u: UserRow): Obj {
  const g: Record<string, string> = {};
  for (const r of c.db.prepare('SELECT cluster_id, level FROM grants WHERE user_id = ?').all(u.id) as { cluster_id: string; level: string }[]) g[r.cluster_id] = r.level;
  return { id: u.id, name: u.name, email: u.email, role: u.role, on: !!u.enabled, tmp: !!u.tmp, pwAt: u.pw_at, last: u.last_login_at, prev: u.prev_login_at, g };
}

const getUser = (c: ApiCtx, id: string): UserRow | undefined =>
  c.db.prepare('SELECT id,name,email,role,enabled,tmp,pw_at,last_login_at,prev_login_at FROM users WHERE id = ?').get(id) as UserRow | undefined;

const enabledAdmins = (c: ApiCtx): number => (c.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND enabled=1").get() as { n: number }).n;

export async function handleUsers(c: ApiCtx): Promise<boolean> {
  const { method, path, db } = c;
  if (path !== '/api/users' && !path.startsWith('/api/users/')) return false;
  if (!requireAdmin(c)) return true;

  if (path === '/api/users' && method === 'GET') {
    const rows = db.prepare('SELECT id,name,email,role,enabled,tmp,pw_at,last_login_at,prev_login_at FROM users ORDER BY created_at, id').all() as UserRow[];
    send(c.res, 200, { users: rows.map((u) => userView(c, u)) });
    return true;
  }

  if (path === '/api/users' && method === 'POST') {
    const b = await c.body();
    if (!b) { sendErr(c, 400, 'bad_json'); return true; }
    const id = str(b.id), role = b.role === 'admin' ? 'admin' : 'user';
    if (!ID_RE.test(id)) { sendErr(c, 400, 'invalid_id', '아이디는 영문·숫자·._- 2~40자입니다.'); return true; }
    if (getUser(c, id)) { sendErr(c, 409, 'id_taken', '이미 있는 아이디입니다.'); return true; }
    const pw = genTempPw();
    db.prepare('INSERT INTO users (id,name,email,role,pw_hash,tmp,enabled,created_at) VALUES (?,?,?,?,?,1,1,?)')
      .run(id, str(b.name) || id, str(b.email), role, await hashPassword(pw), Date.now());
    audit(c, { act: 'user-add', tgt: id, msg: role === 'admin' ? '관리자' : '일반 사용자' });
    const g = b.grants && typeof b.grants === 'object' ? (b.grants as Obj) : {};
    for (const [cid, level] of Object.entries(g)) if (role === 'user') applyGrant(c, id, cid, String(level));
    send(c.res, 201, { user: userView(c, getUser(c, id)!), tempPassword: pw });
    return true;
  }

  const m = /^\/api\/users\/([^/]+)(?:\/(reset)|\/grants\/([A-Za-z0-9_-]+))?$/.exec(path);
  if (!m) return false;
  const id = decodeURIComponent(m[1]!), isReset = m[2] === 'reset', gcid = m[3];
  const u = getUser(c, id);
  if (!u) { sendErr(c, 404, 'not_found'); return true; }
  const self = id === c.auth.user.id;

  if (method === 'PUT' && gcid) {
    const b = await c.body();
    const level = str(b?.level);
    if (!b || !['view', 'edit', 'none'].includes(level)) { sendErr(c, 400, 'invalid_level'); return true; }
    if (!db.prepare('SELECT 1 FROM clusters WHERE id = ?').get(gcid)) { sendErr(c, 404, 'cluster_not_found'); return true; }
    applyGrant(c, id, gcid, level);
    c.hub?.recheckUser(id);
    send(c.res, 200, { user: userView(c, getUser(c, id)!) });
    return true;
  }

  if (method === 'POST' && isReset) {
    const pw = genTempPw();
    await setPassword(db, id, pw, { tmp: true });   // 모든 세션 폐기
    c.hub?.kickUser(id);
    audit(c, { act: 'user-reset', tgt: id });
    send(c.res, 200, { tempPassword: pw, user: userView(c, getUser(c, id)!) });
    return true;
  }

  if (method === 'PATCH' && !gcid && !isReset) {
    const b = await c.body();
    if (!b) { sendErr(c, 400, 'bad_json'); return true; }
    const role = b.role === undefined ? u.role : b.role === 'admin' ? 'admin' : 'user';
    const on = b.on === undefined ? !!u.enabled : b.on === true;
    if (self && (role !== u.role || on !== !!u.enabled)) { sendErr(c, 400, 'self_change', '자기 자신의 역할·사용 상태는 바꿀 수 없습니다.'); return true; }
    if (u.role === 'admin' && u.enabled && (role !== 'admin' || !on) && enabledAdmins(c) <= 1) { sendErr(c, 400, 'last_admin', '마지막 관리자입니다.'); return true; }
    const name = b.name === undefined ? u.name : str(b.name) || u.id, email = b.email === undefined ? u.email : str(b.email);
    db.prepare('UPDATE users SET name=?, email=?, role=?, enabled=? WHERE id=?').run(name, email, role, on ? 1 : 0, id);
    if (name !== u.name || email !== u.email) audit(c, { act: 'user-edit', tgt: id });
    if (role !== u.role) audit(c, { act: 'user-role', tgt: id, msg: `${u.role} → ${role}` });
    if (on !== !!u.enabled) {
      audit(c, { act: 'user-onoff', tgt: id, msg: on ? '사용 재개' : '사용 중지' });
      if (!on) { revokeUserSessions(db, id); c.hub?.kickUser(id); }
    }
    send(c.res, 200, { user: userView(c, getUser(c, id)!) });
    return true;
  }

  if (method === 'DELETE' && !gcid && !isReset) {
    if (self) { sendErr(c, 400, 'self_change', '자기 자신은 지울 수 없습니다.'); return true; }
    if (u.role === 'admin' && u.enabled && enabledAdmins(c) <= 1) { sendErr(c, 400, 'last_admin', '마지막 관리자입니다.'); return true; }
    revokeUserSessions(db, id);
    c.hub?.kickUser(id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    audit(c, { act: 'user-delete', tgt: id });
    send(c.res, 200, { ok: true });
    return true;
  }
  return false;
}

/** grant 를 쓴다. 'none' 이면 행을 지운다. 감사 user-grant. */
function applyGrant(c: ApiCtx, uid: string, cid: string, level: string): void {
  const cl = c.db.prepare('SELECT name FROM clusters WHERE id = ?').get(cid) as { name: string } | undefined;
  if (!cl || !['view', 'edit', 'none'].includes(level)) return;
  const before = (c.db.prepare('SELECT level FROM grants WHERE user_id=? AND cluster_id=?').get(uid, cid) as { level: string } | undefined)?.level ?? 'none';
  if (level === 'none') c.db.prepare('DELETE FROM grants WHERE user_id=? AND cluster_id=?').run(uid, cid);
  else c.db.prepare('INSERT INTO grants (user_id,cluster_id,level) VALUES (?,?,?) ON CONFLICT(user_id,cluster_id) DO UPDATE SET level=excluded.level').run(uid, cid, level);
  if (before !== level) audit(c, { act: 'user-grant', tgt: uid, cl: cl.name, msg: `${before} → ${level}` });
}
