// 로그인 핵심 로직 ((계정, IP) 별 잠금, 더미 검증, 클러스터 미할당 거부, 감사) — HTTP 와 분리해 단위 테스트한다
import type { Db } from '../db/db.ts';
import { LOGIN_MAX_FAILS } from '../constants.ts';
import { dummyVerify, verifyPassword } from '../crypto/password.ts';
import { writeAudit } from '../audit/audit.ts';
import { releaseAttempts, reserveAttempt } from './lockout.ts';
import { createSession } from './session.ts';

export type LoginResult =
  | { ok: true; token: string; tmp: boolean }
  | { ok: false; status: 400 | 401 | 403 | 429; error: string; message: string; left?: number; retryAfter?: number };

export interface LoginInput { id: string; pw: string; keep: boolean; ip: string; ua: string; reqId: string }

interface UserRow { id: string; role: string; pw_hash: string; tmp: number; enabled: number }

const lockedMsg = (sec: number): string => `비밀번호를 ${LOGIN_MAX_FAILS}번 틀려서 ${sec >= 120 ? `${Math.ceil(sec / 60)}분` : `${sec}초`} 동안 로그인을 막았습니다.`;

export async function login(db: Db, inp: LoginInput, now: () => number = Date.now): Promise<LoginResult> {
  const id = inp.id.trim().slice(0, 64);
  const a = { u: id, ip: inp.ip, reqId: inp.reqId };
  if (!id || !inp.pw) return { ok: false, status: 400, error: 'missing_fields', message: '아이디와 비밀번호를 모두 입력하세요.' };

  const u = db.prepare('SELECT id,role,pw_hash,tmp,enabled FROM users WHERE id = ?').get(id) as UserRow | undefined;
  // 검증(await) 전에 동기로 시도를 선점한다. 존재하지 않는 아이디도 같은 규칙으로 센다.
  const r = reserveAttempt(db, id, inp.ip, now());
  if (!r.ok) return { ok: false, status: 429, error: 'locked', message: lockedMsg(r.leftSec), left: r.leftSec, retryAfter: r.leftSec };

  // 없는 아이디도 같은 비용의 argon2 검증을 수행해 응답 시간으로 존재 여부를 알 수 없게 한다.
  const good = u ? await verifyPassword(inp.pw, u.pw_hash) : (await dummyVerify(inp.pw), false);

  if (!good) {
    const msg = (u ? '비밀번호 틀림' : '없는 아이디') + (r.locked ? ` · ${LOGIN_MAX_FAILS}번 실패, ${r.lockMs / 1000}초 잠금` : '');
    writeAudit(db, { ...a, act: r.locked ? 'locked' : 'login-fail', res: 'fail', msg }, now());
    if (r.locked) { const sec = r.lockMs / 1000; return { ok: false, status: 429, error: 'locked', message: lockedMsg(sec), left: sec, retryAfter: sec }; }
    return { ok: false, status: 401, error: 'invalid_credentials', message: `아이디 또는 비밀번호가 맞지 않습니다. (남은 시도 ${r.remaining}번)`, left: r.remaining };
  }

  const user = u!;
  releaseAttempts(db, id, inp.ip);
  if (!user.enabled) {
    writeAudit(db, { ...a, act: 'login-fail', res: 'deny', msg: '사용 중지된 계정' }, now());
    return { ok: false, status: 403, error: 'disabled', message: '사용이 중지된 계정입니다. 관리자에게 문의하세요.' };
  }
  if (user.role !== 'admin') {
    const n = (db.prepare('SELECT COUNT(*) AS n FROM grants WHERE user_id = ?').get(id) as { n: number }).n;
    if (n === 0) {
      writeAudit(db, { ...a, act: 'login-fail', res: 'deny', msg: '할당된 클러스터 없음' }, now());
      return { ok: false, status: 403, error: 'no_cluster', message: '이 계정에 할당된 클러스터가 없습니다. 관리자에게 요청하세요.' };
    }
  }

  const t = now();
  db.prepare('UPDATE users SET prev_login_at = last_login_at, last_login_at = ? WHERE id = ?').run(t, id);
  const token = createSession(db, id, { keep: inp.keep, ip: inp.ip, ua: inp.ua, now: t });
  writeAudit(db, { ...a, act: 'login', msg: inp.keep ? '로그인 유지' : '' }, t);
  return { ok: true, token, tmp: !!user.tmp };
}
