// 정규화 단위 테스트: fixture 객체 → 행 스키마(§3.5). 디자인 도우미가 읽는 필드가 빠지면 실패한다
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';
import { podChip, podStatus } from '../../../shared/status.js';
import { KINDS } from '../../../server/src/k8s/kinds.ts';
import { cpuM, memMi } from '../../../server/src/k8s/normalize/common.ts';
import { nextCronRun } from '../../../server/src/k8s/normalize/cron.ts';
import { normalizePod } from '../../../server/src/k8s/normalize/pod.ts';
import { normalizeCronJob, normalizeDeploy, normalizeJob } from '../../../server/src/k8s/normalize/workloads.ts';
import { normalizeEvent, normalizeNode, normalizePvc, normalizeSecret } from '../../../server/src/k8s/normalize/misc.ts';

const meta = (name: string, extra: object = {}) => ({ name, namespace: 'k9sweb-fx', uid: `uid-${name}`, creationTimestamp: '2026-12-16T00:00:00Z', labels: { app: name }, ...extra });
const crashPod = () => ({
  metadata: meta('crashloop-abc', { ownerReferences: [{ kind: 'ReplicaSet', name: 'crashloop-59b878954f', uid: 'rs1', controller: true }] }),
  spec: {
    nodeName: 'n1', serviceAccountName: 'default',
    containers: [{ name: 'boom', image: 'x:1', ports: [{ containerPort: 8080 }], resources: { requests: { cpu: '100m', memory: '128Mi' }, limits: { cpu: '1', memory: '1Gi' } }, envFrom: [{ secretRef: { name: 'tls-expiring' } }] }],
    volumes: [{ name: 'c', configMap: { name: 'app-config' } }, { name: 'p', persistentVolumeClaim: { claimName: 'data-claim' } }],
    imagePullSecrets: [{ name: 'reg' }],
  },
  status: {
    phase: 'Running', podIP: '10.0.0.5', qosClass: 'Burstable',
    containerStatuses: [{ name: 'boom', ready: false, restartCount: 7, state: { waiting: { reason: 'CrashLoopBackOff' } },
      lastState: { terminated: { reason: 'OOMKilled', exitCode: 137, finishedAt: '2026-12-16T01:00:00Z' } } }],
  },
});

test('Pod CrashLoopBackOff: 상태·재시작·lastTerm·req/lim·소유 체인·참조', () => {
  const r = normalizePod(crashPod());
  assert.equal(r.status, 'CrashLoopBackOff');
  assert.equal(podChip(r.status), 'bad');
  assert.deepEqual(r.ready, [0, 1]);
  assert.equal(r.restarts, 7);
  assert.deepEqual(r.lastTerm, { reason: 'OOMKilled', exitCode: 137, at: Date.parse('2026-12-16T01:00:00Z') });
  assert.deepEqual(r.ctn[0].req, { cpu: 100, mem: 128 });
  assert.deepEqual(r.ctn[0].lim, { cpu: 1000, mem: 1024 });
  assert.equal(r.ctn[0].state, 'waiting');
  assert.equal(r.ctn[0].lastTerm.reason, 'OOMKilled');
  assert.deepEqual(r.ctn[0].ports, [{ name: '', port: 8080, protocol: 'TCP' }]);
  assert.deepEqual(r.w, { kind: 'deploy', name: 'crashloop' });
  assert.deepEqual(r.refs, { cm: ['app-config'], secret: ['tls-expiring'], pvc: ['data-claim'], pullSecret: ['reg'] });
  assert.deepEqual(r.ownerRefs, [{ kind: 'ReplicaSet', name: 'crashloop-59b878954f', uid: 'rs1', controller: true }]);
  assert.equal(r.node, 'n1'); assert.equal(r.ip, '10.0.0.5'); assert.equal(r.qos, 'Burstable');
  assert.equal(r.cpu, null); assert.equal(r.mem, null);
  for (const k of ['uid', 'ns', 'name', 'labels', 'born', 'deleting', 'ownerRefs', 'phase', 'init', 'sa', 'sched', 'pendingSince']) assert.ok(k in r, k);
});

