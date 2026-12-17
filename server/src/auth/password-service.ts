// 비밀번호 설정(변경·관리자 초기화·CLI)과 세션 폐기를 한 곳에서 처리하는 모듈
import type { Db } from '../db/db.ts';
import { hashPassword } from '../crypto/password.ts';
import { clearLocks } from './lockout.ts';
import { revokeUserSessions } from './session.ts';

/** 비밀번호를 바꾸고 해당 사용자의 세션을 폐기한다. keepHash 가 있으면 그 세션만 남긴다. */
export async function setPassword(db: Db, userId: string, newPw: string, o: { tmp: boolean; keepHash?: string; now?: number }): Promise<void> {
  const hash = await hashPassword(newPw);
  db.transaction(() => {
    db.prepare('UPDATE users SET pw_hash = ?, tmp = ?, pw_at = ?, fail_count = 0, locked_until = 0 WHERE id = ?')
      .run(hash, o.tmp ? 1 : 0, o.tmp ? null : (o.now ?? Date.now()), userId);
    revokeUserSessions(db, userId, o.keepHash);
  })();
  clearLocks(db, userId);
}
