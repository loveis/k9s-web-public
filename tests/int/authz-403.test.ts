// 통합(docker-desktop): view 사용자의 모든 변경은 403 + deny 감사이고 K8s 는 그대로, grant 없음은 404 (AC-A3, AC-A5)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { registerCluster, startApp, userCookie, userCookieWithoutGrant, writableKubeconfig, type App } from './harness.ts';
import { B64, kget, objects, SECRET_PLAIN, setupNs, teardownNs } from './p3-support.ts';

const NS = 'k9sweb-p3-authz';
let node = '';
let app: App, admin: string, cid: string, viewer: string, nobody: string, editor: string;
const R = (kind: string, name: string, sub = ''): string => `/api/c/${cid}/r/${kind}/${NS}/${name}${sub}`;
const denyCount = (): number => (app.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE res='deny'").get() as { n: number }).n;

const cases = (): [string, string, string, unknown][] => [
  ['DELETE', R('cm', 'victim'), 'delete', {}],
  ['POST', R('deploy', 'web', '/scale'), 'scale', { replicas: 5 }],
  ['POST', R('deploy', 'web', '/restart'), 'restart', {}],
  ['PUT', R('cm', 'cfg', '/yaml'), 'apply', { yaml: 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: cfg\n  namespace: ' + NS + '\ndata: {k: HACK}\n' }],
  ['POST', R('cronjobs', 'cj', '/trigger'), 'trigger', {}],
  ['POST', R('cronjobs', 'cj', '/suspend'), 'suspend', {}],
  ['POST', `/api/c/${cid}/r/nodes/${node}/cordon`, 'cordon', {}],
  ['POST', R('secrets', 'creds', '/decode'), 'decode', {}],
];

before(async () => {
  node = kget('nodes').items[0].metadata.name;
  setupNs(NS, objects());
  app = await startApp();
  admin = await app.login('admin', 'Admin-pass1!');
  cid = await registerCluster(app, admin, writableKubeconfig(), 'p3-authz');
  viewer = await userCookie(app, 'viewer', { [cid]: 'view' });
  editor = await userCookie(app, 'editor', { [cid]: 'edit' });
  nobody = await userCookieWithoutGrant(app, 'nobody', cid);
});
after(async () => { await app.stop(); app.cleanup(); teardownNs(NS); });

test('view 사용자: 변경·decode 8종 모두 403 + deny 감사, 응답에 값 없음, K8s 불변', async () => {
  for (const [m, p, act, body] of cases()) {
    const before = denyCount();
    const r = await app.call(m, p, { cookie: viewer, body });
    assert.equal(r.status, 403, act);
    assert.equal(r.json.message, '보기 권한만', act);
    assert.ok(!JSON.stringify(r.json).includes(SECRET_PLAIN.pass));
    assert.equal(denyCount(), before + 1, act);
    const row = app.db.prepare("SELECT act,u,cl,res,msg FROM audit WHERE res='deny' ORDER BY id DESC LIMIT 1").get() as any;
    assert.deepEqual({ ...row }, { act, u: 'viewer', cl: 'p3-authz', res: 'deny', msg: '보기 권한만' }, act);
  }
  assert.equal(kget('-n', NS, 'deploy', 'web').spec.replicas, 1);
  assert.equal(kget('-n', NS, 'deploy', 'web').spec.template.metadata.annotations?.['kubectl.kubernetes.io/restartedAt'], undefined);
  assert.equal(kget('-n', NS, 'cm', 'cfg').data.k, 'v1');
  assert.equal(kget('-n', NS, 'cm', 'victim').data.k, 'x');
  assert.equal(kget('-n', NS, 'cronjob', 'cj').spec.suspend ?? false, false);
  assert.equal(kget('-n', NS, 'job').items.length, 0);
  assert.ok(!kget('node', node).spec.unschedulable);
  assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE res='ok' AND act IN ('delete','scale','restart','apply','trigger','suspend','cordon','decode')").get() as { n: number }).n, 0, 'ok 감사 없음');
});

test('view 사용자도 읽기(GET 상세)는 된다', async () => {
  const r = await app.call('GET', R('cm', 'cfg'), { cookie: viewer });
  assert.equal(r.status, 200); assert.ok(r.json.yaml.includes('k: v1'));
});

test('grant 없는 사용자: 변경·읽기 모두 404 이고 deny 감사를 남기지 않는다 (존재 은닉)', async () => {
  const before = denyCount();
  for (const [m, p, , body] of cases()) assert.equal((await app.call(m, p, { cookie: nobody, body })).status, 404, p);
  assert.equal((await app.call('GET', R('cm', 'cfg'), { cookie: nobody })).status, 404);
  assert.equal(denyCount(), before);
});

test('읽기 전용(ro) 클러스터: edit 사용자도 관리자도 403 "클러스터 읽기 전용"', async () => {
  app.db.prepare('UPDATE clusters SET ro = 1 WHERE id = ?').run(cid);
  try {
    for (const cookie of [editor, admin]) {
      const r = await app.call('POST', R('deploy', 'web', '/scale'), { cookie, body: { replicas: 3 } });
      assert.equal(r.status, 403); assert.equal(r.json.message, '클러스터 읽기 전용');
    }
    assert.equal(kget('-n', NS, 'deploy', 'web').spec.replicas, 1);
  } finally { app.db.prepare('UPDATE clusters SET ro = 0 WHERE id = ?').run(cid); }
});

test('edit 사용자는 변경할 수 있다 (같은 요청이 200)', async () => {
  const r = await app.call('POST', R('deploy', 'web', '/scale'), { cookie: editor, body: { replicas: 2 } });
  assert.equal(r.status, 200);
  assert.equal(kget('-n', NS, 'deploy', 'web').spec.replicas, 2);
  const dec = await app.call('POST', R('secrets', 'creds', '/decode'), { cookie: editor, body: {} });
  assert.equal(dec.json.data.user.value, SECRET_PLAIN.user); void B64;
});

test('edit 사용자: pods·deploy·cm 밖의 YAML 적용은 403 admin_only 이고 K8s 는 그대로', async () => {
  const y = 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: creds\n  namespace: ' + NS + '\nstringData: {user: HACK}\n';
  const r = await app.call('PUT', R('secrets', 'creds', '/yaml'), { cookie: editor, body: { yaml: y } });
  assert.equal(r.status, 403); assert.equal(r.json.error, 'admin_only');
  assert.equal(kget('-n', NS, 'secret', 'creds').data.user, B64(SECRET_PLAIN.user));
});

test('일반 사용자는 감사 조회·CSV 를 못 한다 (403), 비로그인은 401', async () => {
  for (const cookie of [viewer, editor]) {
    assert.equal((await app.call('GET', '/api/audit', { cookie })).status, 403);
    assert.equal((await app.call('GET', '/api/audit/1', { cookie })).status, 403);
    assert.equal((await app.call('GET', '/api/audit.csv', { cookie })).status, 403);
  }
  assert.equal((await app.call('GET', '/api/audit')).status, 401);
});
