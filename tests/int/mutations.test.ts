// 통합(docker-desktop): 변경 작업 8종이 실제 K8s 에 반영되고 감사가 남는다 + 감사 조회 API (AC-K3, AC-L1, AC-L2)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { kubectl, registerCluster, startApp, until, writableKubeconfig, type App } from './harness.ts';
import { AACT } from '../../shared/audit-acts.js';
import { B64, kexists, kget, objects, SECRET_PLAIN, setupNs, teardownNs } from './p3-support.ts';

const NS = 'k9sweb-p3-mut';
let app: App, admin: string, cid: string, CL: string;
const R = (kind: string, name: string, sub = '', ns = NS): string => `/api/c/${cid}/r/${kind}/${ns}/${name}${sub}`;
const call = (m: string, p: string, body?: unknown) => app.call(m, p, { cookie: admin, body });
const lastAudit = (act: string): any => app.db.prepare('SELECT * FROM audit WHERE act = ? ORDER BY id DESC LIMIT 1').get(act);

before(async () => {
  setupNs(NS, objects());
  app = await startApp();
  admin = await app.login('admin', 'Admin-pass1!');
  cid = await registerCluster(app, admin, writableKubeconfig(), 'p3-mut');
  CL = 'p3-mut';
});
after(async () => { await app.stop(); app.cleanup(); teardownNs(NS); });

test('scale: 레플리카가 바뀌고 감사 msg 가 "1 → 2", 범위 밖은 400 + fail', async () => {
  const r = await call('POST', R('deploy', 'web', '/scale'), { replicas: 2 });
  assert.equal(r.status, 200); assert.equal(r.json.to, 2);
  assert.equal(kget('-n', NS, 'deploy', 'web').spec.replicas, 2);
  assert.deepEqual({ ...lastAudit('scale') }, { ...lastAudit('scale'), u: 'admin', tgt: 'deployment/web', ns: NS, cl: CL, res: 'ok', msg: '1 → 2' });
  for (const bad of [99, -1, 1.5, '2', undefined]) {
    const b = await call('POST', R('deploy', 'web', '/scale'), { replicas: bad });
    assert.equal(b.status, 400, String(bad));
  }
  assert.equal(lastAudit('scale').res, 'fail');
  assert.equal(kget('-n', NS, 'deploy', 'web').spec.replicas, 2);
  assert.equal((await call('POST', R('pods', 'solo', '/scale'), { replicas: 1 })).status, 400, 'pods 는 스케일 불가');
});

test('restart: restartedAt annotation, 감사 ok', async () => {
  const r = await call('POST', R('deploy', 'web', '/restart'), {});
  assert.equal(r.status, 200);
  const a = kget('-n', NS, 'deploy', 'web').spec.template.metadata.annotations;
  assert.ok(Date.now() - Date.parse(a['kubectl.kubernetes.io/restartedAt']) < 60_000);
  assert.equal(lastAudit('restart').res, 'ok');
  assert.equal((await call('POST', R('cm', 'cfg', '/restart'), {})).status, 400);
});

test('apply: cm·pod 는 반영, 대상 불일치·미지원 종류는 400 + fail 감사이고 K8s 는 그대로', async () => {
  const cur = await call('GET', R('cm', 'cfg'));
  assert.ok(cur.json.yaml.includes('k: v1') && !cur.json.yaml.includes('managedFields'));
  const edited = cur.json.yaml.replace('k: v1', 'k: v2');
  const ok = await call('PUT', R('cm', 'cfg', '/yaml'), { yaml: edited });
  assert.equal(ok.status, 200); assert.ok(ok.json.yaml.includes('k: v2'));
  assert.equal(kget('-n', NS, 'cm', 'cfg').data.k, 'v2');
  assert.equal(lastAudit('apply').res, 'ok');

  const pod = (await call('GET', R('pods', 'solo'))).json.yaml;
  assert.equal((await call('PUT', R('pods', 'solo', '/yaml'), { yaml: pod.replace('a: solo', 'a: solo\n    extra: yes') })).status, 200);
  assert.equal(kget('-n', NS, 'pod', 'solo').metadata.labels.extra, 'yes');

  const mism = await call('PUT', R('cm', 'cfg', '/yaml'), { yaml: edited.replace('name: cfg', 'name: victim').replace('k: v2', 'k: HACK') });
  assert.equal(mism.status, 400);
  assert.deepEqual([lastAudit('apply').res, lastAudit('apply').msg], ['fail', '대상 불일치']);
  assert.equal(kget('-n', NS, 'cm', 'victim').data.k, 'x');
  const otherNs = await call('PUT', R('cm', 'cfg', '/yaml'), { yaml: edited.replace(`namespace: ${NS}`, 'namespace: default') });
  assert.equal(otherNs.status, 400);

  assert.equal((await call('PUT', R('events', 'x', '/yaml'), { yaml: 'a: 1' })).status, 400);
  assert.equal((await call('PUT', R('cm', 'cfg', '/yaml'), { yaml: '' })).status, 400);
  assert.equal(kget('-n', NS, 'cm', 'cfg').data.k, 'v2');
});

