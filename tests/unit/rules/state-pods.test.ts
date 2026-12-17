// 파드 기반 규칙(crash·img·oom·pend·cpu·mem) 평가 테스트: 발화와 비발화
import test from 'node:test';
import assert from 'node:assert/strict';
import * as crash from '../../../server/src/notify/rules/crash.ts';
import * as img from '../../../server/src/notify/rules/img.ts';
import * as oom from '../../../server/src/notify/rules/oom.ts';
import * as pend from '../../../server/src/notify/rules/pend.ts';
import * as cpu from '../../../server/src/notify/rules/cpu.ts';
import * as mem from '../../../server/src/notify/rules/mem.ts';
import { MIN, NOW, pod, stateCtx } from './helpers.ts';

test('crash: CrashLoopBackOff 는 발화, Running 은 비발화', () => {
  const f = crash.evaluate(stateCtx({ pods: [pod('a', { status: 'CrashLoopBackOff', restarts: 4 }), pod('b')] }), { n: 3, min: 10 }, NOW);
  assert.equal(f.length, 1);
  assert.equal(f[0]!.tgt, 'pod/a');
  assert.equal(f[0]!.cl, 'c1');
});

test('crash: min 분 안에 n 번을 넘는 재시작이면 발화하고, 그 밖이면 비발화', () => {
  const ctx = stateCtx({ pods: [pod('a', { restarts: 0 })] });
  assert.equal(crash.evaluate(ctx, { n: 3, min: 10 }, NOW).length, 0);
  const rows = { pods: [pod('a', { restarts: 4 })] };
  const ctx2 = { ...ctx, rows: (k: string) => (rows as Record<string, unknown[]>)[k] ?? [] } as typeof ctx;
  assert.equal(crash.evaluate(ctx2, { n: 3, min: 10 }, NOW + 2 * MIN).length, 1, '4번 > 3번');
  assert.equal(crash.evaluate(ctx2, { n: 3, min: 10 }, NOW + 30 * MIN).length, 0, '창 밖으로 밀리면 델타가 0');
});

test('crash: 사라진 파드의 기억은 지운다', () => {
  const ctx = stateCtx({ pods: [pod('a')] });
  crash.evaluate(ctx, { n: 3, min: 10 }, NOW);
  assert.equal(ctx.mem.size, 1);
  const empty = stateCtx({ pods: [] }, { mem: ctx.mem });
  crash.evaluate(empty, { n: 3, min: 10 }, NOW);
  assert.equal(ctx.mem.size, 0);
});

test('img: ImagePullBackOff 발화, 정상 비발화', () => {
  const f = img.evaluate(stateCtx({ pods: [pod('x', { status: 'ImagePullBackOff', ctn: [{ name: 'c', image: 'registry.invalid/a:1', reason: 'ImagePullBackOff' }] }), pod('ok')] }));
  assert.equal(f.length, 1);
  assert.match(f[0]!.body, /registry\.invalid\/a:1/);
});

test('oom: 최근 OOMKilled 발화, 오래됐거나 다른 사유는 비발화', () => {
  const c = (reason: string, at: number) => [{ name: 'main', state: 'running', reason: '', lim: { mem: 256 }, lastTerm: { reason, exitCode: 137, at } }];
  const f = oom.evaluate(stateCtx({ pods: [pod('hit', { ctn: c('OOMKilled', NOW - 5 * MIN) }), pod('old', { ctn: c('OOMKilled', NOW - 3 * 60 * MIN) }), pod('err', { ctn: c('Error', NOW - MIN) })] }), {}, NOW);
  assert.deepEqual(f.map((x) => x.tgt), ['pod/hit']);
  assert.match(f[0]!.body, /limit 256Mi/);
});

test('pend: min 분 넘게 Pending 이면 발화, 짧으면 비발화', () => {
  const rows = { pods: [pod('long', { phase: 'Pending', pendingSince: NOW - 12 * MIN, sched: { message: 'Insufficient memory' } }), pod('short', { phase: 'Pending', pendingSince: NOW - MIN }), pod('run')] };
  const f = pend.evaluate(stateCtx(rows), { min: 5 }, NOW);
  assert.deepEqual(f.map((x) => x.tgt), ['pod/long']);
  assert.match(f[0]!.body, /12분째 Pending.*Insufficient memory/);
});

test('cpu: limit 의 pct% 초과가 min 분 이어지면 발화하고 그 전에는 비발화', () => {
  const rows = { pods: [pod('hot', { cpu: 190 })] }; // limit 200m 의 95%
  const mem0 = new Map<string, unknown>();
  assert.equal(cpu.evaluate(stateCtx(rows, { mem: mem0 }), { pct: 90, min: 10 }, NOW).length, 0, '막 넘은 순간');
  assert.equal(cpu.evaluate(stateCtx(rows, { mem: mem0 }), { pct: 90, min: 10 }, NOW + 11 * MIN).length, 1, '10분 넘김');
  const cool = { pods: [pod('hot', { cpu: 50 })] };
  assert.equal(cpu.evaluate(stateCtx(cool, { mem: mem0 }), { pct: 90, min: 10 }, NOW + 12 * MIN).length, 0, '식으면 비발화');
  assert.equal(mem0.size, 0, '식으면 시작 시각을 잊는다');
});

test('cpu/mem: limit 이 없거나 metrics 가 없으면 비발화', () => {
  const noLim = pod('nolim', { cpu: 999, ctn: [{ name: 'c', lim: { cpu: null, mem: null } }] });
  assert.equal(cpu.evaluate(stateCtx({ pods: [noLim] }), { pct: 90, min: 0 }, NOW).length, 0);
  const rows = { pods: [pod('hot', { mem: 255 })] };
  assert.equal(mem.evaluate(stateCtx(rows, { metricsAvailable: false }), { pct: 90, min: 0 }, NOW).length, 0);
});

test('mem: limit 의 pct% 초과가 min 분 이어지면 발화', () => {
  const rows = { pods: [pod('big', { mem: 250 })] }; // limit 256Mi
  const m = new Map<string, unknown>();
  mem.evaluate(stateCtx(rows, { mem: m }), { pct: 90, min: 10 }, NOW);
  const f = mem.evaluate(stateCtx(rows, { mem: m }), { pct: 90, min: 10 }, NOW + 10 * MIN);
  assert.equal(f.length, 1);
  assert.match(f[0]!.body, /메모리 limit 의 98%/);
});

test('rows 가 null(미동기화)이면 아무것도 내지 않는다', () => {
  const ctx = stateCtx({ pods: null });
  assert.deepEqual(crash.evaluate(ctx, { n: 1, min: 1 }, NOW), []);
  assert.deepEqual(img.evaluate(ctx), []);
  assert.deepEqual(pend.evaluate(ctx, { min: 1 }, NOW), []);
});
