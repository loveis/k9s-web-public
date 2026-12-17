// 통합: kubeconfig context 미리보기·연결 시험·등록·수정·삭제, 사용자·grant 관리, DB 에 평문 kubeconfig 가 없는지 확인
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareCluster, registerCluster, startApp, tokenOf, userCookie, userCookieWithoutGrant, type App } from './harness.ts';

let app: App, kc: string, token: string, admin: string, cid: string;

before(async () => {
  kc = prepareCluster(); token = tokenOf(kc);
  app = await startApp();
  admin = await app.login('admin', 'Admin-pass1!');
});
after(() => { app.cleanup(); });

test('contexts 미리보기는 아무것도 저장하지 않는다. 악성 kubeconfig 는 필드 경로와 함께 400', async () => {
  const r = await app.call('POST', '/api/kubeconfig/contexts', { cookie: admin, body: { kubeconfig: kc } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.contexts.map((c: any) => [c.name, c.ok]), [['k9sweb-e2e', true]]);
  assert.ok(!JSON.stringify(r.json).includes(token), '토큰이 응답에 없어야 한다');
  assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM clusters').get() as any).n, 0);
  const evil = kc.replace(/token: .*/, 'exec:\n      command: /bin/sh');
  const bad = await app.call('POST', '/api/clusters/test', { cookie: admin, body: { kubeconfig: evil } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, 'kubeconfig_rejected');
  assert.match(bad.json.field, /user\.exec/);
  const add = await app.call('POST', '/api/clusters', { cookie: admin, body: { name: 'evil', env: 'dev', kubeconfig: evil } });
  assert.equal(add.status, 400);
  const a = app.db.prepare("SELECT res FROM audit WHERE act='cluster-add' AND tgt='evil'").get() as any;
  assert.equal(a.res, 'fail', '거부도 감사에 남는다');
});

test('저장 전 연결 시험은 실제 /version 을 호출한다', async () => {
  const r = await app.call('POST', '/api/clusters/test', { cookie: admin, body: { kubeconfig: kc } });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.match(r.json.version, /^v1\./);
});

test('등록: 201, 상태 ok, 응답·목록 어디에도 kubeconfig/토큰이 없다', async () => {
  const r = await app.call('POST', '/api/clusters', { cookie: admin, body: { name: 'docker-desktop-it', env: 'local', desc: '통합', kubeconfig: kc, context: 'k9sweb-e2e' } });
  assert.equal(r.status, 201);
  cid = r.json.cluster.id;
  assert.equal(r.json.cluster.status, 'ok');
  assert.equal(r.json.cluster.def, true, '첫 클러스터는 기본');
  assert.equal(r.json.cluster.ns, 'k9sweb-fx');
  assert.match(r.json.cluster.ver, /^v1\./);
  const list = await app.call('GET', '/api/clusters', { cookie: admin });
  assert.equal(list.json.clusters.length, 1);
  assert.ok(!JSON.stringify([r.json, list.json]).includes(token));
  assert.ok(!('kubeconfig' in list.json.clusters[0]) && !('kubeconfig_enc' in list.json.clusters[0]));
  const dup = await app.call('POST', '/api/clusters', { cookie: admin, body: { name: 'docker-desktop-it', env: 'dev', kubeconfig: kc } });
  assert.equal(dup.status, 409);
  const row = app.db.prepare('SELECT * FROM clusters WHERE id=?').get(cid) as any;
  assert.equal(row.fail_streak, 0); assert.ok(row.last_ok_at); assert.equal(row.last_err, null);
  assert.match(row.kubeconfig_enc, /^v1:k1:/);
});

test('GET /api/clusters: grant 가 있는 클러스터만 (view 는 level=view, ro 면 edit 도 view)', async () => {
  const none = await userCookieWithoutGrant(app, 'nobody', cid);
  const viewer = await userCookie(app, 'viewer', { [cid]: 'view' });
  const editor = await userCookie(app, 'editor', { [cid]: 'edit' });
  assert.deepEqual((await app.call('GET', '/api/clusters', { cookie: none })).json.clusters, []);
  assert.equal((await app.call('GET', '/api/clusters', { cookie: viewer })).json.clusters[0].level, 'view');
  assert.equal((await app.call('GET', '/api/clusters', { cookie: editor })).json.clusters[0].level, 'edit');
  const ro = await app.call('PATCH', `/api/clusters/${cid}`, { cookie: admin, body: { ro: true } });
  assert.equal(ro.status, 200); assert.equal(ro.json.cluster.ro, true);
  assert.equal((await app.call('GET', '/api/clusters', { cookie: editor })).json.clusters[0].level, 'view');
  assert.equal((await app.call('GET', '/api/clusters', { cookie: admin })).json.clusters[0].level, 'view', 'ro 는 관리자도 view');
  await app.call('PATCH', `/api/clusters/${cid}`, { cookie: admin, body: { ro: false } });
});

test('일반 사용자는 관리 API 를 쓸 수 없다 (403), 인증 없으면 401', async () => {
  const viewer = await userCookie(app, 'viewer2', { [cid]: 'view' });
  assert.equal((await app.call('PATCH', `/api/clusters/${cid}`, { cookie: viewer, body: { ro: true } })).status, 403);
  assert.equal((await app.call('POST', '/api/clusters/test', { cookie: viewer, body: { kubeconfig: kc } })).status, 403);
  assert.equal((await app.call('DELETE', `/api/clusters/${cid}`, { cookie: viewer, body: { confirm: 'x' } })).status, 403);
  assert.equal((await app.call('GET', '/api/users', { cookie: viewer })).status, 403);
  assert.equal((await app.call('GET', '/api/clusters')).status, 401);
  assert.equal((await app.call('POST', `/api/clusters/${cid}/switch`, { cookie: await userCookieWithoutGrant(app, 'nobody2', cid) })).status, 404, 'grant 없으면 404');
});

test('switch 는 감사에 남고, test 는 상태를 갱신한다', async () => {
  const r = await app.call('POST', `/api/clusters/${cid}/switch`, { cookie: admin });
  assert.equal(r.status, 200);
  assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE act='switch' AND cl='docker-desktop-it'").get());
  const t = await app.call('POST', `/api/clusters/${cid}/test`, { cookie: admin });
  assert.equal(t.json.ok, true);
});

test('사용자 관리: 생성(임시 비번)·grant·초기화(세션 폐기)·중지·삭제와 감사', async () => {
  const c = await app.call('POST', '/api/users', { cookie: admin, body: { id: 'qa.park', name: '박검증', role: 'user', grants: { [cid]: 'view' } } });
  assert.equal(c.status, 201);
  const tmpPw = c.json.tempPassword as string;
  assert.ok(tmpPw.length >= 11);
  assert.equal(c.json.user.g[cid], 'view'); assert.equal(c.json.user.tmp, true);
  assert.equal((await app.call('POST', '/api/users', { cookie: admin, body: { id: 'qa.park' } })).status, 409);
  const ck = await app.login('qa.park', tmpPw);
  assert.equal((await app.call('GET', '/api/clusters', { cookie: ck })).status, 409, 'tmp 사용자는 409');
  assert.equal((await app.ws(ck).catch((e) => e.status)), 409, 'tmp 사용자 WS 는 409');
  // 초기화: 새 임시 비번, 기존 세션 폐기
  const rs = await app.call('POST', '/api/users/qa.park/reset', { cookie: admin });
  assert.equal(rs.status, 200); assert.notEqual(rs.json.tempPassword, tmpPw);
  assert.equal((await app.call('GET', '/api/me', { cookie: ck })).status, 401);
  // grant 변경: edit → none 은 행 삭제
  const e = await app.call('PUT', `/api/users/qa.park/grants/${cid}`, { cookie: admin, body: { level: 'edit' } });
  assert.equal(e.json.user.g[cid], 'edit');
  const n = await app.call('PUT', `/api/users/qa.park/grants/${cid}`, { cookie: admin, body: { level: 'none' } });
  assert.deepEqual(n.json.user.g, {});
  assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM grants WHERE user_id=?').get('qa.park') as any).n, 0);
  assert.equal((await app.call('PUT', `/api/users/qa.park/grants/${cid}`, { cookie: admin, body: { level: 'owner' } })).status, 400);
  // 중지 시 세션 폐기
  await app.call('PUT', `/api/users/qa.park/grants/${cid}`, { cookie: admin, body: { level: 'view' } });
  const ck2 = await app.login('qa.park', rs.json.tempPassword);
  assert.equal((await app.call('PATCH', '/api/users/qa.park', { cookie: admin, body: { on: false } })).status, 200);
  assert.equal((await app.call('GET', '/api/me', { cookie: ck2 })).status, 401);
  // 자기 자신·마지막 관리자 보호
  assert.equal((await app.call('PATCH', '/api/users/admin', { cookie: admin, body: { on: false } })).status, 400);
  assert.equal((await app.call('DELETE', '/api/users/admin', { cookie: admin })).status, 400);
  assert.equal((await app.call('DELETE', '/api/users/qa.park', { cookie: admin })).status, 200);
  const acts = (app.db.prepare("SELECT act FROM audit WHERE tgt='qa.park' ORDER BY id").all() as any[]).map((r) => r.act);
  for (const a of ['user-add', 'user-grant', 'user-reset', 'user-onoff', 'user-delete']) assert.ok(acts.includes(a), a);
  const list = await app.call('GET', '/api/users', { cookie: admin });
  assert.ok(!JSON.stringify(list.json).includes('pw_hash') && !JSON.stringify(list.json).includes('argon2'));
});

test('삭제는 이름 확인이 필요하고, 삭제하면 grant 도 사라진다', async () => {
  assert.equal((await app.call('DELETE', `/api/clusters/${cid}`, { cookie: admin, body: { confirm: 'wrong' } })).status, 400);
  assert.equal((await app.call('DELETE', `/api/clusters/${cid}`, { cookie: admin, body: {} })).status, 400);
  const d = await app.call('DELETE', `/api/clusters/${cid}`, { cookie: admin, body: { confirm: 'docker-desktop-it' } });
  assert.equal(d.status, 200);
  assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM clusters').get() as any).n, 0);
  assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM grants').get() as any).n, 0);
  const acts = (app.db.prepare("SELECT act FROM audit WHERE act LIKE 'cluster-%'").all() as any[]).map((r) => r.act);
  for (const a of ['cluster-add', 'cluster-ro', 'cluster-delete']) assert.ok(acts.includes(a), a);
});

test('AC-S2: 서버를 멈춘 뒤 DB 파일 바이트에 평문 토큰·키·인증서가 없다', async () => {
  // 삭제 테스트가 이미 클러스터를 지웠으므로 다시 등록해 암호문이 DB 에 들어 있는 상태로 검사한다.
  const id = await registerCluster(app, admin, kc, 'plain-check');
  assert.ok(id);
  await app.stop();   // db.close() 로 WAL 을 체크포인트하고 EXCLUSIVE 잠금을 놓는다
  const files = readdirSync(app.dir).map((f) => join(app.dir, f));
  assert.ok(files.some((f) => f.endsWith('.db')));
  const bytes = files.map((f) => readFileSync(f)).reduce((a, b) => Buffer.concat([a, b]));
  const caData = /certificate-authority-data: (\S+)/.exec(kc)![1]!;
  for (const needle of [token, caData.slice(0, 60), 'BEGIN CERTIFICATE', 'PRIVATE KEY', 'client-key-data', 'eyJhbGciOi']) {
    assert.ok(!bytes.includes(Buffer.from(needle)), `DB 에 평문 '${needle.slice(0, 20)}…' 가 있다`);
  }
  assert.ok(bytes.includes(Buffer.from('v1:k1:')), '암호문은 들어 있어야 한다');
});
