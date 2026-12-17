// Pulses 집계 단위 테스트: 상태 개수·재시작·이벤트, metrics 가 있을 때와 없을 때
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPulses } from '../../server/src/k8s/pulses.ts';

const NOW = Date.parse('2026-12-17T00:00:00Z');
const pod = (name: string, status: string, o: Record<string, any> = {}) => ({ uid: name, ns: 'a', name, status, restarts: 0, node: 'n1', born: NOW, ctn: [{ req: { cpu: 100, mem: 64 } }], cpu: null, mem: null, ...o });
const node = { uid: 'n1', ns: '', name: 'n1', ready: { status: 'True' }, unsched: false, cap: { cpu: 4000, mem: 8192 } };
const base: any = {
  pods: [pod('a', 'Running'), pod('b', 'CrashLoopBackOff', { restarts: 5 }), pod('c', 'Pending', { node: '' }), pod('d', 'Completed'), pod('e', 'Running', { ns: 'b' })],
  deploy: [{ uid: 'w1', ns: 'a', name: 'w1', rep: 2, ready: 1 }, { uid: 'w2', ns: 'a', name: 'w2', rep: 1, ready: 1 }],
  nodes: [node], ns: [{ name: 'a' }, { name: 'b' }],
  events: [
    { uid: 'e1', ns: 'a', type: 'Warning', reason: 'BackOff', inv: { kind: 'Pod', name: 'b' }, message: 'm', count: 3, last: NOW - 60_000 },
    { uid: 'e2', ns: 'a', type: 'Normal', reason: 'Pulled', inv: { kind: 'Pod', name: 'a' }, message: 'm', count: 1, last: NOW },
    { uid: 'e3', ns: 'a', type: 'Warning', reason: 'Old', inv: { kind: 'Pod', name: 'a' }, message: 'm', count: 1, last: NOW - 7200_000 },
  ],
};

test('metrics 없음: 사용량은 null, 상태 개수와 재시작은 계산된다', () => {
  const p = buildPulses(base, 'all', false, NOW);
  assert.equal(p.metrics, false); assert.equal(p.usage.cpu, null); assert.equal(p.usage.mem, null);
  assert.equal(p.nodes.list[0]!.cpuPct, null);
  assert.deepEqual(p.pods.byStatus, { Running: 2, CrashLoopBackOff: 1, Pending: 1, Completed: 1 });
  assert.equal(p.pods.total, 5); assert.equal(p.pods.running, 2); assert.equal(p.pods.restarts, 5);
  assert.deepEqual(p.pods.bad.map((x) => x.name), ['b']); assert.deepEqual(p.pods.warn.map((x) => x.name), ['c']);
  assert.deepEqual(p.workloads, { total: 2, ready: 1, byKind: { deploy: { notReady: 1, ready: 1 }, sts: {}, ds: {} } });
  assert.deepEqual(p.events.byType, { Warning: 2, Normal: 1 }); assert.equal(p.events.warn1h, 1);
  assert.deepEqual(p.events.recent.map((e) => e.reason), ['BackOff', 'Old']);
  assert.ok(p.usage.req.cpu > 0 && p.usage.cap.cpu === 4000, '요청·용량은 metrics 없이도 나온다');
});

test('metrics 있음: 사용량과 노드별 퍼센트', () => {
  const pods = base.pods.map((x: any) => (x.node === 'n1' && x.status === 'Running' ? { ...x, cpu: 200, mem: 128 } : x));
  const p = buildPulses({ ...base, pods }, 'all', true, NOW);
  assert.equal(p.metrics, true);
  assert.deepEqual(p.usage.cpu, { used: 400, req: p.usage.req.cpu, cap: 4000 });
  assert.equal(p.nodes.list[0]!.cpuPct, 10); assert.equal(p.nodes.list[0]!.memPct, 3);
});

test('metrics-server 가 응답했어도 파드 수치가 전부 null 이면 없음으로 본다', () => assert.equal(buildPulses(base, 'all', true, NOW).metrics, false));

test('네임스페이스 필터는 파드·워크로드·이벤트를 줄이고 노드는 그대로 둔다', () => {
  const p = buildPulses(base, 'b', false, NOW);
  assert.equal(p.pods.total, 1); assert.equal(p.workloads.total, 0); assert.equal(p.events.recent.length, 0);
  assert.equal(p.nodes.total, 1); assert.deepEqual(p.namespaces.map((n) => n.n), ['b']);
});

test('네임스페이스별 막대 값', () => {
  const a = buildPulses(base, 'all', false, NOW).namespaces.find((n) => n.n === 'a')!;
  assert.deepEqual(a, { n: 'a', t: 4, ok: 1, w: 1, b: 1, c: 1 });
});
