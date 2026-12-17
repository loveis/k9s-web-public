// 첫 기동 시 초기 admin 계정을 만드는 모듈 (비밀번호는 어디에도 출력하지 않는다)
import type { Db } from './db/db.ts';
import { hashPassword } from './crypto/password.ts';
import { log } from './log.ts';

export async function ensureInitialAdmin(db: Db, initialPw: string | null): Promise<'created' | 'exists' | 'skipped'> {
  const n = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  if (n > 0) return 'exists';
  if (!initialPw) {
    log('warn', '사용자가 없고 INITIAL_ADMIN_PW 도 없어 admin 을 만들지 못했습니다. INITIAL_ADMIN_PW 를 설정하거나 cli/reset-admin.ts 를 쓰세요.');
    return 'skipped';
  }
  const hash = await hashPassword(initialPw);
  db.prepare("INSERT INTO users (id,name,email,role,pw_hash,tmp,enabled,created_at) VALUES ('admin','관리자','','admin',?,1,1,?)").run(hash, Date.now());
  log('info', '초기 admin 계정을 만들었습니다 (임시 비밀번호, 첫 로그인에서 변경 필요).');
  return 'created';
}
