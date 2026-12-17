// XRay 트리 빌더 단위 테스트: 소유 체인, 끊긴 체인, 고아 RS, 파드 없는 셀렉터, Secret 이름만 노출
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildXray, type XNode } from '../../server/src/k8s/xray.ts';

const NOW = Date.parse('2026-12-17T00:00:00Z');
const own = (kind: string, name: string, uid: string) => [{ kind, name, uid, controller: true }];
const row = (o: Record<string, any>): any => ({ ns: 'a', labels: {}, born: NOW - 3600_000, ownerRefs: [], ...o });
const dep = (name: string, ready: number, rep: number) => row({ uid: `d-${name}`, name, kind: 'deploy', rep, ready, gen: 3, images: ['img:1'], selector: { matchLabels: { app: name } } });
const rs = (name: string, owner: string | null, rep: number, ready: number) =>
  row({ uid: `rs-${name}`, name, rep, ready, ownerRefs: owner ? own('Deployment', owner, `d-${owner}`) : [] });
const pod = (name: string, rsName: string | null, status: string, o: Record<string, any> = {}) => row({
  uid: `p-${name}`, name, status, restarts: status === 'CrashLoopBackOff' ? 4 : 0, node: 'n1', sa: 'default', ready: status === 'Running' ? [1, 1] : [0, 1],
  ctn: [{ name: 'c', image: 'img:1' }], labels: { app: 'web' }, refs: { cm: [], secret: [], pvc: [], pullSecret: [] },
  ownerRefs: rsName ? own('ReplicaSet', rsName, `rs-${rsName}`) : [], ...o,
});
const find = (n: XNode, pred: (x: XNode) => boolean): XNode | undefined => (pred(n) ? n : n.children.map((c) => find(c, pred)).find(Boolean));
const kinds = (n: XNode): string[] => [n.kind, ...n.children.flatMap(kinds)];

test('Deployment → RS → Pod 는 ownerRefs 로 풀이하고 이름 접미사를 보지 않는다', () => {
  // RS 이름이 deploy 이름 + 해시 규칙을 따르지 않아도 uid 로 이어진다
  const [t] = buildXray({ deploy: [dep('web', 1, 1)], rs: [rs('zzz', 'web', 1, 1)], pods: [pod('p1', 'zzz', 'Running')] }, 'deploy', NOW);
  assert.equal(t!.children[0]!.kind, 'rs');
  assert.equal(t!.children[0]!.name, 'zzz');
  assert.equal(t!.children[0]!.children[0]!.name, 'p1');
  assert.equal(t!.st, 'ok'); assert.equal(t!.chip, '1/1');
});

test('깨진 체인: 크래시루프 파드는 bad 로 전파되고 첫 컨테이너가 bad', () => {
  const [t] = buildXray({ deploy: [dep('web', 0, 1)], rs: [rs('r', 'web', 1, 0)], pods: [pod('p1', 'r', 'CrashLoopBackOff')] }, 'deploy', NOW);
  const p = find(t!, (x) => x.kind === 'pods')!;
  assert.equal(p.st, 'bad'); assert.equal(p.chip, 'CrashLoopBackOff');
  assert.equal(p.children.find((c) => c.kind === 'container')!.st, 'bad');
  assert.equal(t!.st, 'bad'); assert.equal(t!.children[0]!.st, 'bad');
  assert.match(p.children[0]!.meta, /재시작 4/);
});

test('고아 RS(소유자 없음)와 0 레플리카 이전 RS 는 트리에 붙지 않는다', () => {
  const t = buildXray({ deploy: [dep('web', 1, 1)], rs: [rs('orphan', null, 1, 1), rs('old', 'web', 0, 0), rs('cur', 'web', 1, 1)], pods: [pod('p1', 'cur', 'Running'), pod('p2', 'orphan', 'Running')] }, 'deploy', NOW);
  assert.deepEqual(t[0]!.children.map((c) => c.name), ['cur']);
  assert.equal(find(t[0]!, (x) => x.name === 'p2'), undefined);
});

test('셀렉터에 맞는 파드가 없는 Service 는 bad, 셀렉터가 없으면 ok', () => {
  const svc = (name: string, selector: Record<string, string>) => row({ uid: `s-${name}`, name, type: 'ClusterIP', cip: '10.0.0.1', ports: [{ port: 80, protocol: 'TCP' }], selector });
  const t = buildXray({ svc: [svc('empty', { app: 'nobody' }), svc('web', { app: 'web' }), svc('ext', {})], pods: [pod('p1', null, 'Running')] }, 'svc', NOW);
  const by = Object.fromEntries(t.map((x) => [x.name, x]));
  assert.equal(by.empty!.st, 'bad'); assert.match(by.empty!.meta, /endpoints 0/);
  assert.equal(by.web!.st, 'ok'); assert.equal(by.web!.children[0]!.name, 'p1');
  assert.equal(by.ext!.st, 'ok'); assert.match(by.ext!.meta, /셀렉터 없음/);
});

