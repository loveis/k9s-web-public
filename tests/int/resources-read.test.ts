// 통합: 실제 docker-desktop 에서 15종 스냅숏과 상세(describe+yaml+events), Secret 값 비노출, 404/400 경로
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { prepareCluster, registerCluster, startApp, until, userCookie, userCookieWithoutGrant, type App } from './harness.ts';

let app: App, admin: string, cid: string, viewer: string;
const NS = 'k9sweb-fx';
const rows = async (kind: string, ns = NS, cookie = admin): Promise<any[]> => (await app.call('GET', `/api/c/${cid}/r/${kind}?ns=${ns}`, { cookie })).json.rows;
const byName = (list: any[], prefix: string) => list.find((r) => r.name.startsWith(prefix));

before(async () => {
  const kc = prepareCluster();
  app = await startApp();
  admin = await app.login('admin', 'Admin-pass1!');
  cid = await registerCluster(app, admin, kc);
  viewer = await userCookie(app, 'viewer', { [cid]: 'view' });
});
after(async () => { await app.stop(); app.cleanup(); });

test('pods: 시나리오별 상태가 kubectl 식으로 정규화된다', async () => {
  const pods = await until(async () => {
    const p = await rows('pods');
    return byName(p, 'crashloop-') && byName(p, 'imagepull-') && byName(p, 'pending-') && byName(p, 'scalable-') && byName(p, 'failing-job-') && p.every((r) => r.status !== 'ContainerCreating') ? p : undefined;
  }, 60_000, 'fixture pods');
  const s = byName(pods, 'scalable-');
  assert.equal(s.status, 'Running'); assert.deepEqual(s.ready, [1, 1]);
  assert.deepEqual(s.ctn[0].req, { cpu: 10, mem: 8 }); assert.deepEqual(s.ctn[0].lim, { cpu: 50, mem: 16 });
  assert.deepEqual(s.w, { kind: 'deploy', name: 'scalable' });
  assert.equal(s.cpu, null, 'metrics-server 가 없으면 null');
  const img = byName(pods, 'imagepull-');
  assert.ok(['ImagePullBackOff', 'ErrImagePull'].includes(img.status), img.status);
  assert.equal(byName(pods, 'pending-').status, 'Pending');
  assert.ok(byName(pods, 'pending-').sched, '스케줄 실패 사유가 있다');
  const crash = await until(async () => { const c = byName(await rows('pods'), 'crashloop-'); return c.restarts >= 1 && c; }, 90_000, 'crashloop restarts');
  assert.ok(['CrashLoopBackOff', 'Error'].includes(crash.status), crash.status);
  assert.equal(crash.lastTerm.exitCode, 3);
  assert.deepEqual(crash.refs.secret, ['tls-expiring']);
  for (const p of pods) assert.equal(p.ns, NS);
});

test('workloads·jobs·cronjobs·pvc·cm·secrets·ns·nodes·events', async () => {
  const dep = byName(await rows('deploy'), 'scalable');
  assert.equal(dep.kind, 'deploy'); assert.equal(dep.rep, 1); assert.deepEqual(dep.images, ['registry.k8s.io/pause:3.10']);
  assert.ok((await rows('rs')).length >= 4);
  const job = byName(await rows('jobs'), 'failing-job');
  assert.equal(job.cond.type, 'Failed');
  const cj = byName(await rows('cronjobs'), 'nightly');
  assert.equal(cj.suspend, true); assert.equal(cj.nextRun, null);
  const pvc = byName(await rows('pvc'), 'data-claim');
  assert.ok(['Pending', 'Bound'].includes(pvc.phase)); assert.equal(pvc.req, '1Gi');
  assert.deepEqual(byName(await rows('cm'), 'app-config').keys.sort(), ['LOG_LEVEL', 'feature.flag']);
  const sec = byName(await rows('secrets'), 'tls-expiring');
  assert.deepEqual(sec.keys.map((k: any) => k.name).sort(), ['tls.crt', 'tls.key']);
  assert.equal(sec.tlsNotAfter, Date.parse('2026-12-21T15:05:00Z'));
  assert.ok(!JSON.stringify(sec).includes('LS0tLS1CRUdJTi'), 'Secret 행에 값이 없다');
  assert.ok((await rows('ns', 'all')).some((n) => n.name === NS));
  const nodes = await rows('nodes', 'all');
  assert.ok(nodes.length >= 1 && nodes[0].ready.status === 'True' && nodes[0].cap.cpu > 0);
  const ev = await rows('events');
  assert.ok(ev.some((e) => e.type === 'Warning'), 'Warning 이벤트가 있다');
  const all = await rows('pods', 'all');
  assert.ok(all.some((p) => p.ns === 'kube-system') && all.length > (await rows('pods')).length);
  assert.equal((await rows('svc', 'all')).some((s) => s.name === 'kubernetes'), true);
});