test('apply(관리자): Secret 은 decode 의 편집용 YAML(stringData) 로 값을 바꾸고, binary 값은 data 로 남는다', async () => {
  const dec = await call('POST', R('secrets', 'creds', '/decode'), {});
  assert.equal(dec.status, 200); assert.ok(dec.json.yaml.includes('stringData:') && dec.json.yaml.includes(`user: ${SECRET_PLAIN.user}`));
  const r = await call('PUT', R('secrets', 'creds', '/yaml'), { yaml: dec.json.yaml.replace(`user: ${SECRET_PLAIN.user}`, 'user: changed') });
  assert.equal(r.status, 200); assert.ok(!r.json.yaml.includes('changed'), '응답 YAML 에 값 없음');
  const s = kget('-n', NS, 'secret', 'creds');
  assert.equal(s.data.user, B64('changed')); assert.equal(s.data.pass, B64(SECRET_PLAIN.pass)); assert.equal(s.data.bin, Buffer.from([0xff, 0xfe, 0x00, 0x80]).toString('base64'));
  const back = await call('PUT', R('secrets', 'creds', '/yaml'), { yaml: dec.json.yaml });
  assert.equal(back.status, 200); assert.equal(kget('-n', NS, 'secret', 'creds').data.user, B64(SECRET_PLAIN.user));
});

test('apply(관리자): CronJob 같은 다른 종류도 반영된다', async () => {
  const cj = await call('GET', R('cronjobs', 'cj'));
  const r = await call('PUT', R('cronjobs', 'cj', '/yaml'), { yaml: cj.json.yaml.replace(/^metadata:\n/m, 'metadata:\n  labels:\n    edited: "yes"\n') });
  assert.equal(r.status, 200);
  assert.equal(kget('-n', NS, 'cronjob', 'cj').metadata.labels.edited, 'yes');
});

test('trigger: CronJob 으로 Job 이 만들어지고 소유자·annotation 이 붙는다, suspend 토글', async () => {
  const t = await call('POST', R('cronjobs', 'cj', '/trigger'), {});
  assert.equal(t.status, 200);
  const job = kget('-n', NS, 'job', t.json.job);
  assert.equal(job.metadata.ownerReferences[0].name, 'cj');
  assert.equal(job.metadata.annotations['cronjob.kubernetes.io/instantiate'], 'manual');
  assert.equal(lastAudit('trigger').msg, `job/${t.json.job} 생성`);

  const s1 = await call('POST', R('cronjobs', 'cj', '/suspend'), {});
  assert.equal(s1.json.suspend, true); assert.equal(kget('-n', NS, 'cronjob', 'cj').spec.suspend, true); assert.equal(lastAudit('suspend').msg, '중지');
  const s2 = await call('POST', R('cronjobs', 'cj', '/suspend'), {});
  assert.equal(s2.json.suspend, false); assert.equal(lastAudit('suspend').msg, '재개');
  const s3 = await call('POST', R('cronjobs', 'cj', '/suspend'), { suspend: false });
  assert.equal(s3.json.suspend, false);
  assert.equal((await call('POST', R('deploy', 'web', '/trigger'), {})).status, 400);
});

test('cordon: 노드 unschedulable 토글 (끝나면 반드시 원복)', async () => {
  const node = kget('nodes').items[0].metadata.name as string;
  const was = !!kget('node', node).spec.unschedulable;
  try {
    const a = await call('POST', `/api/c/${cid}/r/nodes/${node}/cordon`, { unschedulable: !was });
    assert.equal(a.status, 200); assert.equal(a.json.unschedulable, !was);
    assert.equal(!!kget('node', node).spec.unschedulable, !was);
    assert.equal(lastAudit('cordon').msg, !was ? 'cordoned' : 'uncordoned');
    assert.equal(lastAudit('cordon').tgt, `node/${node}`);
    assert.equal(lastAudit('cordon').ns, '');
  } finally { kubectl(was ? 'cordon' : 'uncordon', node); }
  assert.equal(!!kget('node', node).spec.unschedulable, was);
});

