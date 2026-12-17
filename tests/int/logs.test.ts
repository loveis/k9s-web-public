// 통합(docker-desktop): /ws/logs — tail·follow 로 새 줄 수신, previous, 권한·Origin·tmp 거절, 클라이언트가 닫으면 중단
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { registerCluster, startApp, userCookie, userCookieWithoutGrant, writableKubeconfig, type App } from './harness.ts';
import { addUser } from '../unit/helpers.ts';
import { CTN, NS, openStream, POD, setupP4 } from './p4-support.ts';
import { teardownNs } from './p3-support.ts';

let app: App, admin: string, viewer: string, stranger: string, cid: string;
const q = (extra = ''): string => `/ws/logs?cid=${cid}&ns=${NS}&pod=${POD}&c=${CTN}${extra}`;
const lines = (s: { json: any[] }): string[] => s.json.filter((m) => m.t === 'lines').flatMap((m) => m.lines as string[]);

before(async () => {
  setupP4();
  app = await startApp();
  admin = await app.login('admin', 'Admin-pass1!');
  cid = await registerCluster(app, admin, writableKubeconfig(), 'p4-logs');
  viewer = await userCookie(app, 'viewer', { [cid]: 'view' });
  stranger = await userCookieWithoutGrant(app, 'stranger', cid);
});
after(async () => { await app.stop(); app.cleanup(); teardownNs(NS); });

test('follow=0: tail 줄을 받고 end 로 끝난다 (view 권한으로 충분)', async () => {
  const s = await openStream(app, q('&tail=3'), viewer);
  await s.waitJson((m) => m.t === 'end');
  const ls = lines(s);
  assert.ok(ls.length >= 1 && ls.length <= 3, `tail=3 인데 ${ls.length}줄`);
  assert.match(ls[0]!, /^\d{4}-\d\d-\d\dT[\d:.]+Z tick \d+$/, 'K8s 타임스탬프가 앞에 붙는다');
  assert.equal(await s.closed, 1000);
});

test('follow=1: 연결한 뒤 생기는 새 줄이 계속 도착하고, 클라이언트가 닫으면 멈춘다', async () => {
  const s = await openStream(app, q('&follow=1&tail=1'), admin);
  await s.waitJson((m) => m.t === 'lines');
  const n0 = lines(s).length;
  await new Promise((r) => setTimeout(r, 3500));
  assert.ok(lines(s).length >= n0 + 2, `새 줄이 와야 한다 (${n0} → ${lines(s).length})`);
  const ticks = lines(s).map((l) => Number(/tick (\d+)/.exec(l)?.[1])).filter((n) => !Number.isNaN(n));
  assert.deepEqual(ticks, [...ticks].sort((a, b) => a - b), '순서 유지');
  s.sock.close();
  assert.equal(await s.closed, 1005);
});

test('previous: 재시작 이력이 없는 컨테이너는 K8s 오류를 {t:err} 로 전달한다', async () => {
  const s = await openStream(app, q('&previous=1'), admin);
  const e = await s.waitJson((m) => m.t === 'err');
  assert.equal(e.status, 400);
  assert.match(e.message, /previous terminated container|not found/i);
});

test('없는 파드는 404 {t:err}', async () => {
  const s = await openStream(app, `/ws/logs?cid=${cid}&ns=${NS}&pod=nope&c=x`, admin);
  assert.equal((await s.waitJson((m) => m.t === 'err')).status, 404);
});

test('거절: 세션 없음 401, 나쁜 Origin 403, 임시 비밀번호 409, grant 없음 404, 잘못된 이름 400', async () => {
  const status = (p: Promise<unknown>): Promise<number> => p.then(() => 0, (e: any) => e.status);
  assert.equal(await status(openStream(app, q(), null)), 401);
  assert.equal(await status(openStream(app, q(), admin, { origin: 'http://evil.example' })), 403);
  await addUser(app.db, 'tmpuser', 'Tmp-pass1!', { tmp: true });
  app.db.prepare('INSERT INTO grants VALUES (?,?,?)').run('tmpuser', cid, 'view');
  const tmp = (await app.login('tmpuser', 'Tmp-pass1!'));
  assert.equal(await status(openStream(app, q(), tmp)), 409);
  assert.equal(await status(openStream(app, q(), stranger)), 404);
  assert.equal(await status(openStream(app, `/ws/logs?cid=${cid}&ns=Bad_NS&pod=${POD}`, admin)), 400);
});