test('상세: describe + yaml + events, Secret 값·last-applied·managedFields 비노출', async () => {
  const d = await app.call('GET', `/api/c/${cid}/r/secrets/${NS}/tls-expiring`, { cookie: admin });
  assert.equal(d.status, 200);
  const text = JSON.stringify(d.json);
  for (const bad of ['LS0tLS1CRUdJTi', 'last-applied', 'managedFields', 'stringData']) assert.ok(!text.includes(bad), bad);
  assert.match(d.json.describe, /tls\.crt: \d+ bytes/);
  assert.match(d.json.yaml, /name: tls-expiring/);
  assert.ok(!/^data:/m.test(d.json.yaml));
  const pod = byName(await rows('pods'), 'imagepull-');
  const pd = await app.call('GET', `/api/c/${cid}/r/pods/${NS}/${pod.name}`, { cookie: admin });
  assert.equal(pd.status, 200);
  assert.match(pd.json.describe, /Container x:/); assert.ok(!pd.json.yaml.includes('managedFields'));
  await until(async () => (await app.call('GET', `/api/c/${cid}/r/pods/${NS}/${pod.name}`, { cookie: admin })).json.events.length > 0, 20_000, 'pod events');
  const node = await app.call('GET', `/api/c/${cid}/r/nodes/-/${nodes0()}`, { cookie: admin });
  assert.equal(node.status, 200);
  assert.equal((await app.call('GET', `/api/c/${cid}/r/pods/${NS}/nope-nope`, { cookie: admin })).status, 404);
});
const nodes0 = (): string => 'desktop-control-plane';

test('view 사용자도 읽기는 가능하다', async () => {
  const r = await app.call('GET', `/api/c/${cid}/r/deploy?ns=${NS}`, { cookie: viewer });
  assert.equal(r.status, 200); assert.ok(r.json.rows.length >= 4);
});

test('grant 없는 사용자는 404, 인증 없으면 401, 잘못된 종류·ns·이름은 404/400', async () => {
  const none = await userCookieWithoutGrant(app, 'nogrant', cid);
  assert.equal((await app.call('GET', `/api/c/${cid}/r/pods?ns=${NS}`, { cookie: none })).status, 404);
  assert.equal((await app.call('GET', `/api/c/${cid}/r/secrets/${NS}/tls-expiring`, { cookie: none })).status, 404);
  assert.equal((await app.call('GET', `/api/c/${cid}/r/pods`)).status, 401);
  assert.equal((await app.call('GET', `/api/c/nope/r/pods`, { cookie: admin })).status, 404);
  assert.equal((await app.call('GET', `/api/c/${cid}/r/bogus`, { cookie: admin })).status, 404);
  assert.equal((await app.call('GET', `/api/c/${cid}/r/pods?ns=a%2Fb`, { cookie: admin })).status, 400);
  assert.equal((await app.call('GET', `/api/c/${cid}/r/pods/${NS}/..%2F..%2Fsecrets`, { cookie: admin })).status, 400);
});
