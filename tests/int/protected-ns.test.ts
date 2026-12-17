// 통합(docker-desktop): 보호된 네임스페이스 — kube-system 셸 거부(admin 도), 릴리스 ns 의 decode 거부, hostPath 적용 400, k9sweb-fx 의 정상 적용
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { stringify } from 'yaml';
import { kubectl, registerCluster, startApp, userCookie, writableKubeconfig, prepareCluster, type App } from './harness.ts';
import { openStream } from './p4-support.ts';
import { B64, kexists, setupNs, teardownNs } from './p3-support.ts';

const REL = 'k9sweb-p9-rel'; // 릴리스 네임스페이스 역할 (K9SWEB_PROTECTED_NS 에 넣는다)
let app: App, admin: string, editor: string, cid: string, ksPod: string;
const R = (kind: string, ns: string, name: string, sub = ''): string => `/api/c/${cid}/r/${kind}/${ns}/${name}${sub}`;
const denyRows = (): any[] => app.db.prepare("SELECT * FROM audit WHERE res = 'deny' ORDER BY id").all() as any[];

before(async () => {
  setupNs(REL, [
    { apiVersion: 'v1', kind: 'Secret', metadata: { name: 'k9s-web' }, type: 'Opaque', data: { masterKey: B64('x'.repeat(32)) } },
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'cfg' }, data: { k: 'v' } },
  ]);
  ksPod = kubectl('-n', 'kube-system', 'get', 'pods', '-o', 'name').split('\n').find((l) => l.trim())!.trim().replace('pod/', '');
  app = await startApp({ protectedNs: `${REL},kube-system` });
  admin = await app.login('admin', 'Admin-pass1!');
  prepareCluster();
  cid = await registerCluster(app, admin, writableKubeconfig(), 'p9-prot');
  editor = await userCookie(app, 'editor', { [cid]: 'edit' });
});
after(async () => { await app.stop(); app.cleanup(); teardownNs(REL); });

test('/api/me 가 보호 목록을 알려 준다', async () => {
  assert.deepEqual((await app.call('GET', '/api/me', { cookie: editor })).json.protectedNs, [REL, 'kube-system']);
});

test('kube-system 파드 exec 는 admin 도 403 이고 deny 감사가 남는다', async () => {
  const status = (p: Promise<unknown>): Promise<number> => p.then(() => 0, (e: any) => e.status);
  for (const who of [admin, editor]) assert.equal(await status(openStream(app, `/ws/exec?cid=${cid}&ns=kube-system&pod=${ksPod}`, who)), 403);
  const d = denyRows().filter((r) => r.act === 'exec' && r.ns === 'kube-system');
  assert.equal(d.length, 2); assert.equal(d[0].msg, '보호된 네임스페이스라 변경할 수 없습니다');
});

test('릴리스 네임스페이스의 decode·delete·apply·pf-command 는 403 protected_namespace, 읽기는 된다', async () => {
  for (const who of [admin, editor]) {
    const dec = await app.call('POST', R('secrets', REL, 'k9s-web', '/decode'), { cookie: who });
    assert.equal(dec.status, 403); assert.equal(dec.json.error, 'protected_namespace');
    assert.ok(!JSON.stringify(dec.json).includes('xxxx'));
    const del = await app.call('DELETE', R('cm', REL, 'cfg'), { cookie: who, body: {} });
    assert.equal(del.status, 403); assert.equal(del.json.error, 'protected_namespace');
    const put = await app.call('PUT', R('cm', REL, 'cfg', '/yaml'), { cookie: who, body: { yaml: 'x' } });
    assert.equal(put.status, 403); assert.equal(put.json.error, 'protected_namespace');
    const pf = await app.call('POST', `/api/c/${cid}/pf-command`, { cookie: who, body: { kind: 'pods', ns: 'kube-system', name: ksPod, local: 8080, remote: 80 } });
    assert.equal(pf.status, 403); assert.equal(pf.json.error, 'protected_namespace');
  }
  assert.ok(kexists('-n', REL, 'cm', 'cfg'), '삭제되지 않았다');
  const acts = new Set(denyRows().filter((r) => r.msg === '보호된 네임스페이스라 변경할 수 없습니다').map((r) => r.act));
  assert.deepEqual([...acts].sort(), ['apply', 'decode', 'delete', 'exec', 'port-forward']);
  const rd = await app.call('GET', R('cm', REL, 'cfg'), { cookie: admin }); // 상세(읽기)는 허용
  assert.equal(rd.status, 200); assert.ok(rd.json.yaml.includes('k: v'));
  assert.equal((await app.call('GET', R('secrets', REL, 'k9s-web'), { cookie: admin })).status, 200);
});

test('hostPath 가 있는 deploy 적용은 400 unsafe_pod_spec + 경로', async () => {
  const dep = (await app.call('GET', R('deploy', 'k9sweb-fx', 'scalable'), { cookie: admin })).json.yaml as string;
  const o = JSON.parse(JSON.stringify((await import('yaml')).parse(dep)));
  o.spec.template.spec.volumes = [{ name: 'h', hostPath: { path: '/' } }];
  o.spec.template.spec.hostPID = true;
  const r = await app.call('PUT', R('deploy', 'k9sweb-fx', 'scalable', '/yaml'), { cookie: admin, body: { yaml: stringify(o) } });
  assert.equal(r.status, 400); assert.equal(r.json.error, 'unsafe_pod_spec');
  assert.deepEqual(r.json.paths, ['spec.template.spec.hostPID', 'spec.template.spec.volumes[0].hostPath']);
  const live = JSON.parse(kubectl('-n', 'k9sweb-fx', 'get', 'deploy', 'scalable', '-o', 'json'));
  assert.equal(live.spec.template.spec.hostPID, undefined);
});

test('k9sweb-fx 의 정상 적용은 계속 된다', async () => {
  const dep = (await app.call('GET', R('deploy', 'k9sweb-fx', 'scalable'), { cookie: editor })).json.yaml as string;
  const r = await app.call('PUT', R('deploy', 'k9sweb-fx', 'scalable', '/yaml'), { cookie: editor, body: { yaml: dep } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});
