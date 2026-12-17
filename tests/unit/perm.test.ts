// 권한 판정 단위 테스트: min(grant, ro), grant 없으면 404, view 로 변경하면 403 + deny 감사
import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeCluster, effectiveLevel, EDIT_ACTIONS, grantOf, requiresEdit, roWhy } from '../../server/src/authz/perm.ts';
import { addUser, tempDb } from './helpers.ts';

const NOP = { protectedNs: [] as string[] };
test('effectiveLevel = min(grant, ro) — 디자인 perm/roWhy 와 같다', () => {
  assert.equal(effectiveLevel('edit', 0), 'edit');
  assert.equal(effectiveLevel('edit', 1), 'view');
  assert.equal(effectiveLevel('view', 0), 'view');
  assert.equal(effectiveLevel('view', 1), 'view');
  assert.equal(effectiveLevel(null, 0), null);
  assert.equal(roWhy('edit', 1), '클러스터 읽기 전용');
  assert.equal(roWhy('view', 0), '보기 권한만');
  assert.equal(roWhy('edit', 0), '');
});

test('edit 필요 작업 집합: 디자인 MUT + exec·decode·port-forward (U2)', () => {
  for (const a of ['delete', 'scale', 'restart', 'edit', 'apply', 'trigger', 'suspend', 'cordon', 'exec', 'decode', 'port-forward']) assert.ok(requiresEdit(a), a);
  for (const a of ['switch', 'logs', 'list']) assert.ok(!requiresEdit(a), a);
  assert.equal(EDIT_ACTIONS.size, 11);
});

async function fixture() {
  const t = tempDb();
  await addUser(t.db, 'adm', 'x', { role: 'admin' });
  await addUser(t.db, 'viewer', 'x'); await addUser(t.db, 'editor', 'x'); await addUser(t.db, 'nobody', 'x');
  t.db.prepare("INSERT INTO clusters (id,name,env,kubeconfig_enc,ro,created_at) VALUES ('c1','prod','prod','x',0,1),('c2','frozen','prod','x',1,1)").run();
  t.db.prepare("INSERT INTO grants VALUES ('viewer','c1','view'),('editor','c1','edit'),('editor','c2','edit')").run();
  return t;
}
const U = (id: string, role: 'admin' | 'user' = 'user') => ({ id, role });
const denyRows = (t: { db: any }) => t.db.prepare("SELECT act,u,cl,res,msg FROM audit WHERE res='deny'").all();

test('grant 없는 사용자는 404, 없는 클러스터도 404 (존재를 숨김)', async () => {
  const t = await fixture();
  try {
    const a = authorizeCluster(t.db, U('nobody'), 'c1', null, NOP);
    assert.deepEqual(a.ok ? null : [a.status, a.error], [404, 'not_found']);
    const b = authorizeCluster(t.db, U('nobody'), 'c1', 'scale', NOP);
    assert.equal(b.ok ? 0 : b.status, 404);
    assert.equal(denyRows(t).length, 0, '404 는 감사 deny 를 남기지 않는다');
    assert.equal(authorizeCluster(t.db, U('adm', 'admin'), 'zzz', null, NOP).ok, false);
  } finally { t.cleanup(); }
});

test('view 사용자: 읽기는 통과, 변경은 403 + audit deny', async () => {
  const t = await fixture();
  try {
    const r = authorizeCluster(t.db, U('viewer'), 'c1', null, NOP);
    assert.ok(r.ok && r.level === 'view');
    const d = authorizeCluster(t.db, U('viewer'), 'c1', 'scale', { ns: 'web', tgt: 'deploy/web', protectedNs: [] });
    assert.ok(!d.ok && d.status === 403);
    assert.deepEqual(denyRows(t), [{ act: 'scale', u: 'viewer', cl: 'prod', res: 'deny', msg: '보기 권한만' }]);
    for (const act of ['exec', 'decode', 'port-forward']) assert.ok(!authorizeCluster(t.db, U('viewer'), 'c1', act, NOP).ok, act);
  } finally { t.cleanup(); }
});

test('edit 사용자: 변경 통과. 그러나 ro 클러스터는 admin 도 view 로 낮아져 403', async () => {
  const t = await fixture();
  try {
    assert.ok(authorizeCluster(t.db, U('editor'), 'c1', 'delete', NOP).ok);
    const ro = authorizeCluster(t.db, U('editor'), 'c2', 'restart', NOP);
    assert.ok(!ro.ok && ro.status === 403 && ro.message === '클러스터 읽기 전용');
    const adm = authorizeCluster(t.db, U('adm', 'admin'), 'c2', 'scale', NOP);
    assert.ok(!adm.ok && adm.status === 403);
    assert.ok(authorizeCluster(t.db, U('adm', 'admin'), 'c1', 'scale', NOP).ok);
    const read = authorizeCluster(t.db, U('adm', 'admin'), 'c2', null, NOP);
    assert.ok(read.ok && read.level === 'view');
    assert.equal(grantOf(t.db, U('adm', 'admin'), 'c2'), 'edit');
  } finally { t.cleanup(); }
});

test('deny 감사 행은 사용자당 분당 DENY_AUDIT_MAX 건까지만 쓰고 넘치면 세기만 한다', async () => {
  const { DENY_AUDIT_MAX, denyAuditAllowed, denyAuditState, resetDenyAudit } = await import('../../server/src/authz/perm.ts');
  resetDenyAudit();
  const t = await fixture();
  try {
    for (let i = 0; i < DENY_AUDIT_MAX + 7; i++) authorizeCluster(t.db, U('viewer'), 'c1', 'scale', NOP);
    assert.equal(denyRows(t).length, DENY_AUDIT_MAX);
    assert.equal(denyAuditState.dropped, 7);
    assert.equal(authorizeCluster(t.db, U('viewer'), 'c1', 'scale', NOP).ok, false, '막는 것은 그대로');
    assert.ok(denyAuditAllowed('someone-else'), '다른 사용자는 별도 창');
    assert.ok(denyAuditAllowed('viewer', Date.now() + 61_000), '1분이 지나면 다시 기록');
  } finally { t.cleanup(); }
});