test('decode: 값이 디코딩되어 나가고(바이너리 표시) 감사에는 값이 없다', async () => {
  const d = await call('POST', R('secrets', 'creds', '/decode'), {});
  assert.equal(d.status, 200);
  assert.deepEqual(d.json.data.pass, { value: SECRET_PLAIN.pass, binary: false });
  assert.equal(d.json.data.bin.binary, true);
  const a = lastAudit('decode');
  assert.deepEqual([a.res, a.tgt, a.msg], ['ok', 'secret/creds', '3개 키']);
  assert.ok(!JSON.stringify(app.db.prepare('SELECT * FROM audit').all()).includes(SECRET_PLAIN.pass));
  assert.equal((await call('POST', R('cm', 'cfg', '/decode'), {})).status, 400);
});

test('delete: cascade·force 옵션, 없는 객체는 404 + fail, 잘못된 이름은 400', async () => {
  assert.equal((await call('DELETE', R('cm', 'victim'), { cascade: true })).status, 200);
  await until(() => !kexists('-n', NS, 'cm', 'victim'), 20_000, 'cm 삭제');
  assert.equal(lastAudit('delete').res, 'ok');
  assert.equal((await call('DELETE', R('pods', 'solo'), { force: true })).status, 200);
  assert.equal(lastAudit('delete').msg, 'force (grace period 0)');
  await until(() => !kexists('-n', NS, 'pod', 'solo'), 30_000, 'pod 삭제');
  const gone = await call('DELETE', R('cm', 'victim'));
  assert.equal(gone.status, 404); assert.equal(lastAudit('delete').res, 'fail');
  assert.equal((await call('DELETE', R('cm', 'Bad_Name'))).status, 400);
  assert.equal((await call('DELETE', R('nodes', 'x', '', '-'))).status, 400, 'nodes 삭제 불가');
  assert.equal((await call('DELETE', R('zzz', 'x'))).status, 404);
});

test('감사 조회 API: 필터·검색·커서·상세·CSV, 관리자 전용, 쓰기 경로 없음', async () => {
  const all = await call('GET', '/api/audit?limit=500');
  assert.equal(all.status, 200); assert.ok(all.json.total >= 10);
  assert.ok(all.json.stats.events >= 10 && all.json.stats.resChange >= 5);
  const res = await call('GET', `/api/audit?cat=res&cl=${CL}&u=admin`);
  assert.ok(res.json.items.length >= 5 && res.json.items.every((e: any) => ['delete', 'scale', 'restart', 'apply', 'trigger', 'suspend', 'cordon'].includes(e.act) && e.cl === CL));
  const bad = await call('GET', '/api/audit?bad=1');
  assert.ok(bad.json.items.length >= 3 && bad.json.items.every((e: any) => e.res !== 'ok'));
  const q = await call('GET', '/api/audit?q=' + encodeURIComponent('대상 불일치'));
  assert.ok(q.json.items.length >= 2 && q.json.items.every((e: any) => e.msg === '대상 불일치'));
  const p1 = await call('GET', '/api/audit?limit=3');
  assert.equal(p1.json.items.length, 3); assert.ok(p1.json.next);
  const p2 = await call('GET', `/api/audit?limit=3&cursor=${p1.json.next}`);
  assert.ok(p2.json.items[0].id < p1.json.items[2].id && p2.json.stats === undefined);
  const det = await call('GET', `/api/audit/${p1.json.items[0].id}`);
  assert.equal(det.status, 200); assert.ok(det.json.time && det.json.label);
  assert.equal((await call('GET', '/api/audit/999999')).status, 404);

  const csv = await fetch(app.origin + `/api/audit.csv?cat=res&cl=${CL}`, { headers: { cookie: admin } });
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type')!, /text\/csv/);
  const buf = Buffer.from(await csv.arrayBuffer()), text = buf.toString("utf8");
  assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], "BOM");
  assert.ok(text.includes("\"시간\",\"사용자\"") && text.includes("\"스케일\"") && text.split("\r\n").length - 2 === res.json.total);

  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await call(m, '/api/audit', {})).status, 405, m);
  assert.equal((await app.call('GET', '/api/audit')).status, 401);
});

test('AC-L1: 기록된 act 는 모두 shared AACT 키이고, 변경 작업 7종이 전부 나왔다', () => {
  const acts = (app.db.prepare('SELECT DISTINCT act FROM audit').all() as { act: string }[]).map((r) => r.act);
  for (const a of acts) assert.ok(a in AACT, a);
  for (const a of ['scale', 'restart', 'apply', 'trigger', 'suspend', 'cordon', 'decode', 'delete', 'login']) assert.ok(acts.includes(a), a);
});
