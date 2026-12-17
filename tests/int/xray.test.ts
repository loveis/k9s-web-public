// 통합: 실제 docker-desktop(k9sweb-fx)에서 XRay 트리와 Pulses 집계, 권한(404/403), Secret 값 비노출
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { prepareCluster, registerCluster, startApp, until, userCookie, userCookieWithoutGrant, type App } from './harness.ts';

let app: App, admin: string, cid: string;
const NS = 'k9sweb-fx';
type N = { kind: string; name: string; st: string; chip: string; meta: string; ref?: any; children: N[] };
const find = (n: N, pred: (x: N) => boolean): N | undefined => (pred(n) ? n : n.children.map((c) => find(c, pred)).find(Boolean));
const xray = async (root: string, cookie = admin) => (await app.call('GET', `/api/c/${cid}/xray?root=${root}`, { cookie }));
const tree = async (root: string): Promise<N[]> => (await xray(root)).json.roots.filter((n: any) => n.ns === NS);

before(async () => {
  const kc = prepareCluster();
  app = await startApp();
  admin = await app.login('admin', 'Admin-pass1!');
  cid = await registerCluster(app, admin, kc);
});
after(async () => { await app.stop(); app.cleanup(); });

test('deploy 루트: 크래시루프는 RS·Pod·컨테이너·Secret 까지 문제 가지', async () => {
  const crash = await until(async () => {
    const t = (await tree('deploy')).find((n) => n.name === 'crashloop');
    const p = t && find(t, (x) => x.kind === 'pods');
    return p && p.st === 'bad' ? t : undefined;
  }, 90_000, 'crashloop problem branch');
  assert.equal(crash.st, 'bad');
  const rs = crash.children.find((c) => c.kind === 'rs')!;
  assert.ok(rs, 'RS 가 ownerRefs 로 연결됨'); assert.equal(rs.st, 'bad');
  const pod = rs.children[0]!;
  assert.ok(pod.name.startsWith(rs.name + '-'), pod.name);
  assert.ok(['CrashLoopBackOff', 'Error'].includes(pod.chip), pod.chip);
  assert.equal(pod.children.find((c) => c.kind === 'container')!.st, 'bad');
  const sec = pod.children.find((c) => c.kind === 'secrets')!;
  assert.equal(sec.name, 'tls-expiring'); assert.equal(sec.meta, 'kubernetes.io/tls'); assert.equal(sec.st, 'ok');
  assert.deepEqual(pod.children.find((c) => c.kind === 'sa')!.name, 'default');
  assert.deepEqual(sec.ref, { kind: 'secrets', ns: NS, name: 'tls-expiring' });
});

test('정상 deploy 는 ok 이고 Service·Ingress 가 붙는다', async () => {
  const sc = (await tree('deploy')).find((n) => n.name === 'scalable')!;
  assert.equal(sc.st, 'ok'); assert.equal(sc.chip, '1/1');
  const svc = sc.children.find((c) => c.kind === 'svc')!;
  assert.equal(svc.name, 'scalable');
  const ing = svc.children.find((c) => c.kind === 'ing')!;
  assert.match(ing.meta, /http · .*→ scalable:80/); assert.equal(ing.name, 'scalable.k9sweb.test');
});

test('svc 루트: 파드가 없는 셀렉터는 bad, 맞는 Service 는 파드를 가진다', async () => {
  const svcs = await tree('svc');
  const ghost = svcs.find((n) => n.name === 'ghost')!;
  assert.equal(ghost.st, 'bad'); assert.match(ghost.meta, /endpoints 0/);
  const sc = svcs.find((n) => n.name === 'scalable')!;
  assert.equal(sc.st, 'ok'); assert.ok(sc.children.some((c) => c.kind === 'pods'));
});

test('cronjobs 루트: 중지된 nightly, 잘못된 root 는 400', async () => {
  const cj = (await tree('cronjobs')).find((n) => n.name === 'nightly')!;
  assert.equal(cj.st, 'wait'); assert.equal(cj.chip, 'Suspended');
  assert.equal((await xray('bogus')).status, 400);
});

test('응답 어디에도 Secret 값이 없다', async () => {
  assert.ok(!JSON.stringify((await xray('deploy')).json).includes('LS0tLS1CRUdJTi'));
});

test('권한: 할당 없음은 404, view 사용자는 읽을 수 있다, 로그인 없으면 401', async () => {
  assert.equal((await xray('deploy', await userCookieWithoutGrant(app, 'nogrant', cid))).status, 404);
  assert.equal((await xray('deploy', await userCookie(app, 'viewer', { [cid]: 'view' }))).status, 200);
  assert.equal((await app.call('GET', `/api/c/${cid}/xray?root=deploy`)).status, 401);
});

test('pulses: metrics-server 없이는 사용량 null, 상태 개수와 이벤트는 있다', async () => {
  const j = (await until(async () => {
    const r = await app.call('GET', `/api/c/${cid}/pulses?ns=${NS}`, { cookie: admin });
    return r.json.pods?.bad.length >= 1 && r.json;
  }, 90_000, 'pulses bad pods')) as any;
  assert.equal(j.ns, NS);
  if (!j.metrics) { assert.equal(j.usage.cpu, null); assert.equal(j.usage.mem, null); assert.equal(j.nodes.list[0].cpuPct, null); }
  else assert.ok(j.usage.cpu.cap > 0);
  assert.ok(j.pods.total >= 5); assert.ok(j.pods.byStatus.Running >= 1);
  assert.ok(j.workloads.total >= 4); assert.ok(j.workloads.ready < j.workloads.total);
  assert.ok(j.nodes.total >= 1 && j.nodes.ready >= 1);
  assert.ok(j.events.byType.Warning >= 1 || j.events.byType.Normal >= 1);
  assert.deepEqual(j.namespaces.map((n: any) => n.n), [NS]);
  assert.equal((await app.call('GET', `/api/c/${cid}/pulses?ns=bad_ns`, { cookie: admin })).status, 400);
});
