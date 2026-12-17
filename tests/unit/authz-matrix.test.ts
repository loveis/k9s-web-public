// 권한 매트릭스: (관리자·일반) × (grant 없음·view·edit) × (ro 0·1) × 모든 변경 작업 (AC-A3, AC-A5)
import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeCluster, EDIT_ACTIONS } from '../../server/src/authz/perm.ts';
import { ACTION_KINDS } from '../../server/src/k8s/actions.ts';
import { addUser, tempDb } from './helpers.ts';

const ACTIONS = ['delete', 'scale', 'restart', 'apply', 'trigger', 'suspend', 'cordon', 'decode', 'exec', 'port-forward'];

test('작업 집합은 EDIT_ACTIONS 에 모두 있고 actions.ts 의 작업과 맞는다', () => {
  for (const a of ACTIONS) assert.ok(EDIT_ACTIONS.has(a), a);
  for (const a of Object.keys(ACTION_KINDS)) assert.ok(EDIT_ACTIONS.has(a), a);
});

test('모든 조합의 결과 (상태 코드와 deny 감사 행 수)', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'adm', 'x', { role: 'admin' }); await addUser(t.db, 'u', 'x');
    t.db.prepare("INSERT INTO clusters (id,name,env,kubeconfig_enc,ro,created_at) VALUES ('rw','rw','dev','x',0,1),('ro','ro','dev','x',1,1)").run();
    for (const grant of ['none', 'view', 'edit'] as const) {
      t.db.prepare('DELETE FROM grants').run();
      if (grant !== 'none') t.db.prepare('INSERT INTO grants VALUES (?,?,?),(?,?,?)').run('u', 'rw', grant, 'u', 'ro', grant);
      for (const [who, role] of [['u', 'user'], ['adm', 'admin']] as const) for (const cid of ['rw', 'ro']) for (const action of [...ACTIONS, null]) {
        const before = (t.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE res='deny'").get() as { n: number }).n;
        const r = authorizeCluster(t.db, { id: who, role }, cid, action, { tgt: 'pod/x', protectedNs: [] });
        const denies = (t.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE res='deny'").get() as { n: number }).n - before;
        const level = role === 'admin' ? 'edit' : grant;
        const eff = level === 'none' ? null : cid === 'ro' ? 'view' : level;
        const label = `${who}/${grant}/${cid}/${action}`;
        if (eff === null) { assert.deepEqual(r.ok ? 0 : r.status, 404, label); assert.equal(denies, 0, label); }
        else if (action && eff === 'view') {
          assert.deepEqual(r.ok ? 0 : r.status, 403, label); assert.equal(denies, 1, label);
          const row = t.db.prepare("SELECT act,u,msg FROM audit WHERE res='deny' ORDER BY id DESC LIMIT 1").get() as { act: string; u: string; msg: string };
          assert.deepEqual(row, { act: action, u: who, msg: cid === 'ro' ? '클러스터 읽기 전용' : '보기 권한만' }, label);
        } else { assert.equal(r.ok, true, label); assert.equal(denies, 0, label); }
      }
    }
  } finally { t.cleanup(); }
});