test('Pod ImagePullBackOff · ErrImagePull · Pending(스케줄 실패) · Completed · Terminating · Init', () => {
  const mk = (st: object, spec: object = { containers: [{ name: 'a' }] }, m: object = {}) => ({ metadata: meta('p', m), spec, status: st });
  const wait = (reason: string) => ({ phase: 'Pending', containerStatuses: [{ name: 'a', state: { waiting: { reason } } }] });
  assert.equal(podStatus(mk(wait('ImagePullBackOff'))), 'ImagePullBackOff');
  assert.equal(podStatus(mk(wait('ErrImagePull'))), 'ErrImagePull');
  assert.equal(podStatus(mk(wait('ContainerCreating'))), 'ContainerCreating');
  const pend = mk({ phase: 'Pending', conditions: [{ type: 'PodScheduled', status: 'False', reason: 'Unschedulable', message: '0/1 nodes', lastTransitionTime: '2026-12-16T00:00:05Z' }] });
  const pr = normalizePod(pend);
  assert.equal(pr.status, 'Pending'); assert.equal(podChip('Pending'), 'warn');
  assert.deepEqual(pr.sched, { reason: 'Unschedulable', message: '0/1 nodes', since: Date.parse('2026-12-16T00:00:05Z') });
  assert.ok(pr.pendingSince);
  assert.equal(podStatus(mk({ phase: 'Succeeded', containerStatuses: [{ name: 'a', state: { terminated: { reason: 'Completed', exitCode: 0 } } }] })), 'Completed');
  assert.equal(podChip('Completed'), 'wait');
  assert.equal(podStatus(mk({ phase: 'Failed', containerStatuses: [{ name: 'a', state: { terminated: { reason: 'Error', exitCode: 1 } } }] })), 'Error');
  assert.equal(podStatus(mk({ phase: 'Running' }, undefined, { deletionTimestamp: '2026-12-16T00:00:00Z' })), 'Terminating');
  assert.equal(normalizePod(mk({ phase: 'Running' }, undefined, { deletionTimestamp: 'x' })).deleting, true);
  const init = mk({ phase: 'Pending', initContainerStatuses: [{ name: 'i', state: { running: {} } }] }, { initContainers: [{ name: 'i' }], containers: [{ name: 'a' }] });
  assert.equal(podStatus(init), 'Init:0/1');
  assert.equal(podChip('Init:0/1'), 'run');
  assert.equal(podChip('Init:Error'), 'bad');
  assert.equal(podChip('Running'), 'ok');
});

test('Deployment: 준비·selector·images·notReadySince 이월', () => {
  const o = { metadata: { ...meta('web'), generation: 3 }, spec: { replicas: 3, selector: { matchLabels: { app: 'web' } }, strategy: { type: 'RollingUpdate' }, template: { metadata: { annotations: { 'kubectl.kubernetes.io/restartedAt': 'T' } }, spec: { containers: [{ name: 'a', image: 'img:1' }], volumes: [{ name: 'v', secret: { secretName: 's1' } }] } } }, status: { readyReplicas: 1, updatedReplicas: 3, availableReplicas: 1, observedGeneration: 2, conditions: [{ type: 'Progressing', status: 'False', reason: 'ProgressDeadlineExceeded' }] } };
  const r = normalizeDeploy(o);
  assert.equal(r.kind, 'deploy'); assert.equal(r.rep, 3); assert.equal(r.ready, 1);
  assert.deepEqual(r.images, ['img:1']); assert.deepEqual(r.selector.matchLabels, { app: 'web' });
  assert.deepEqual(r.progressing, { status: 'False', reason: 'ProgressDeadlineExceeded' });
  assert.equal(r.gen, 3); assert.equal(r.obsGen, 2); assert.equal(r.restartedAt, 'T'); assert.deepEqual(r.refs.secret, ['s1']);
  assert.ok(typeof r.notReadySince === 'number');
  const again = normalizeDeploy(o, { ...r, notReadySince: 12345 } as any);
  assert.equal(again.notReadySince, 12345);
  o.status.readyReplicas = 3;
  assert.equal(normalizeDeploy(o, r).notReadySince, null);
});

test('Job 실패/완료, CronJob nextRun·suspend', () => {
  const failed = normalizeJob({ metadata: meta('j'), spec: { backoffLimit: 0 }, status: { failed: 1, startTime: '2026-12-16T00:00:00Z', conditions: [{ type: 'Failed', status: 'True', reason: 'BackoffLimitExceeded', lastTransitionTime: '2026-12-16T00:00:30Z' }] } });
  assert.deepEqual(failed.cond, { type: 'Failed', reason: 'BackoffLimitExceeded', at: Date.parse('2026-12-16T00:00:30Z') });
  assert.equal(failed.done, Date.parse('2026-12-16T00:00:30Z')); assert.equal(failed.backoffLimit, 0);
  const ok = normalizeJob({ metadata: meta('j2'), spec: { completions: 1 }, status: { succeeded: 1, completionTime: '2026-12-16T00:01:00Z', conditions: [{ type: 'Complete', status: 'True' }] } });
  assert.equal(ok.cond.type, 'Complete');
  const cj = normalizeCronJob({ metadata: meta('cj'), spec: { schedule: '0 3 * * *', suspend: false, timeZone: 'Asia/Seoul' }, status: { lastScheduleTime: '2026-12-16T03:00:00Z' } });
  assert.equal(cj.schedule, '0 3 * * *'); assert.equal(cj.timeZone, 'Asia/Seoul'); assert.equal(cj.lastSchedule, Date.parse('2026-12-16T03:00:00Z'));
  assert.equal(new Date(cj.nextRun!).getUTCHours(), 3);
  assert.equal(normalizeCronJob({ metadata: meta('cj2'), spec: { schedule: '* * * * *', suspend: true } }).nextRun, null);
});

