// 통합(docker-desktop): Secret 값은 목록·상세·YAML·describe·WS·감사 어디에도 없고 decode 로만 나간다 (§3.4)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { KUBE_CTX, registerCluster, startApp, userCookie, writableKubeconfig, type App } from './harness.ts';
import { B64, objects, SECRET_PLAIN, setupNs, teardownNs } from './p3-support.ts';

const NS = 'k9sweb-p3-sec';
let app: App, admin: string, cid: string, viewer: string;
const NEEDLES = [SECRET_PLAIN.user, SECRET_PLAIN.pass, B64(SECRET_PLAIN.user), B64(SECRET_PLAIN.pass), 'last-applied-configuration'];
const clean = (what: string, v: unknown): void => { const s = typeof v === 'string' ? v : JSON.stringify(v); for (const n of NEEDLES) assert.ok(!s.includes(n), `${what} 에 ${n} 가 있다`); };

before(async () => {
  setupNs(NS, objects());
  // kubectl apply 로 한 번 더 적용해 last-applied annotation 이 값을 담게 한다
  const sec = { apiVersion: 'v1', kind: 'Secret', metadata: { name: 'applied', namespace: NS }, data: { pass: B64(SECRET_PLAIN.pass) } };
  execFileSync('kubectl', ['--context', KUBE_CTX, 'apply', '-f', '-'], { input: JSON.stringify(sec), encoding: 'utf8' });
  app = await startApp();
  admin = await app.login('admin', 'Admin-pass1!');
  cid = await registerCluster(app, admin, writableKubeconfig(), 'p3-sec');
  viewer = await userCookie(app, 'viewer', { [cid]: 'view' });
});
after(async () => { await app.stop(); app.cleanup(); teardownNs(NS); });

test('목록 행은 키 이름·길이만, 값 없음', async () => {
  const r = await app.call('GET', `/api/c/${cid}/r/secrets?ns=${NS}`, { cookie: admin });
  const row = r.json.rows.find((x: any) => x.name === 'creds');
  assert.deepEqual(row.keys.map((k: any) => k.name).sort(), ['bin', 'pass', 'user']);
  assert.equal(row.keys.find((k: any) => k.name === 'pass').len, SECRET_PLAIN.pass.length);
  clean('목록', r.json);
});

test('상세(yaml·describe·events)에 값·last-applied·managedFields 가 없다 (admin·view 모두)', async () => {
  for (const cookie of [admin, viewer]) for (const n of ['creds', 'applied']) {
    const r = await app.call('GET', `/api/c/${cid}/r/secrets/${NS}/${n}`, { cookie });
    assert.equal(r.status, 200);
    clean(`상세 ${n}`, r.json);
    assert.ok(!r.json.yaml.includes('managedFields') && !/^data:/m.test(r.json.yaml));
    assert.ok(r.json.yaml.includes('name: ' + n));
  }
});

test('WS 스냅숏·갱신에도 값이 없다', async () => {
  const ws = await app.ws(admin);
  try {
    ws.send({ op: 'sub', cid, kind: 'secrets', ns: NS });
    await ws.wait((m) => m.t === 'snap' && m.kind === 'secrets');
    clean('WS', ws.msgs);
  } finally { ws.close(); }
});

test('값은 decode 로만: view 는 403, edit 는 200, 감사에는 값이 없다', async () => {
  const v = await app.call('POST', `/api/c/${cid}/r/secrets/${NS}/creds/decode`, { cookie: viewer, body: {} });
  assert.equal(v.status, 403); clean('view decode', v.json);
  const a = await app.call('POST', `/api/c/${cid}/r/secrets/${NS}/creds/decode`, { cookie: admin, body: {} });
  assert.equal(a.status, 200); assert.equal(a.json.data.pass.value, SECRET_PLAIN.pass);
  clean('감사 전체', app.db.prepare('SELECT * FROM audit').all());
  assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE act='decode' AND res='ok'").get() as { n: number }).n, 1);
  assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE act='decode' AND res='deny'").get() as { n: number }).n, 1);
});

test('Secret YAML 적용(관리자) 응답·감사에는 값이 없다', async () => {
  const y = (await app.call('POST', `/api/c/${cid}/r/secrets/${NS}/creds/decode`, { cookie: admin, body: {} })).json.yaml;
  const r = await app.call('PUT', `/api/c/${cid}/r/secrets/${NS}/creds/yaml`, { cookie: admin, body: { yaml: y } });
  assert.equal(r.status, 200); clean('apply 응답', r.json);
  clean('감사 전체', app.db.prepare('SELECT * FROM audit').all());
});
