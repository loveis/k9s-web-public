// nVisible 서버판: 규칙의 받는 사람 + 사용자의 클러스터 권한 + 개인 끄기(mute)
import test from 'node:test';
import assert from 'node:assert/strict';
import { isVisible, makeVisibility, type VisEnv, type VisNotif, type VisUser } from '../../server/src/notify/visible.ts';
import { seedNotify } from '../../server/src/notify/engine.ts';
import { savePolicy } from '../../server/src/notify/policy.ts';
import { DEFAULT_POLICY } from '../../shared/rules.js';
import { addCluster, addUser, tempDb } from './helpers.ts';

const n = (o: Partial<VisNotif> = {}): VisNotif => ({ rule: 'crash', sev: 'high', t: 1000, cl: 'c1', actor: '', ...o });
const user = (o: Partial<VisUser> = {}): VisUser => ({ id: 'kim', role: 'user', mute: {}, ...o });
const env = (o: Partial<VisEnv> = {}): VisEnv => ({ to: 'perm', self: true, level: () => 'view', clusterExists: () => true, ...o });

test('perm: 그 클러스터 권한이 있으면 보이고 없으면 안 보인다', () => {
  assert.equal(isVisible(n(), user(), env()), true);
  assert.equal(isVisible(n(), user(), env({ level: () => null })), false);
});

test('edit: 읽기·쓰기 권한자에게만 (읽기 전용 클러스터의 유효 권한 view 는 제외)', () => {
  assert.equal(isVisible(n(), user(), env({ to: 'edit', level: () => 'edit' })), true);
  assert.equal(isVisible(n(), user(), env({ to: 'edit', level: () => 'view' })), false);
});

test('admin: 관리자만, actor: 작업한 사람만', () => {
  assert.equal(isVisible(n(), user({ role: 'admin' }), env({ to: 'admin' })), true);
  assert.equal(isVisible(n(), user(), env({ to: 'admin', level: () => 'edit' })), false);
  assert.equal(isVisible(n({ actor: 'kim' }), user(), env({ to: 'actor' })), true);
  assert.equal(isVisible(n({ actor: 'lee' }), user({ role: 'admin' }), env({ to: 'actor' })), false);
});

test('클러스터가 없는 알림은 관리자에게만', () => {
  assert.equal(isVisible(n({ cl: '' }), user(), env({ clusterExists: () => false })), false);
  assert.equal(isVisible(n({ cl: '' }), user({ role: 'admin' }), env({ clusterExists: () => false })), true);
});

test('mute: 낮음·보통은 끈 시각 이후 알림만 숨기고, 높음과 self=false 는 영향 없음', () => {
  const u = user({ mute: { crash: 500 } });
  assert.equal(isVisible(n({ sev: 'mid', t: 1000 }), u, env()), false, '끈 뒤 알림');
  assert.equal(isVisible(n({ sev: 'mid', t: 400 }), u, env()), true, '끄기 전 알림은 그대로');
  assert.equal(isVisible(n({ sev: 'high', t: 1000 }), u, env()), true, '높음은 끌 수 없음');
  assert.equal(isVisible(n({ sev: 'mid', t: 1000 }), u, env({ self: false })), true, '관리자가 개인 설정을 막음');
});

test('makeVisibility: DB 의 grant·ro·규칙 받는 사람·정책을 읽는다', async () => {
  const t = tempDb();
  try {
    seedNotify(t.db);
    addCluster(t.db, 'c1'); addCluster(t.db, 'c2');
    t.db.prepare('UPDATE clusters SET ro = 1 WHERE id = ?').run('c2');
    await addUser(t.db, 'admin', 'x', { role: 'admin' }); await addUser(t.db, 'kim', 'x'); await addUser(t.db, 'nogrant', 'x');
    t.db.prepare("INSERT INTO grants VALUES ('kim','c1','edit'), ('kim','c2','edit')").run();
    const vis = makeVisibility(t.db);
    const kim = { id: 'kim', role: 'user' as const }, admin = { id: 'admin', role: 'admin' as const }, ng = { id: 'nogrant', role: 'user' as const };
    assert.equal(vis(n(), kim), true);
    assert.equal(vis(n(), ng), false, 'grant 없음');
    assert.equal(vis(n(), admin), true);
    assert.equal(vis(n({ rule: 'lfail', cl: '' }), kim), false, '관리자만 받는 규칙');
    assert.equal(vis(n({ rule: 'lfail', cl: '' }), admin), true);
    assert.equal(vis(n({ rule: 'mine', actor: 'kim' }), kim), true);
    t.db.prepare("UPDATE notify_rules SET recipients = 'edit' WHERE id = 'crash'").run();
    assert.equal(vis(n({ cl: 'c1' }), kim), true, 'edit grant');
    assert.equal(vis(n({ cl: 'c2' }), kim), false, 'ro 클러스터는 유효 권한 view');
    assert.equal(vis(n({ rule: 'nope' }), admin), false, '모르는 규칙');
    t.db.prepare("UPDATE users SET mute = ? WHERE id = 'kim'").run(JSON.stringify({ mem: 500 }));
    t.db.prepare("UPDATE notify_rules SET recipients = 'perm' WHERE id = 'mem'").run();
    assert.equal(vis(n({ rule: 'mem', sev: 'mid', t: 900 }), kim), false);
    savePolicy(t.db, { ...DEFAULT_POLICY, self: false });
    assert.equal(vis(n({ rule: 'mem', sev: 'mid', t: 900 }), kim), true);
  } finally { t.cleanup(); }
});
