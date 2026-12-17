// 공통 정책 단위 테스트: 조용한 시간(서버 TZ), 묶기, 다시 알림, 채널 선택, 정책 검증·저장
import test from 'node:test';
import assert from 'node:assert/strict';
import { channelsFor, hhmmIn, loadPolicy, parsePolicy, quietNow, reAlertDue, savePolicy, serverTz, withinGroup } from '../../server/src/notify/policy.ts';
import { DEFAULT_POLICY } from '../../shared/rules.js';
import { tempDb } from './helpers.ts';

const at = (h: number, m: number): number => Date.UTC(2026, 11, 17, h, m);
const pol = { ...DEFAULT_POLICY };

test('hhmmIn: 같은 순간이 시간대마다 다른 HH:MM 이 된다', () => {
  assert.equal(hhmmIn('UTC', at(13, 5)), '13:05');
  assert.equal(hhmmIn('Asia/Seoul', at(13, 5)), '22:05');
});

test('quietNow: 자정을 넘는 22:00–08:00 구간을 서버 TZ 로 판정한다', () => {
  assert.equal(quietNow(pol, 'Asia/Seoul', at(13, 0)), true, '22:00 KST');
  assert.equal(quietNow(pol, 'Asia/Seoul', at(22, 30)), true, '07:30 KST');
  assert.equal(quietNow(pol, 'Asia/Seoul', at(23, 0)), false, '08:00 KST 는 구간 밖');
  assert.equal(quietNow(pol, 'Asia/Seoul', at(3, 0)), false, '12:00 KST');
  assert.equal(quietNow(pol, 'UTC', at(13, 0)), false, '같은 순간이 UTC 로는 낮');
  assert.equal(quietNow({ ...pol, quiet: false }, 'Asia/Seoul', at(13, 0)), false);
  assert.equal(quietNow({ quiet: true, qf: '09:00', qt: '18:00' }, 'UTC', at(12, 0)), true, '같은 날 구간');
});

test('withinGroup: grp 분 안이면 묶고, 0 이면 묶지 않는다', () => {
  assert.equal(withinGroup({ grp: 10 }, at(3, 0), at(3, 9)), true);
  assert.equal(withinGroup({ grp: 10 }, at(3, 0), at(3, 10)), false);
  assert.equal(withinGroup({ grp: 0 }, at(3, 0), at(3, 0)), false);
});

test('reAlertDue: re 분마다, 0 이면 안 함, override 는 정책과 무관', () => {
  assert.equal(reAlertDue({ re: 60 }, at(3, 0), at(3, 59)), false);
  assert.equal(reAlertDue({ re: 60 }, at(3, 0), at(4, 0)), true);
  assert.equal(reAlertDue({ re: 0 }, at(3, 0), at(23, 0)), false);
  assert.equal(reAlertDue({ re: 0 }, at(3, 0), at(3, 0) + 86_400_000, 86_400_000), true, 'cert 하루 한 번');
  assert.equal(reAlertDue({ re: 60 }, null, at(4, 0)), false);
});

const chs = { slack: { on: true }, telegram: { on: false }, email: { on: true }, browser: { on: true, high: true } };
test('channelsFor: 켜진 채널 ∩ 규칙 채널, 브라우저 "높음만"', () => {
  const o = { ruleChannels: ['browser', 'slack', 'telegram'], channels: chs, pol: { ...pol, quiet: false }, tz: 'UTC', now: at(3, 0) };
  assert.deepEqual(channelsFor({ ...o, sev: 'high' }), ['app', 'browser', 'slack']);
  assert.deepEqual(channelsFor({ ...o, sev: 'mid' }), ['app', 'slack'], '브라우저는 높음만, telegram 은 꺼짐');
});

test('channelsFor: 조용한 시간에는 앱만, 높음 예외(qhigh)면 그대로', () => {
  const o = { ruleChannels: ['slack'], channels: chs, pol, tz: 'Asia/Seoul', now: at(13, 0) };
  assert.deepEqual(channelsFor({ ...o, sev: 'mid' }), ['app']);
  assert.deepEqual(channelsFor({ ...o, sev: 'high' }), ['app', 'slack']);
  assert.deepEqual(channelsFor({ ...o, sev: 'high', pol: { ...pol, qhigh: false } }), ['app']);
});

test('parsePolicy: 디자인 검증 문구와 범위', () => {
  const ok = parsePolicy({ ...pol });
  assert.ok(ok.ok);
  assert.equal(parsePolicy({ ...pol, grp: 121 }).ok, false);
  assert.equal(parsePolicy({ ...pol, re: -1 }).ok, false);
  assert.equal(parsePolicy({ ...pol, qf: '9:00' }).ok, false);
  const same = parsePolicy({ ...pol, qf: '22:00', qt: '22:00' });
  assert.equal(same.ok, false);
  assert.equal(parsePolicy({ ...pol, quiet: false, qf: '22:00', qt: '22:00' }).ok, true, '꺼져 있으면 같아도 허용');
});

test('loadPolicy/savePolicy: 기본값과 저장·재읽기', () => {
  const t = tempDb();
  try {
    assert.deepEqual(loadPolicy(t.db), DEFAULT_POLICY);
    savePolicy(t.db, { ...pol, grp: 30, quiet: false });
    assert.equal(loadPolicy(t.db).grp, 30);
    assert.equal(loadPolicy(t.db).quiet, false);
  } finally { t.cleanup(); }
});

test('serverTz: env TZ 가 우선이고 잘못된 값은 기본 시간대로 되돌린다', () => {
  assert.equal(serverTz('Asia/Seoul'), 'Asia/Seoul');
  assert.notEqual(serverTz('Not/AZone'), 'Not/AZone');
});
