// 요청 인증과 "비밀번호 변경 필요(tmp)" 차단 도우미 (HTTP API 와 이후 WebSocket 업그레이드가 함께 쓴다)
import type { IncomingMessage } from 'node:http';
import type { Db } from '../db/db.ts';
import { cookieName, lookupSession, readCookie, type SessionUser } from './session.ts';

export interface Authed { user: SessionUser; idHash: string }

export function authenticate(db: Db, req: IncomingMessage, secure: boolean): Authed | null {
  const token = readCookie(req.headers.cookie, cookieName(secure));
  return token ? lookupSession(db, token) : null;
}

/** tmp=1 사용자는 비밀번호를 바꾸기 전까지 일반 API·WebSocket 을 쓸 수 없다. */
export function mustChangePassword(user: Pick<SessionUser, 'tmp'>): boolean {
  return user.tmp === 1;
}

/** tmp 사용자도 허용되는 API (메서드 + 경로). */
const TMP_ALLOWED = new Set(['GET /api/me', 'POST /api/me/password', 'POST /api/auth/logout']);
export const allowedWhileTmp = (method: string, path: string): boolean => TMP_ALLOWED.has(`${method} ${path}`);
