// 알림 화면의 순수 보조 함수(web/js/notify/pure.js) 단위 시험
import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error 브라우저용 JS 모듈 (타입 선언 없음)
import { chBody, emMsg, mergeItem, normItem, ruleBody, testSummary } from '../../web/js/notify/pure.js';
import { emHtml, emModel } from '../../shared/email-tpl.js';

const item = (id: number, t: number, rd = false) => ({ id, t, f: t - 1000, rule: 'crash', sev: 'high', cl: 'c1', tgt: 'pod/x', ns: 'default', title: '파드 재시작 반복', body: 'b', u: '', st: 'firing', rt: null, cnt: 1, ch: ['app'], rd });

test('normItem: id 는 문자열, rd boolean 은 사용자 id 배열', () => {
  assert.deepEqual(normItem(item(7, 5, true), 'admin').rd, ['admin']);
  assert.deepEqual(normItem(item(7, 5, false), 'admin').rd, []);
  assert.equal(normItem(item(7, 5), 'admin').id, '7');
});

test('mergeItem: 새 항목은 최신순으로 넣고, 같은 id 는 갈아 끼우며 이전 읽음 상태를 알려 준다', () => {
  const list: any[] = [];
  assert.deepEqual(mergeItem(list, item(1, 100, true), 'u', 300), { isNew: true, prevRead: false });
  mergeItem(list, item(2, 200), 'u', 300);
  assert.deepEqual(list.map((n) => n.id), ['2', '1']);
  const r = mergeItem(list, item(1, 300, false), 'u', 300); // 해결 뒤 다시 안 읽음
  assert.deepEqual(r, { isNew: false, prevRead: true });
  assert.deepEqual(list.map((n) => n.id), ['1', '2']);
  assert.equal(list[0].rd.length, 0);
});

test('mergeItem: max 건을 넘기면 오래된 것부터 잘린다', () => {
  const list: any[] = [];
  for (let i = 1; i <= 5; i++) mergeItem(list, item(i, i), 'u', 3);
  assert.deepEqual(list.map((n) => n.id), ['5', '4', '3']);
});

test('chBody: 읽기 전용 상태값은 빼고, browser 는 on/high 만 보낸다', () => {
  assert.deepEqual(chBody('slack', { on: true, chan: '#a', url: '', ok: 5, err: null, hasSecret: true }), { on: true, chan: '#a', url: '' });
  assert.deepEqual(chBody('browser', { on: true, high: false, ok: 1 }), { on: true, high: false });
});

test('ruleBody: 클러스터 범위가 없는 규칙은 scope 를 보내지 않는다', () => {
  const r = { on: true, sev: 'mid', to: 'admin', p: { n: 3 }, scope: 'all', ch: { browser: true, slack: false, extra: 1 } };
  assert.deepEqual(ruleBody(r, false), { on: true, sev: 'mid', to: 'admin', p: { n: 3 }, ch: { browser: true, slack: false, telegram: false, email: false, webhook: false } });
  assert.equal(ruleBody(r, true).scope, 'all');
});

test('testSummary: 채널별 성공·실패 문구, 결과가 없으면 앱 알림함만', () => {
  const lb = { slack: 'Slack', email: '이메일' };
  assert.equal(testSummary([{ channel: 'slack', ok: true }, { channel: 'email', ok: false, err: '연결 거절' }], lb), 'Slack 성공 · 이메일 실패 (연결 거절)');
  assert.match(testSummary([], lb), /앱 알림함에만/);
});

test('emMsg → shared/email-tpl.js: 조건 문구에 규칙 값이 들어가고 링크가 알림함을 가리킨다', () => {
  const rule = { name: '파드 재시작 반복', cond: '{min}분 안에 {n}번 넘게 재시작', p: { n: 3, min: 10 } };
  const msg = emMsg(item(9, 2000), { name: 'dev', env: 'dev' }, rule, 'http://h');
  assert.equal(msg.cond, '10분 안에 3번 넘게 재시작');
  assert.equal(msg.link, 'http://h/#inbox/9');
  const m = emModel({ kind: 'instant', cfg: { from: 'a@b.co' }, msg, ctx: { pol: {}, toLabel: '관리자만', host: 'h', base: 'http://h' } });
  assert.match(m.subj, /^\[k9s\] \[높음\] 파드 재시작 반복 — dev$/);
  assert.match(emHtml(m), /10분 안에 3번 넘게 재시작/);
});
