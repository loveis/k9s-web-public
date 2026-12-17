// 마이그레이션 멱등성·테이블 목록·감사 불변 트리거 단위 테스트 (임시 DB 파일 사용)
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentVersion, migrate } from '../../server/src/db/migrate.ts';
import { AUDIT_RETENTION_DAYS } from '../../server/src/constants.ts';
import { tempDb } from './helpers.ts';

const DAY = 86_400_000;

test('빈 DB 는 최신 버전으로, 재실행은 멱등', () => {
  const t = tempDb();
  try {
    assert.equal(currentVersion(t.db), 4);
    assert.deepEqual(migrate(t.db), []);
    const names = (t.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
    for (const n of ['schema_migrations', 'users', 'sessions', 'clusters', 'grants', 'audit', 'notify_rules', 'notify_channels', 'settings', 'notifications', 'notification_reads', 'deliveries', 'digest_runs']) {
      assert.ok(names.includes(n), `${n} 테이블이 있어야 한다`);
    }
  } finally { t.cleanup(); }
});

test('연결 설정: WAL, EXCLUSIVE, busy_timeout', () => {
  const t = tempDb();
  try {
    assert.equal(t.db.pragma('journal_mode', { simple: true }), 'wal');
    assert.equal(t.db.pragma('locking_mode', { simple: true }), 'exclusive');
    assert.equal(t.db.pragma('busy_timeout', { simple: true }), 5000);
  } finally { t.cleanup(); }
});

test('치환된 트리거에 보존 일수 상수가 들어간다', () => {
  const t = tempDb();
  try {
    const sql = (t.db.prepare("SELECT sql FROM sqlite_master WHERE name='audit_no_early_delete'").get() as { sql: string }).sql;
    assert.ok(sql.includes(`- ${AUDIT_RETENTION_DAYS} *`));
    assert.ok(!sql.includes('{{'));
  } finally { t.cleanup(); }
});

test('감사 트리거: UPDATE 금지, 365일 미만 DELETE 금지, 오래된 행 DELETE 허용', () => {
  const t = tempDb();
  try {
    const ins = t.db.prepare("INSERT INTO audit (t,act,res) VALUES (?, 'login', 'ok')");
    const recent = Number(ins.run(Date.now() - 10 * DAY).lastInsertRowid);
    const edge = Number(ins.run(Date.now() - (AUDIT_RETENTION_DAYS - 1) * DAY).lastInsertRowid);
    const old = Number(ins.run(Date.now() - (AUDIT_RETENTION_DAYS + 1) * DAY).lastInsertRowid);
    assert.throws(() => t.db.prepare("UPDATE audit SET msg='x' WHERE id=?").run(recent), /audit is append-only|audit retention: row too new/);
    assert.throws(() => t.db.prepare('DELETE FROM audit WHERE id=?').run(recent), /audit is append-only|audit retention: row too new/);
    assert.throws(() => t.db.prepare('DELETE FROM audit WHERE id=?').run(edge), /audit is append-only|audit retention: row too new/);
    assert.throws(() => t.db.prepare('DELETE FROM audit').run(), /audit is append-only|audit retention: row too new/);
    assert.throws(() => t.db.prepare("UPDATE audit SET msg='x' WHERE id=?").run(old), /audit is append-only/, '오래된 행도 UPDATE 는 금지');
    assert.equal(t.db.prepare('DELETE FROM audit WHERE id=?').run(old).changes, 1);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS n FROM audit').get() as { n: number }).n, 2);
  } finally { t.cleanup(); }
});

test('마이그레이션 실패 시 롤백되어 버전이 기록되지 않는다', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'k9sweb-mig-'));
  const t = tempDb();
  try {
    writeFileSync(join(dir, '005_bad.sql'), 'CREATE TABLE a (x); CREATE TABLE a (x);');
    assert.throws(() => migrate(t.db, dir));
    assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='a'").get() as { n: number }).n, 0);
    assert.equal(currentVersion(t.db), 4, '실패한 005 는 기록되지 않는다');
  } finally { t.cleanup(); rmSync(dir, { recursive: true, force: true }); }
});
