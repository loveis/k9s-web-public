// 세션 토큰 발급·조회·폐기 (쿠키에는 256비트 원본, DB 에는 SHA-256 해시만 저장)
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../db/db.ts';
import { SESSION_ABS_MS, SESSION_COOKIE, SESSION_COOKIE_HOST, SESSION_IDLE_MS, SESSION_KEEP_ABS_MS, SESSION_KEEP_MS } from '../constants.ts';

export const cookieName = (secure: boolean): string => (secure ? SESSION_COOKIE_HOST : SESSION_COOKIE);
const absMs = (persistent: boolean | number): number => (persistent ? SESSION_KEEP_ABS_MS : SESSION_ABS_MS);

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export interface SessionUser {
  id: string; name: string; email: string; role: 'admin' | 'user';
  tmp: number; enabled: number; mute: string;
  pw_at: number | null; last_login_at: number | null; prev_login_at: number | null;
}

export function createSession(db: Db, userId: string, opts: { keep: boolean; ip: string; ua: string; now?: number }): string {
  const now = opts.now ?? Date.now();
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions (id_hash,user_id,created_at,expires_at,last_seen_at,persistent,ip,ua) VALUES (?,?,?,?,?,?,?,?)')
    .run(hashToken(token), userId, now, Math.min(now + (opts.keep ? SESSION_KEEP_MS : SESSION_IDLE_MS), now + absMs(opts.keep)), now, opts.keep ? 1 : 0, opts.ip, opts.ua.slice(0, 200));
  return token;
}

/** 유효한 세션이면 사용자와 세션 해시를 반환하고 만료를 슬라이딩한다. 만료·비활성 사용자는 null. */
export function lookupSession(db: Db, token: string, now: number = Date.now()): { user: SessionUser; idHash: string } | null {
  const idHash = hashToken(token);
  const s = db.prepare('SELECT user_id, created_at, expires_at, last_seen_at, persistent FROM sessions WHERE id_hash = ?').get(idHash) as
    { user_id: string; created_at: number; expires_at: number; last_seen_at: number; persistent: number } | undefined;
  if (!s) return null;
  const absUntil = s.created_at + absMs(s.persistent);
  if (s.expires_at <= now || absUntil <= now) { db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(idHash); return null; }
  const user = db.prepare('SELECT id,name,email,role,tmp,enabled,mute,pw_at,last_login_at,prev_login_at FROM users WHERE id = ?').get(s.user_id) as SessionUser | undefined;
  if (!user || !user.enabled) return null;
  if (now - s.last_seen_at > 60_000) {
    db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id_hash = ?')
      .run(now, Math.min(now + (s.persistent ? SESSION_KEEP_MS : SESSION_IDLE_MS), absUntil), idHash);
  }
  return { user, idHash };
}

export function revokeSession(db: Db, idHash: string): void {
  db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(idHash);
}

/** 사용자의 세션을 폐기한다. exceptHash 가 있으면 그 세션만 남긴다 (비밀번호 변경 시 현재 세션 유지). */
export function revokeUserSessions(db: Db, userId: string, exceptHash?: string): number {
  return exceptHash
    ? db.prepare('DELETE FROM sessions WHERE user_id = ? AND id_hash <> ?').run(userId, exceptHash).changes
    : db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId).changes;
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function sessionCookie(token: string, o: { keep: boolean; secure: boolean }): string {
  return `${cookieName(o.secure)}=${token}; Path=/; HttpOnly; SameSite=Strict${o.secure ? '; Secure' : ''}${o.keep ? `; Max-Age=${SESSION_KEEP_MS / 1000}` : ''}`;
}

export function clearCookie(secure: boolean): string {
  return `${cookieName(secure)}=; Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}; Max-Age=0`;
}
