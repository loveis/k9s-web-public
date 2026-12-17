// 노드·PVC·인증서·연결·접속 자격·포트포워드 규칙 평가 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import * as node from '../../../server/src/notify/rules/node.ts';
import * as pvc from '../../../server/src/notify/rules/pvc.ts';
import * as cert from '../../../server/src/notify/rules/cert.ts';
import * as conn from '../../../server/src/notify/rules/conn.ts';
import * as cred from '../../../server/src/notify/rules/cred.ts';
import * as pfd from '../../../server/src/notify/rules/pfd.ts';
import { cluster, DAY, MIN, NOW, stateCtx } from './helpers.ts';

const nd = (name: string, o: Record<string, any> = {}) => ({ uid: name, ns: '', name, deleting: false, ready: { status: 'True', since: NOW - DAY }, pressure: { mem: false, disk: false, pid: false }, ...o });

test('node: NotReady·압박은 발화, 정상은 비발화', () => {
  const rows = { nodes: [nd('bad', { ready: { status: 'False', since: NOW - 2 * MIN } }), nd('press', { pressure: { mem: false, disk: true, pid: false } }), nd('ok')] };
  const f = node.evaluate(stateCtx(rows), {}, NOW);
  assert.deepEqual(f.map((x) => x.tgt), ['node/bad', 'node/press']);
  assert.match(f[0]!.body, /NotReady \(2분\)/);
  assert.match(f[1]!.body, /DiskPressure/);
});

const GI = 1024 ** 3;
test('pvc: 사용량이 pct% 이상이면 발화, 미만이면 비발화', () => {
  const rows = { pvc: [{ uid: 'a', ns: 'db', name: 'data-0', deleting: false }, { uid: 'b', ns: 'db', name: 'data-1', deleting: false }] };
  const usage = { 'db/data-0': { used: 46 * GI, cap: 50 * GI }, 'db/data-1': { used: 10 * GI, cap: 50 * GI } };
  const f = pvc.evaluate(stateCtx(rows, { usage }), { pct: 90 });
  assert.deepEqual(f.map((x) => x.tgt), ['pvc/data-0']);
  assert.match(f[0]!.body, /92%/);
});

test('pvc: kubelet stats 권한이 없으면 측정 불가이고 발화하지 않는다', () => {
  const ctx = stateCtx({ pvc: [{ uid: 'a', ns: 'db', name: 'data-0', deleting: false }] }, { kubeletStats: false, usage: { 'db/data-0': { used: 49 * GI, cap: 50 * GI } } });
  assert.match(pvc.measurable(ctx) ?? '', /측정 불가/);
  assert.deepEqual(pvc.evaluate(ctx, { pct: 90 }), []);
  assert.equal(pvc.measurable(stateCtx({}, { kubeletStats: true })), null);
});

test('cert: 만료 d 일 안이면 하루 한 번 간격으로 발화, 멀면 비발화', () => {
  const s = (name: string, tlsNotAfter: number | null) => ({ uid: name, ns: 'web', name, deleting: false, tlsNotAfter });
  const rows = { secrets: [s('soon', NOW + 12 * DAY), s('far', NOW + 90 * DAY), s('expired', NOW - 2 * DAY), s('plain', null)] };
  const f = cert.evaluate(stateCtx(rows), { d: 30 }, NOW);
  assert.deepEqual(f.map((x) => x.tgt), ['secret/soon', 'secret/expired']);
  assert.match(f[0]!.body, /12일 뒤 만료/);
  assert.match(f[1]!.body, /2일 전에 만료됨/);
  assert.equal(f[0]!.reAlertMs, DAY);
});

test('conn: 연속 실패가 n 번 이상이면 발화, 미만이면 비발화', () => {
  assert.equal(conn.evaluate(stateCtx({}, { cluster: cluster({ failStreak: 2 }) }), { n: 3 }).length, 0);
  const f = conn.evaluate(stateCtx({}, { cluster: cluster({ failStreak: 3, lastErr: 'connection refused' }) }), { n: 3 });
  assert.equal(f.length, 1);
  assert.equal(f[0]!.tgt, 'cluster/dev-cluster');
  assert.match(f[0]!.body, /connection refused/);
});

test('cred: 만료 d 일 이내면 발화, 모르거나 멀면 비발화', () => {
  assert.equal(cred.evaluate(stateCtx({}, { cluster: cluster({ credNotAfter: null }) }), { d: 14 }, NOW).length, 0);
  assert.equal(cred.evaluate(stateCtx({}, { cluster: cluster({ credNotAfter: NOW + 60 * DAY }) }), { d: 14 }, NOW).length, 0);
  const f = cred.evaluate(stateCtx({}, { cluster: cluster({ credNotAfter: NOW + 9 * DAY }) }), { d: 14 }, NOW);
  assert.equal(f.length, 1);
  assert.match(f[0]!.body, /9일 뒤 만료/);
});

test('pfd: 항상 측정 불가이고 발화하지 않는다', () => {
  assert.match(pfd.measurable() ?? '', /측정 불가/);
  assert.deepEqual(pfd.evaluate(), []);
});
