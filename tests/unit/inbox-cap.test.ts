// 알림함 전체 300건 상한(capInbox): 해결된 것부터, 오래된 것부터 지우고 활성 알림은 마지막까지 남긴다
import test from 'node:test';
import assert from 'node:assert/strict';
import { INBOX_MAX } from '../../shared/rules.js';
import { capInbox, insertNotif } from '../../server/src/notify/inbox.ts';
import type { Db } from '../../server/src/db/db.ts';
import { tempDb } from './helpers.ts';

const add = (db: Db, i: number, state: 'firing' | 'resolved', t: number): void => {
  insertNotif(db, { t, firstT: t, rule: 'crash', sev: 'high', cl: 'c1', tgt: `pod/p${i}`, ns: 'ns', title: 't', body: 'b', actor: '', state, resolvedT: state === 'resolved' ? t : null, cnt: 1, sentTo: ['app'], dedupKey: `k${i}`, lastSentT: t });
};
const count = (db: Db, w = '1=1'): number => (db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE ${w}`).get() as { n: number }).n;

test('상한은 300건이다', () => assert.equal(INBOX_MAX, 300));

test('300건을 넘기면 해결된 오래된 것부터 지우고, 활성 알림은 해결된 것이 남아 있는 동안 지우지 않는다', () => {
  const t = tempDb();
  try {
    // 활성 100건(가장 오래됨) + 해결 200건 = 300 → 상한 이내라 그대로
    for (let i = 0; i < 100; i++) add(t.db, i, 'firing', 1000 + i);
    for (let i = 100; i < 300; i++) add(t.db, i, 'resolved', 5000 + i);
    assert.equal(count(t.db), INBOX_MAX);
    // 해결 25건 더 → 가장 오래된 해결 25건이 지워진다 (활성은 더 오래됐어도 남는다)
    for (let i = 300; i < 325; i++) add(t.db, i, 'resolved', 9000 + i);
    assert.equal(count(t.db), INBOX_MAX);
    assert.equal(count(t.db, "state='firing'"), 100);
    assert.equal(count(t.db, "tgt IN ('pod/p100','pod/p124')"), 0, '가장 오래된 해결 알림이 지워짐');
    assert.equal(count(t.db, "tgt IN ('pod/p125','pod/p324')"), 2, '새로운 해결 알림은 남음');
  } finally { t.cleanup(); }
});

test('해결된 알림이 모자라면 활성 중 가장 오래된 것이 지워지고, 직접 호출은 지운 개수를 돌려준다', () => {
  const t = tempDb();
  try {
    for (let i = 0; i < 305; i++) add(t.db, i, 'firing', 1000 + i);
    assert.equal(count(t.db), INBOX_MAX);
    assert.equal(count(t.db, "tgt = 'pod/p0'"), 0);
    assert.equal(count(t.db, "tgt = 'pod/p304'"), 1);
    assert.equal(capInbox(t.db), 0);
    assert.equal(capInbox(t.db, 290), 10);
    assert.equal(count(t.db), 290);
  } finally { t.cleanup(); }
});
