// 통합: POST /api/c/:cid/pf-command — 서버 터널 없이 명령 문자열·감사(port-forward)·edit 권한(U1·U2)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { registerCluster, startApp, userCookie, userCookieWithoutGrant, prepareCluster, type App } from './harness.ts';

let app: App, admin: string, viewer: string, editor: string, stranger: string, cid: string;
const call = (cookie: string, body: unknown, id = cid) => app.call('POST', `/api/c/${id}/pf-command`, { cookie, body });
const body = { kind: 'svc', ns: 'k9sweb-fx', name: 'web', local: 5432, remote: 5432 };
const rows = (): any[] => app.db.prepare("SELECT * FROM audit WHERE act = 'port-forward' ORDER BY id").all() as any[];

before(async () => {
  app = await startApp();
  admin = await app.login('admin', 'Admin-pass1!');
  cid = await registerCluster(app, admin, prepareCluster(), 'p4-pf');
  viewer = await userCookie(app, 'viewer', { [cid]: 'view' });
  editor = await userCookie(app, 'editor', { [cid]: 'edit' });
  stranger = await userCookieWithoutGrant(app, 'stranger', cid);
});
after(async () => { await app.stop(); app.cleanup(); });

test('edit 사용자: 명령 문자열을 받고 감사가 남는다 (열 때 / 복사할 때)', async () => {
  const r = await call(editor, body);
  assert.equal(r.status, 200);
  assert.equal(r.json.cmd, 'kubectl port-forward -n k9sweb-fx svc/web 5432:5432 --context p4-pf');
  const c = await call(editor, { ...body, kind: 'pods', name: 'p-0', local: 8080, remote: 80, copied: true });
  assert.equal(c.json.cmd, 'kubectl port-forward -n k9sweb-fx pod/p-0 8080:80 --context p4-pf');
  const a = rows();
  assert.equal(a.length, 2);
  assert.deepEqual({ u: a[0].u, tgt: a[0].tgt, ns: a[0].ns, cl: a[0].cl, res: a[0].res, msg: a[0].msg }, { u: 'editor', tgt: 'svc/web', ns: 'k9sweb-fx', cl: 'p4-pf', res: 'ok', msg: 'localhost:5432 → 5432' });
  assert.equal(a[1].msg, 'localhost:8080 → 80 · 명령 복사');
  assert.equal(JSON.parse(a[1].detail).copied, true);
});

test('view 사용자 403 + deny 감사, grant 없음 404, 세션 없음 401', async () => {
  const n0 = rows().length;
  const r = await call(viewer, body);
  assert.equal(r.status, 403); assert.equal(r.json.error, 'forbidden');
  const d = rows()[n0]; assert.equal(d.res, 'deny'); assert.equal(d.u, 'viewer'); assert.equal(d.msg, '보기 권한만');
  assert.equal((await call(stranger, body)).status, 404);
  assert.equal((await app.call('POST', `/api/c/${cid}/pf-command`, { body })).status, 401);
});

test('입력 검증: 포트 범위·종류·이름 오류는 400 이고 감사를 남기지 않는다', async () => {
  const n0 = rows().length;
  for (const bad of [{ ...body, local: 0 }, { ...body, remote: 70000 }, { ...body, local: '80' }, { ...body, kind: 'deploy' }, { ...body, name: 'A;rm -rf' }, { ...body, ns: '' }]) {
    assert.equal((await call(admin, bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal(rows().length, n0);
});

test('서버 프록시 경로는 없다', async () => {
  for (const p of [`/api/c/${cid}/pf`, `/api/c/${cid}/r/svc/k9sweb-fx/web/pf`, `/api/c/${cid}/portforward`]) assert.equal((await app.call('POST', p, { cookie: admin, body: {} })).status, 404, p);
});
