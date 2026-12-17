// 통합(docker-desktop): /ws/exec — echo 왕복·resize, 거절(view 403·tmp 409·Origin·grant), 감사 3행(open/cmd/close)과 가림, 운영 알림
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { registerCluster, startApp, until, userCookie, userCookieWithoutGrant, writableKubeconfig, type App } from './harness.ts';
import { addUser } from '../unit/helpers.ts';
import { CTN, NS, openStream, POD, setupP4 } from './p4-support.ts';
import { teardownNs } from './p3-support.ts';

let app: App, admin: string, viewer: string, stranger: string, cid: string;
const sent: any[] = [];
const q = (pod = POD): string => `/ws/exec?cid=${cid}&ns=${NS}&pod=${pod}&c=${CTN}`;
const execRows = (): any[] => (app.db.prepare("SELECT * FROM audit WHERE act = 'exec' AND res != 'deny' ORDER BY id").all() as any[]).map((r) => ({ ...r, detail: JSON.parse(r.detail ?? 'null') }));

before(async () => {
  setupP4();
  app = await startApp({ notify: { deliver: async (_t, msg) => { sent.push(msg); return { ok: true }; } } });
  admin = await app.login('admin', 'Admin-pass1!');
  cid = await registerCluster(app, admin, writableKubeconfig(), 'p4-exec');
  app.db.prepare("UPDATE clusters SET env = 'prod' WHERE id = ?").run(cid); // 운영 셸 알림 규칙을 시험한다
  viewer = await userCookie(app, 'viewer', { [cid]: 'view' });
  stranger = await userCookieWithoutGrant(app, 'stranger', cid);
});
after(async () => { await app.stop(); app.cleanup(); teardownNs(NS); });

test('echo 왕복·resize·종료: 감사는 open/cmd/close 3행이고 첫 명령의 비밀은 가려진다', async () => {
  const s = await openStream(app, q(), admin);
  await s.waitJson((m) => m.t === 'ready');
  s.sendJson({ resize: [100, 30] });
  s.send('echo token=SuperSecret99 ok\r');
  await s.waitText(/token=SuperSecret99 ok/);
  s.send('echo hello-$((6*7))\r');
  await s.waitText(/\r?\nhello-42\r?\n/);
  s.send('stty size\r');
  await s.waitText(/\r?\n30 100\r?\n/);
  s.send('exit\r');
  await s.closed;

  await until(() => execRows().length === 3, 10_000, '감사 3행');
  const r = execRows();
  assert.equal(r.length, 3, JSON.stringify(r.map((x) => x.msg)));
  assert.deepEqual(r.map((x) => x.detail.phase), ['open', 'cmd', 'close']);
  for (const x of r) assert.deepEqual({ act: x.act, u: x.u, tgt: x.tgt, ns: x.ns, cl: x.cl, res: x.res }, { act: 'exec', u: 'admin', tgt: `pod/${POD}`, ns: NS, cl: 'p4-exec', res: 'ok' });
  assert.equal(r[0].msg, `세션 시작 · ${CTN}`);
  assert.equal(r[1].msg, 'echo token=*** ok');
  assert.match(r[2].msg, /^세션 종료 · \d+초$/);
  assert.equal(r[2].detail.cmd, true);
  assert.ok(!JSON.stringify(r).includes('SuperSecret99'), '비밀이 감사에 남지 않는다');
});

test('운영 클러스터 exec 는 알림 1건(첫 명령 본문)만 만든다', async () => {
  await app.engine!.idle();
  const items = (await app.call('GET', '/api/inbox', { cookie: admin })).json.items.filter((n: any) => n.rule === 'secret');
  assert.equal(items.length, 1, JSON.stringify(items.map((n: any) => n.body)));
  assert.match(items[0].body, /admin 가 운영 파드 pod\/talker 에서 셸 실행: echo token=\*\*\* ok/);
  assert.equal(items[0].cnt, 1);
});

test('명령 없이 닫으면 close 행에서 "(명령 없음)" 알림', async () => {
  const before = execRows().length;
  const s = await openStream(app, q(), admin);
  await s.waitJson((m) => m.t === 'ready');
  s.sock.close();
  await s.closed;
  await until(() => execRows().length === before + 2, 10_000, 'open+close 행');
  const last = execRows().slice(-2);
  assert.deepEqual(last.map((x) => x.detail.phase), ['open', 'close']);
  assert.equal(last[1].detail.cmd, false);
  await app.engine!.idle();
  const items = (await app.call('GET', '/api/inbox', { cookie: admin })).json.items.filter((n: any) => n.rule === 'secret');
  assert.ok(items.some((n: any) => /\(명령 없음\)/.test(n.body)), JSON.stringify(items.map((n: any) => n.body)));
});

test('거절: view 사용자 403(+deny 감사), tmp 409, 나쁜 Origin 403, 세션 없음 401, grant 없음 404', async () => {
  const status = (p: Promise<unknown>): Promise<number> => p.then(() => 0, (e: any) => e.status);
  assert.equal(await status(openStream(app, q(), viewer)), 403);
  const deny = app.db.prepare("SELECT * FROM audit WHERE act = 'exec' AND res = 'deny' AND u = 'viewer'").get() as any;
  assert.ok(deny && deny.tgt === `pod/${POD}` && deny.msg === '보기 권한만');
  await addUser(app.db, 'tmpuser', 'Tmp-pass1!', { tmp: true });
  app.db.prepare('INSERT INTO grants VALUES (?,?,?)').run('tmpuser', cid, 'edit');
  const tmp = await app.login('tmpuser', 'Tmp-pass1!');
  assert.equal(await status(openStream(app, q(), tmp)), 409);
  assert.equal(await status(openStream(app, q(), admin, { origin: 'http://evil.example' })), 403);
  assert.equal(await status(openStream(app, q(), null)), 401);
  assert.equal(await status(openStream(app, q(), stranger)), 404);
  assert.equal(execRows().filter((x) => x.u === 'viewer' || x.u === 'tmpuser').length, 0, '거절된 연결은 open 행을 만들지 않는다');
});

test('없는 파드: {t:err} 404 와 fail 감사 1행', async () => {
  const n0 = execRows().length;
  const s = await openStream(app, q('nope'), admin);
  assert.equal((await s.waitJson((m) => m.t === 'err')).status, 404);
  await s.closed;
  const r = execRows().slice(n0);
  assert.equal(r.length, 1); assert.equal(r[0].res, 'fail'); assert.equal(r[0].detail.phase, 'open');
});