test('cron 다음 실행: 매 5분, 매월 1일, 잘못된 식은 null', () => {
  const t0 = Date.parse('2026-12-16T10:02:30Z');
  assert.equal(nextCronRun('*/5 * * * *', t0), Date.parse('2026-12-16T10:05:00Z'));
  assert.equal(nextCronRun('0 0 1 * *', t0), Date.parse('2027-01-01T00:00:00Z'));
  assert.equal(nextCronRun('@hourly', t0), Date.parse('2026-12-16T11:00:00Z'));
  assert.equal(nextCronRun('bad', t0), null);
  assert.equal(nextCronRun('61 * * * *', t0), null);
});

test('Secret: 키 이름·길이만 남고 값은 없다. TLS 만료 시각을 읽는다', () => {
  const docs = parseAllDocuments(readFileSync(new URL('../../fixtures/k8s/20-config.yaml', import.meta.url), 'utf8')).map((d) => d.toJS());
  const sec = docs.find((d) => d.kind === 'Secret');
  const r = normalizeSecret({ ...sec, metadata: meta('tls-expiring') });
  assert.deepEqual(r.keys.map((k: any) => k.name).sort(), ['tls.crt', 'tls.key']);
  assert.ok(r.keys.every((k: any) => k.len > 0));
  assert.equal(r.tlsNotAfter, Date.parse('2026-12-21T15:05:00Z'));
  assert.equal(r.type, 'kubernetes.io/tls');
  const json = JSON.stringify(r);
  assert.ok(!json.includes(sec.data['tls.key'].slice(0, 30)) && !json.includes(sec.data['tls.crt'].slice(0, 30)), '값이 행에 들어 있으면 안 된다');
  const opaque = normalizeSecret({ metadata: meta('o'), data: { password: Buffer.from('hunter2').toString('base64') } });
  assert.deepEqual(opaque.keys, [{ name: 'password', len: 7 }]);
  assert.ok(!JSON.stringify(opaque).includes('hunter2') && !JSON.stringify(opaque).includes('aHVudGVyMg'));
  assert.equal(opaque.tlsNotAfter, null);
});

test('PVC Pending, Node 상태·용량, Event', () => {
  const p = normalizePvc({ metadata: meta('pvc'), spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } }, storageClassName: 'standard' }, status: { phase: 'Pending' } });
  assert.equal(p.phase, 'Pending'); assert.equal(p.req, '1Gi'); assert.deepEqual(p.modes, ['ReadWriteOnce']); assert.equal(p.sc, 'standard'); assert.equal(p.usage, null);
  const n = normalizeNode({ metadata: meta('n1', { labels: { 'node-role.kubernetes.io/control-plane': '' } }), spec: { unschedulable: true }, status: { capacity: { cpu: '8', memory: '16Gi' }, allocatable: { cpu: '7500m', memory: '15Gi' }, nodeInfo: { kubeletVersion: 'v1.34.3' }, addresses: [{ type: 'InternalIP', address: '10.0.0.2' }], conditions: [{ type: 'Ready', status: 'True', lastTransitionTime: '2026-12-16T00:00:00Z', lastHeartbeatTime: '2026-12-16T00:10:00Z' }, { type: 'DiskPressure', status: 'True' }] } });
  assert.equal(n.roles, 'control-plane'); assert.equal(n.unsched, true); assert.deepEqual(n.cap, { cpu: 8000, mem: 16384 }); assert.deepEqual(n.alloc, { cpu: 7500, mem: 15360 });
  assert.equal(n.ready.status, 'True'); assert.equal(n.pressure.disk, true); assert.equal(n.pressure.mem, false); assert.equal(n.ip, '10.0.0.2');
  const e = normalizeEvent({ metadata: meta('e1'), involvedObject: { kind: 'Pod', name: 'p', uid: 'u' }, type: 'Warning', reason: 'BackOff', message: 'm', count: 4, firstTimestamp: '2026-12-16T00:00:00Z', lastTimestamp: '2026-12-16T00:05:00Z', source: { component: 'kubelet' } });
  assert.deepEqual(e.inv, { kind: 'Pod', name: 'p', uid: 'u' }); assert.equal(e.count, 4); assert.equal(e.src, 'kubelet'); assert.equal(e.last, Date.parse('2026-12-16T00:05:00Z'));
});

test('수량 파싱', () => {
  assert.equal(cpuM('250m'), 250); assert.equal(cpuM('2'), 2000); assert.equal(cpuM('500u'), 0.5); assert.equal(cpuM(undefined), null);
  assert.equal(memMi('128Mi'), 128); assert.equal(memMi('1Gi'), 1024); assert.equal(memMi('1048576'), 1); assert.equal(memMi('x'), null);
});

test('15종 정의: RES 14종 + ReplicaSet', () => {
  assert.deepEqual(Object.keys(KINDS).sort(), ['cm', 'cronjobs', 'deploy', 'ds', 'events', 'ing', 'jobs', 'nodes', 'ns', 'pods', 'pvc', 'rs', 'secrets', 'sts', 'svc']);
});
