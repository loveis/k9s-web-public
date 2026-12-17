// admin 계정을 만들거나 임시 비밀번호로 초기화하는 CLI (서버를 멈춘 뒤 실행: DB 가 EXCLUSIVE 잠금)
import { resolve } from 'node:path';
import { openDb } from '../db/db.ts';
import { migrate } from '../db/migrate.ts';
import { writeAudit } from '../audit/audit.ts';
import { hashPassword } from '../crypto/password.ts';
import { setPassword } from '../auth/password-service.ts';

const pw = process.env.RESET_ADMIN_PW;
if (!pw) {
  console.error('RESET_ADMIN_PW 환경변수에 새 임시 비밀번호를 넣어 실행하세요. (값은 출력하지 않습니다)');
  process.exit(2);
}
const dbPath = resolve(process.env.DB_PATH ?? '.data/k9sweb.db');
let db;
try {
  db = openDb(dbPath);
} catch (e) {
  console.error('DB 를 열 수 없습니다. 서버가 실행 중이면 먼저 멈추세요:', e instanceof Error ? e.message : e);
  process.exit(1);
}
migrate(db);
const exists = db.prepare("SELECT 1 FROM users WHERE id = 'admin'").get();
if (exists) {
  db.prepare("UPDATE users SET role = 'admin', enabled = 1 WHERE id = 'admin'").run();
  await setPassword(db, 'admin', pw, { tmp: true });
} else {
  db.prepare("INSERT INTO users (id,name,email,role,pw_hash,tmp,enabled,created_at) VALUES ('admin','관리자','','admin',?,1,1,?)").run(await hashPassword(pw), Date.now());
}
writeAudit(db, { act: 'user-reset', u: 'cli', tgt: 'admin', msg: 'CLI reset-admin · 임시 비밀번호로 초기화' });
db.close();
console.log('admin 계정을 임시 비밀번호(tmp)로 초기화했습니다. 첫 로그인에서 변경해야 합니다.');
