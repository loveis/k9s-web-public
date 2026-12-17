// 통합: /ws 구독·스냅숏·증분(kubectl scale), 업그레이드 거절 규칙, grant 재검사, 메트릭 노출
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { renderMetrics, metricSources } from '../../server/src/api/health.ts';
import { kubectl, prepareCluster, registerCluster, startApp, until, userCookie, userCookieWithoutGrant, type App } from './harness.ts';

let app: App, admin: string, cid: string, viewer: string;
const NS = 'k9sweb-fx';
const scalePods = (m: any) => m.row?.w?.name === 'scalable';

before(async () => {
  const kc = prepareCluster();
  app = await startApp();
  admin = await app.login('admin', 'Admin-pass1!');
  cid = await registerCluster(app, admin, kc);
  viewer = await userCookie(app, 'viewer', { [cid]: 'view' });
  kubectl('-n', NS, 'scale', 'deploy/scalable', '--replicas=1');
});
after(async () => {
  try { kubectl('-n', NS, 'scale', 'deploy/scalable', '--replicas=1'); } catch { /* 정리 실패는 무시 */ }
  await app.stop(); app.cleanup();
});

test('sub → snap, kubectl scale 로 pod 가 늘면 up, 줄면 del 이 온다', async () => {
  const ws = await app.ws(admin);
  try {
    ws.send({ op: 'sub', cid, kind: 'pods', ns: NS });
    const snap = await ws.wait((m) => m.t === 'snap' && m.kind === 'pods');
    assert.equal(snap.state, 'ready'); assert.equal(snap.ns, NS);
    assert.ok(snap.rows.some((r: any) => r.w?.name === 'scalable' && r.status === 'Running'));
    const before = new Set(snap.rows.map((r: any) => r.uid));
    kubectl('-n', NS, 'scale', 'deploy/scalable', '--replicas=2');
    const up = await ws.wait((m) => m.t === 'up' && scalePods(m) && !before.has(m.row.uid), 30_000);
    assert.equal(up.cid, cid); assert.equal(up.row.ns, NS);
    await ws.wait((m) => m.t === 'up' && m.row.uid === up.row.uid && m.row.status === 'Running', 30_000);
    kubectl('-n', NS, 'scale', 'deploy/scalable', '--replicas=1');
    await ws.wait((m) => m.t === 'del' && ws.msgs.some((x) => x.t === 'up' && x.row?.uid === m.row.uid && scalePods(x)), 30_000);
    // 다른 네임스페이스 이벤트는 오지 않는다
    assert.ok(!ws.msgs.some((m) => (m.t === 'up' || m.t === 'del') && m.kind === 'pods' && m.row.ns !== NS));
    ws.send({ op: 'unsub', cid, kind: 'pods', ns: NS });
  } finally { ws.close(); }
});

test('deploy 구독: 레플리카 변경이 행 증분으로 온다', async () => {
  const ws = await app.ws(admin);
  try {
    ws.send({ op: 'sub', cid, kind: 'deploy', ns: NS });
    await ws.wait((m) => m.t === 'snap' && m.kind === 'deploy');
    kubectl('-n', NS, 'scale', 'deploy/scalable', '--replicas=2');
    const up = await ws.wait((m) => m.t === 'up' && m.kind === 'deploy' && m.row.name === 'scalable' && m.row.rep === 2, 20_000);
    assert.equal(up.row.rep, 2);
  } finally { kubectl('-n', NS, 'scale', 'deploy/scalable', '--replicas=1'); ws.close(); }
});

test('업그레이드 거절: 세션 없음 401, 다른 Origin 403', async () => {
  assert.equal(await app.ws(null).catch((e) => e.status), 401);
  assert.equal(await app.ws(admin, { origin: 'http://evil.example' }).catch((e) => e.status), 403);
});

test('grant 없는 클러스터는 sub 가 404, 있는 사용자도 sub 마다 재검사하며 grant 회수 시 구독이 끊긴다', async () => {
  const none = await userCookieWithoutGrant(app, 'nogrant', cid);
  const w1 = await app.ws(none);
  w1.send({ op: 'sub', cid, kind: 'pods', ns: NS });
  const e1 = await w1.wait((m) => m.t === 'err');
  assert.equal(e1.status, 404);
  assert.ok(!w1.msgs.some((m) => m.t === 'snap'), '스냅숏이 새면 안 된다');
  w1.send({ op: 'sub', cid, kind: 'nokind', ns: NS });
  assert.equal((await w1.wait((m) => m.t === 'err' && m.kind === 'nokind')).status, 404);
  w1.close();

  const w2 = await app.ws(viewer);
  w2.send({ op: 'sub', cid, kind: 'cm', ns: NS });
  await w2.wait((m) => m.t === 'snap' && m.kind === 'cm');
  const r = await app.call('PUT', `/api/users/viewer/grants/${cid}`, { cookie: admin, body: { level: 'none' } });
  assert.equal(r.status, 200);
  assert.equal((await w2.wait((m) => m.t === 'err' && m.kind === 'cm')).status, 404, '회수 즉시 구독 해제');
  w2.send({ op: 'snap', cid, kind: 'cm', ns: NS });
  await until(() => w2.msgs.filter((m) => m.t === 'err').length >= 2, 5000, '두 번째 err');
  assert.equal(w2.msgs.filter((m) => m.t === 'snap').length, 1);
  w2.close();
});

test('사용자 사용 중지 시 WS 가 session-expired 로 끊긴다', async () => {
  const c = await userCookie(app, 'tempuser', { [cid]: 'view' });
  const w = await app.ws(c);
  await app.call('PATCH', '/api/users/tempuser', { cookie: admin, body: { on: false } });
  await w.wait((m) => m.t === 'session-expired');
  await until(() => w.sock.readyState === w.sock.CLOSED, 5000, 'close');
});

test('메트릭: k9sweb_informer_last_event_age_seconds 가 노출된다', async () => {
  metricSources.push(() => app.registry.metricLines());
  const text = renderMetrics();
  assert.match(text, /k9sweb_informer_last_event_age_seconds\{cluster="[^"]+",kind="pods"\} [0-9.]+/);
  assert.match(text, /k9sweb_informer_rows\{cluster="[^"]+",kind="pods"\} \d+/);
});
