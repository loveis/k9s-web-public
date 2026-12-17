// 단위 테스트 공용 도우미 (임시 DB 파일, 테스트용 사용자 생성)
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openDb, type Db } from '../../server/src/db/db.ts';
import { migrate } from '../../server/src/db/migrate.ts';
import { hashPassword } from '../../server/src/crypto/password.ts';
import { createSecretbox } from '../../server/src/crypto/secretbox.ts';

export function tempDb(): { db: Db; path: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'k9sweb-'));
  const path = join(dir, 'test.db');
  const db = openDb(path);
  migrate(db);
  return { db, path, cleanup: () => { try { db.close(); } catch { /* 이미 닫힘 */ } rmSync(dir, { recursive: true, force: true }); } };
}

export const testBox = (key: Buffer = randomBytes(32)) => createSecretbox(new Map([['k1', key]]), 'k1');

export async function addUser(db: Db, id: string, pw: string, o: { role?: 'admin' | 'user'; tmp?: boolean; enabled?: boolean } = {}): Promise<void> {
  db.prepare('INSERT INTO users (id,name,role,pw_hash,tmp,enabled,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, id, o.role ?? 'user', await hashPassword(pw), o.tmp ? 1 : 0, o.enabled === false ? 0 : 1, Date.now());
}

export function addCluster(db: Db, id: string): void {
  db.prepare("INSERT INTO clusters (id,name,env,kubeconfig_enc,created_at) VALUES (?,?,'dev','x',?)").run(id, id, Date.now());
}
