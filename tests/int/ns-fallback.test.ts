// 통합: 클러스터 범위 권한이 없고 네임스페이스(k9sweb-fx) Role 만 있는 SA 로 등록하면 네임스페이스 범위로 fallback 하고, 권한 밖 종류는 forbidden 이다
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { KUBE_CTX, prepareCluster, registerCluster, startApp, until, type App } from './harness.ts';

let app: App, admin: string, cid: string;
const get = async (kind: string, ns = 'all'): Promise<any> => (await app.call('GET', `/api/c/${cid}/r/${kind}?ns=${ns}`, { cookie: admin })).json;

before(async () => {
  prepareCluster(); // fixture 적용 (k9sweb-fx)
  const kc = execFileSync('node', ['tests/support/mk-kubeconfig.mjs'], { encoding: 'utf8', env: { ...process.env, K9SWEB_KUBE_CONTEXT: KUBE_CTX, K9SWEB_E2E_NSONLY: '1' } });
  app = await startApp();
  admin = await app.login('admin', 'Admin-pass1!');
  cid = await registerCluster(app, admin, kc, 'ns-only');
});
after(async () => { await app.stop(); app.cleanup(); });

test('pods·deploy 는 클러스터 범위가 403 이라 k9sweb-fx 범위(scope)로 fallback 해 목록이 온다', async () => {
  const r = await until(async () => { const j = await get('pods'); return j.state === 'ready' ? j : undefined; }, 60_000, 'pods ready');
  assert.equal(r.scope, 'k9sweb-fx');
  assert.ok(r.rows.length > 0 && r.rows.every((p: any) => p.ns === 'k9sweb-fx'));
  assert.ok(r.rows.some((p: any) => p.name.startsWith('scalable-')));
  const d = await get('deploy');
  assert.equal(d.state, 'ready'); assert.equal(d.scope, 'k9sweb-fx');
});

test('클러스터 범위 종류(nodes·namespaces)는 forbidden 이고 행이 없다', async () => {
  for (const kind of ['nodes', 'ns']) {
    const r = await until(async () => { const j = await get(kind); return ['forbidden', 'ready'].includes(j.state) ? j : undefined; }, 30_000, `${kind} settled`);
    assert.equal(r.state, 'forbidden', kind);
    assert.deepEqual(r.rows, []);
  }
});

test('WS 구독에서도 fallback scope 와 forbidden 이 같은 모양으로 온다', async () => {
  const ws = await app.ws(admin);
  try {
    ws.send({ op: 'sub', cid, kind: 'pods', ns: 'all' });
    const snap = await ws.wait((m) => m.t === 'snap' && m.kind === 'pods');
    assert.equal(snap.state, 'ready'); assert.equal(snap.scope, 'k9sweb-fx');
    ws.send({ op: 'snap', cid, kind: 'nodes', ns: 'all' });
    assert.equal((await ws.wait((m) => m.t === 'snap' && m.kind === 'nodes')).state, 'forbidden');
  } finally { ws.close(); }
});

test('연결 시험은 통과한다 (/version 은 인증된 누구나 읽을 수 있다)', async () => {
  const r = await app.call('POST', `/api/clusters/${cid}/test`, { cookie: admin, body: {} });
  assert.equal(r.status, 200); assert.notEqual(r.json.ok, false);
});
