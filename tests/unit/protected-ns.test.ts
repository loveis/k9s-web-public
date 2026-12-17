// 보호된 네임스페이스 매트릭스: 작업 × (admin·edit·view) × (보호·비보호), 설정 파싱, deny 감사
import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeCluster, PROTECTED_ACTIONS, PROTECTED_NS_MESSAGE } from '../../server/src/authz/perm.ts';
import { loadConfig, parseProtectedNs } from '../../server/src/config.ts';
import { addUser, tempDb } from './helpers.ts';

const ACTIONS = ['delete', 'scale', 'restart', 'apply', 'trigger', 'suspend', 'cordon', 'decode', 'exec', 'port-forward'];
const PROTECTED = ['k9sweb', 'kube-system'];

test('보호 작업 집합은 exec decode apply delete port-forward', () => {
  assert.deepEqual([...PROTECTED_ACTIONS].sort(), ['apply', 'decode', 'delete', 'exec', 'port-forward']);
});

test('작업 × 역할 × 보호 여부 매트릭스 (403 protected_namespace + deny 감사 1행)', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'adm', 'x', { role: 'admin' }); await addUser(t.db, 'ed', 'x'); await addUser(t.db, 'vw', 'x');
    t.db.prepare("INSERT INTO clusters (id,name,env,kubeconfig_enc,ro,created_at) VALUES ('c','c','dev','x',0,1)").run();
    t.db.prepare('INSERT INTO grants VALUES (?,?,?),(?,?,?)').run('ed', 'c', 'edit', 'vw', 'c', 'view');
    const who = [['adm', 'admin'], ['ed', 'user'], ['vw', 'user']] as const;
    for (const [id, role] of who) for (const ns of ['k9sweb', 'kube-system', 'dev']) for (const action of [...ACTIONS, null]) {
      const label = `${id}/${ns}/${action}`;
      const before = (t.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE res='deny'").get() as { n: number }).n;
      const r = authorizeCluster(t.db, { id, role }, 'c', action, { ns, tgt: 'pod/x', protectedNs: PROTECTED });
      const rows = t.db.prepare("SELECT act,msg FROM audit WHERE res='deny' ORDER BY id DESC LIMIT 1").get() as { act: string; msg: string } | undefined;
      const denies = (t.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE res='deny'").get() as { n: number }).n - before;
      const prot = PROTECTED.includes(ns) && !!action && PROTECTED_ACTIONS.has(action);
      if (id === 'vw' && action) { // view 는 보호와 상관없이 기존 규칙으로 403
        assert.equal(r.ok ? 0 : r.status, 403, label); assert.equal(r.ok ? '' : r.error, 'forbidden', label);
      } else if (prot) {
        assert.equal(r.ok, false, label);
        if (!r.ok) { assert.equal(r.status, 403, label); assert.equal(r.error, 'protected_namespace', label); assert.equal(r.message, PROTECTED_NS_MESSAGE, label); }
        assert.equal(denies, 1, label); assert.deepEqual(rows, { act: action, msg: PROTECTED_NS_MESSAGE }, label);
      } else { assert.equal(r.ok, true, label); assert.equal(denies, 0, label); }
    }
  } finally { t.cleanup(); }
});

test('읽기(action=null)는 보호 네임스페이스에서도 통과, protectedNs 가 없으면 검사 안 함', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'adm', 'x', { role: 'admin' });
    t.db.prepare("INSERT INTO clusters (id,name,env,kubeconfig_enc,ro,created_at) VALUES ('c','c','dev','x',0,1)").run();
    assert.equal(authorizeCluster(t.db, { id: 'adm', role: 'admin' }, 'c', null, { ns: 'kube-system', protectedNs: PROTECTED }).ok, true);
    assert.equal(authorizeCluster(t.db, { id: 'adm', role: 'admin' }, 'c', 'exec', { ns: 'kube-system', protectedNs: [] }).ok, true);
  } finally { t.cleanup(); }
});

test('K9SWEB_PROTECTED_NS 파싱: 쉼표 목록, 공백 제거, 미설정이면 kube-system', () => {
  assert.deepEqual(parseProtectedNs(undefined), ['kube-system']);
  assert.deepEqual(parseProtectedNs(''), ['kube-system']);
  assert.deepEqual(parseProtectedNs(' k9sweb , kube-system,,k9sweb'), ['k9sweb', 'kube-system']);
  assert.deepEqual(loadConfig({ K9SWEB_PROTECTED_NS: 'a,b' }).protectedNs, ['a', 'b']);
  assert.deepEqual(loadConfig({}).protectedNs, ['kube-system']);
});

/* ---- 새 라우트가 보호 검사를 건너뛰지 못하게 하는 가드 ---- */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { EDIT_ACTIONS } from '../../server/src/authz/perm.ts';
import { ACTION_KINDS } from '../../server/src/k8s/actions.ts';

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.ts') ? [join(d, f)] : []));

test('가드: server/src 의 모든 authorizeCluster 호출이 protectedNs 를 넘긴다', () => {
  const calls: string[] = [];
  for (const f of walk('server/src')) {
    if (f.replaceAll('\\', '/').endsWith('authz/perm.ts')) continue;
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/authorizeCluster\(/g)) {
      const stmt = src.slice(m.index, src.indexOf(';', m.index));
      calls.push(`${f}: ${/protectedNs/.test(stmt)}`);
      assert.match(stmt, /protectedNs/, `${f} 의 authorizeCluster 호출에 protectedNs 가 없다: ${stmt.slice(0, 120)}`);
    }
  }
  assert.ok(calls.length >= 8, `호출 지점을 찾지 못했다 (${calls.length})`);
});

test('가드: 편집 작업(EDIT_ACTIONS)마다 보호 여부를 명시하고, 보호 ns 에서 admin 도 막힌다', async () => {
  // 새 편집 작업을 만들면 이 두 집합 중 하나에 넣어야 시험이 통과한다 (의도적으로 결정하게 한다)
  const NOT_PROTECTED = new Set(['scale', 'restart', 'edit', 'trigger', 'suspend', 'cordon']);
  for (const a of EDIT_ACTIONS) assert.ok(PROTECTED_ACTIONS.has(a) || NOT_PROTECTED.has(a), `${a}: 보호 여부가 정해지지 않았다`);
  for (const a of PROTECTED_ACTIONS) assert.ok(EDIT_ACTIONS.has(a), `${a} 는 EDIT_ACTIONS 에 있어야 한다`);
  for (const a of Object.keys(ACTION_KINDS)) assert.ok(EDIT_ACTIONS.has(a), `변경 라우트 ${a} 가 EDIT_ACTIONS 에 없다`);
  const t = tempDb();
  try {
    await addUser(t.db, 'adm', 'x', { role: 'admin' });
    t.db.prepare("INSERT INTO clusters (id,name,env,kubeconfig_enc,ro,created_at) VALUES ('c','c','dev','x',0,1)").run();
    for (const a of EDIT_ACTIONS) {
      const r = authorizeCluster(t.db, { id: 'adm', role: 'admin' }, 'c', a, { ns: 'kube-system', tgt: 'x', protectedNs: PROTECTED });
      assert.equal(r.ok, !PROTECTED_ACTIONS.has(a), a);
    }
  } finally { t.cleanup(); }
});
