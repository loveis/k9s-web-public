// 워크로드 기반 규칙(roll·job·cron) 평가 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import * as roll from '../../../server/src/notify/rules/roll.ts';
import * as job from '../../../server/src/notify/rules/job.ts';
import * as cron from '../../../server/src/notify/rules/cron.ts';
import { DAY, MIN, NOW, stateCtx } from './helpers.ts';

const wl = (name: string, o: Record<string, any> = {}) => ({ uid: `u-${name}`, ns: 'app', name, kind: 'deploy', deleting: false, rep: 2, ready: 2, progressing: null, notReadySince: null, ...o });

test('roll: ready<rep 가 min 분 이어지면 발화, 짧거나 정상이면 비발화', () => {
  const rows = { deploy: [wl('stuck', { ready: 1, notReadySince: NOW - 12 * MIN }), wl('fresh', { ready: 1, notReadySince: NOW - MIN }), wl('fine')], sts: [], ds: [] };
  const f = roll.evaluate(stateCtx(rows), { min: 10 }, NOW);
  assert.deepEqual(f.map((x) => x.tgt), ['deployment/stuck']);
  assert.match(f[0]!.body, /준비 1\/2 · 12분째/);
});

test('roll: ProgressDeadlineExceeded 는 시간과 상관없이 발화하고 replicas 0 은 비발화', () => {
  const rows = { deploy: [wl('late', { ready: 0, notReadySince: NOW, progressing: { status: 'False', reason: 'ProgressDeadlineExceeded' } }), wl('zero', { rep: 0, ready: 0, notReadySince: NOW - DAY })], sts: [], ds: [] };
  assert.deepEqual(roll.evaluate(stateCtx(rows), { min: 10 }, NOW).map((x) => x.tgt), ['deployment/late']);
});

test('job: 최근 Failed 는 발화, Complete 와 하루 지난 Failed 는 비발화', () => {
  const j = (name: string, cond: any) => ({ uid: name, ns: 'app', name, deleting: false, backoffLimit: 3, cond });
  const rows = { jobs: [j('bad', { type: 'Failed', reason: 'BackoffLimitExceeded', at: NOW - MIN }), j('ok', { type: 'Complete', at: NOW }), j('old', { type: 'Failed', at: NOW - 2 * DAY }), j('run', null)] };
  const f = job.evaluate(stateCtx(rows), {}, NOW);
  assert.deepEqual(f.map((x) => x.tgt), ['job/bad']);
  assert.match(f[0]!.body, /backoffLimit 3/);
});

test('cron: 예정 시각에서 min 분 지났는데 lastSchedule 이 못 따라오면 발화', () => {
  const c = (name: string, o: Record<string, any>) => ({ uid: name, ns: 'app', name, deleting: false, suspend: false, nextRun: NOW - 20 * MIN, lastSchedule: null, ...o });
  const rows = { cronjobs: [c('missed', {}), c('ran', { lastSchedule: NOW - 19 * MIN }), c('soon', { nextRun: NOW - 5 * MIN }), c('paused', { suspend: true }), c('none', { nextRun: null })] };
  const f = cron.evaluate(stateCtx(rows), { min: 15 }, NOW);
  assert.deepEqual(f.map((x) => x.tgt), ['cronjob/missed']);
});
