// 감사 불변 트리거의 RAISE 문구와 보존 경계 단위 테스트 (AC-L3)
import test from 'node:test';
import assert from 'node:assert/strict';
import { AUDIT_RETENTION_DAYS } from '../../server/src/constants.ts';
import { tempDb } from './helpers.ts';

const DAY = 86_400_000;

test('UPDATE 는 항상 audit is append-only', () => {
  const t = tempDb();
  try {
    const ins = t.db.prepare("INSERT INTO audit (t,act,res) VALUES (?, 'login', 'ok')");
    const fresh = Number(ins.run(Date.now()).lastInsertRowid);
    const old = Number(ins.run(Date.now() - (AUDIT_RETENTION_DAYS + 1) * DAY).lastInsertRowid);
    for (const id of [fresh, old]) assert.throws(() => t.db.prepare("UPDATE audit SET msg='x' WHERE id=?").run(id), /audit is append-only/);
    assert.throws(() => t.db.prepare("UPDATE audit SET res='ok'").run(), /audit is append-only/);
  } finally { t.cleanup(); }
});

test('새 행 DELETE 는 audit retention: row too new, 366일 전 행은 지워진다', () => {
  const t = tempDb();
  try {
    const ins = t.db.prepare("INSERT INTO audit (t,act,res) VALUES (?, 'login', 'ok')");
    const fresh = Number(ins.run(Date.now()).lastInsertRowid);
    const edge = Number(ins.run(Date.now() - (AUDIT_RETENTION_DAYS - 1) * DAY).lastInsertRowid);
    const old = Number(ins.run(Date.now() - (AUDIT_RETENTION_DAYS + 1) * DAY).lastInsertRowid);
    assert.throws(() => t.db.prepare('DELETE FROM audit WHERE id=?').run(fresh), /audit retention: row too new/);
    assert.throws(() => t.db.prepare('DELETE FROM audit WHERE id=?').run(edge), /audit retention: row too new/);
    assert.throws(() => t.db.prepare('DELETE FROM audit').run(), /audit retention: row too new/);
    assert.equal(t.db.prepare('DELETE FROM audit WHERE id=?').run(old).changes, 1);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS n FROM audit').get() as { n: number }).n, 2);
  } finally { t.cleanup(); }
});

test('트리거는 보존 일수 상수로 만들어진다 (치환 자리 {{…}} 가 남지 않음)', () => {
  const t = tempDb();
  try {
    const sql = (t.db.prepare("SELECT sql FROM sqlite_master WHERE name='audit_no_early_delete'").get() as { sql: string }).sql;
    assert.ok(sql.includes(`- ${AUDIT_RETENTION_DAYS} *`) && !sql.includes('{{'));
    assert.ok(sql.includes('audit retention: row too new'));
  } finally { t.cleanup(); }
});

test('라우트 표면: 감사에는 GET 외 경로가 없다', async () => {
  const { handleAudit } = await import('../../server/src/api/audit.ts');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    let status = 0;
    const c: any = { method, path: '/api/audit', url: new URL('http://x/api/audit'), db: null, res: {}, auth: { user: { role: 'admin' } } };
    c.res = { writeHead: (s: number) => { status = s; }, end: () => undefined };
    assert.equal(await handleAudit(c), true);
    assert.equal(status, 405, method);
  }
});