test('Ingress 는 backends 로 Service 밑에 붙는다 (다른 ns 는 안 붙음)', () => {
  const svc = row({ uid: 's', name: 'web', type: 'ClusterIP', cip: '1.1.1.1', ports: [], selector: { app: 'web' } });
  const ing = row({ uid: 'i', name: 'ing', hosts: ['x.test'], tls: [{}], addr: '1.2.3.4', backends: [{ svc: 'web', port: 80 }] });
  const other = row({ uid: 'i2', name: 'other', ns: 'b', hosts: ['y.test'], tls: [], addr: '', backends: [{ svc: 'web', port: 80 }] });
  const [t] = buildXray({ svc: [svc], ing: [ing, other], pods: [] }, 'svc', NOW);
  assert.deepEqual(t!.children.map((c) => c.kind), ['ing']);
  assert.match(t!.children[0]!.meta, /https · 1\.2\.3\.4 → web:80/);
});

test('Pod → CM·Secret·PVC·SA, Secret 은 이름과 종류만, 없는 참조는 bad', () => {
  const refs = { cm: ['cfg', 'gone-cm', 'kube-root-ca.crt'], secret: ['sec'], pvc: ['claim'], pullSecret: ['regcred'] };
  const secrets = [row({ uid: 'x', name: 'sec', type: 'Opaque', keys: [{ name: 'k', len: 5 }] }), row({ uid: 'y', name: 'regcred', type: 'kubernetes.io/dockerconfigjson', keys: [] })];
  const t = buildXray({
    deploy: [dep('web', 1, 1)], rs: [rs('r', 'web', 1, 1)], pods: [pod('p1', 'r', 'Running', { refs, sa: 'robot' })],
    cm: [row({ uid: 'c', name: 'cfg', keys: ['A', 'B'] })], secrets, pvc: [row({ uid: 'v', name: 'claim', phase: 'Pending', cap: '', modes: ['ReadWriteOnce'], sc: 'hostpath' })],
  }, 'deploy', NOW);
  const p = find(t[0]!, (x) => x.kind === 'pods')!;
  const by = (k: string) => p.children.filter((c) => c.kind === k);
  assert.deepEqual(by('cm').map((c) => [c.name, c.st]), [['cfg', 'ok'], ['gone-cm', 'bad']]);
  assert.deepEqual(by('secrets').map((c) => c.name), ['sec', 'regcred']);
  assert.equal(by('secrets')[1]!.meta, 'imagePullSecrets');
  assert.equal(by('pvc')[0]!.st, 'warn'); assert.equal(by('pvc')[0]!.chip, 'Pending');
  assert.equal(by('sa')[0]!.name, 'robot');
  assert.ok(!JSON.stringify(t).includes('"len"'), 'Secret 키 정보가 트리에 없다');
});

test('종류를 읽지 못하면(null) 참조를 없음으로 단정하지 않는다', () => {
  const [t] = buildXray({ deploy: [dep('web', 1, 1)], rs: [rs('r', 'web', 1, 1)], pods: [pod('p1', 'r', 'Running', { refs: { cm: ['c'], secret: ['s'], pvc: [], pullSecret: [] } })], cm: null, secrets: null }, 'deploy', NOW);
  const p = find(t!, (x) => x.kind === 'pods')!;
  assert.ok(p.children.filter((c) => c.kind === 'cm' || c.kind === 'secrets').every((c) => c.st === 'ok'));
});

test('CronJob → Job → Pod, 중지된 크론잡은 wait, 실패한 잡은 bad', () => {
  const cj = row({ uid: 'cj', name: 'nightly', schedule: '0 3 * * *', suspend: true, lastSchedule: NOW - 7200_000 });
  const job = (name: string, cond: any) => row({ uid: `j-${name}`, name, cond, ownerRefs: own('CronJob', 'nightly', 'cj') });
  const jp = pod('jp', null, 'Error', { ownerRefs: own('Job', 'j1', 'j-j1') });
  const [t] = buildXray({ cronjobs: [cj], jobs: [job('j1', { type: 'Failed' }), job('j2', { type: 'Complete' })], pods: [jp] }, 'cronjobs', NOW);
  assert.equal(t!.st, 'wait'); assert.equal(t!.chip, 'Suspended');
  assert.deepEqual(t!.children.map((j) => [j.name, j.st]).sort(), [['j1', 'bad'], ['j2', 'ok']]);
  assert.deepEqual(kinds(t!.children.find((j) => j.name === 'j1')!).slice(0, 2), ['jobs', 'pods']);
});

test('StatefulSet 은 파드를 직접 소유하고, 셀렉터가 맞는 Service 가 붙는다', () => {
  const sts = row({ uid: 'st', name: 'db', kind: 'sts', rep: 1, ready: 1, images: ['pg'], selector: { matchLabels: { app: 'db' } } });
  const p = pod('db-0', null, 'Running', { ownerRefs: own('StatefulSet', 'db', 'st'), labels: { app: 'db' } });
  const svc = row({ uid: 's', name: 'db', type: 'ClusterIP', cip: '1', ports: [], selector: { app: 'db' } });
  const [t] = buildXray({ sts: [sts], pods: [p], svc: [svc] }, 'sts', NOW);
  assert.deepEqual(t!.children.map((c) => c.kind), ['pods', 'svc']);
});

test('알 수 없는 루트는 빈 배열', () => assert.deepEqual(buildXray({}, 'nope', NOW), []));
