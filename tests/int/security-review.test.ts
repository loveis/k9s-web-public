// 통합: 보안 검토 반영 — pf 입력 정리, deny 감사 속도 제한, 잘못된 퍼센트 인코딩 400, /ws 사용자당 연결 상한
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { registerCluster, startApp, userCookie, prepareCluster, until, type App } from './harness.ts';
import { DENY_AUDIT_MAX, denyAuditState } from '../../server/src/authz/perm.ts';
import { MAX_WS_PER_USER } from '../../server/src/ws/hub.ts';

let app: App, admin: string, viewer: string, cid: string;
const denyRows = (): any[] => app.db.prepare("SELECT * FROM audit WHERE res = 'deny' AND u = 'viewer' ORDER BY id").all() as any[];

before(async () => {
  app = await startApp();
  admin = await app.login('admin', 'Admin-pass1!');
  cid = await registerCluster(app, admin, prepareCluster(), 'sec-review');
  viewer = await userCookie(app, 'viewer', { [cid]: 'view' });
});
after(async () => { await app.stop(); app.cleanup(); });

test('잘못된 퍼센트 인코딩은 500 이 아니라 400', async () => {
  const a = await app.call('GET', `/api/c/${cid}/r/pods/%E0%A4%A/x`, { cookie: admin });
  assert.equal(a.status, 400);
  const b = await app.call('DELETE', `/api/c/${cid}/r/pods/default/%`, { cookie: admin, body: {} });
  assert.equal(b.status, 400);
  const c = await app.call('POST', `/api/c/${cid}/r/deploy/%zz/web/restart`, { cookie: admin, body: {} });
  assert.equal(c.status, 400);
});

test('pf-command: 검증 전 ns·name 은 deny 감사에 그대로 들어가지 않고, deny 행은 분당 상한이 있다', async () => {
  denyAuditState.dropped = 0;
  const evil = 'X'.repeat(5000) + '<script>';
  const r = await app.call('POST', `/api/c/${cid}/pf-command`, { cookie: viewer, body: { kind: 'svc', ns: evil, name: evil, local: 1, remote: 1 } });
  assert.equal(r.status, 403);
  const d = denyRows().at(-1);
  assert.equal(d.ns, ''); assert.equal(d.tgt, '');
  for (let i = 0; i < DENY_AUDIT_MAX + 5; i++) await app.call('POST', `/api/c/${cid}/pf-command`, { cookie: viewer, body: { kind: 'svc', ns: 'a', name: 'b', local: 1, remote: 1 } });
  assert.equal(denyRows().length, DENY_AUDIT_MAX);
  assert.ok(denyAuditState.dropped >= 6, `dropped=${denyAuditState.dropped}`);
});

test(`/ws: 사용자당 ${MAX_WS_PER_USER}개를 넘으면 1008 로 닫는다`, async () => {
  const open: Awaited<ReturnType<App['ws']>>[] = [];
  for (let i = 0; i < MAX_WS_PER_USER; i++) open.push(await app.ws(admin));
  const extra = await app.ws(admin);
  const code = await new Promise<number>((res) => extra.sock.on('close', (c) => res(c)));
  assert.equal(code, 1008);
  open[0]!.close();
  await until(() => open[0]!.sock.readyState === open[0]!.sock.CLOSED, 5000, 'close');
  const again = await app.ws(admin);
  await again.wait((m) => m.t === 'hello');
  for (const o of [...open.slice(1), again]) o.close();
});
