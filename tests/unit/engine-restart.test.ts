// 알림 엔진: 재기동 grace(60초 동안은 상태만 맞추고 발송 없음), 다시 알림·복구·묶기·조용한 시간·인박스 푸시
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeAudit } from '../../server/src/audit/audit.ts';
import { getNotif } from '../../server/src/notify/inbox.ts';
import { INBOX_MAX } from '../../shared/rules.js';
import { clusterRow, countRows, crashPod, enableChannel, FakeDeliverer, FakeRegistry, makeEngine, okPod } from './notify-fakes.ts';
import { addCluster, tempDb } from './helpers.ts';

const MIN = 60_000;

test('발화: crash 알림이 DB 에 생기고 켜진 채널로 한 번 발송된다', async () => {
  const t = tempDb();
  try {
    enableChannel(t.db, 'slack');
    const h = makeEngine(t.db);
    h.reg.set('c1', 'pods', [crashPod('api-0'), okPod('web-0')]);
    await h.engine.tick(); await h.engine.idle();
    assert.equal(countRows(t.db, "state='firing'"), 1);
    assert.deepEqual(h.del.calls.map((c) => c.type), ['slack']);
    const m = h.del.calls[0]!.msg;
    assert.equal(m.rule, 'crash'); assert.equal(m.state, 'firing'); assert.equal(m.target, 'pod/api-0'); assert.equal(m.cluster, 'c1'); assert.equal(m.ns, 'app');
    const row = getNotif(t.db, m.id)!;
    assert.deepEqual(row.sentTo, ['app', 'slack'].filter((x) => row.sentTo.includes(x)));
    assert.ok(row.sentTo.includes('slack'), '성공한 채널은 sent_to 에 기록');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS n FROM deliveries WHERE ok = 1').get() as { n: number }).n, 1);
    await h.engine.tick(); await h.engine.idle();
    assert.equal(h.del.calls.length, 1, '같은 조건은 다시 보내지 않는다');
    h.engine.stop();
  } finally { t.cleanup(); }
});

test('재기동 grace: 같은 조건은 재발송하지 않고, 새 조건은 조용히 기록하고, 사라진 조건은 조용히 해결한다', async () => {
  const t = tempDb();
  try {
    enableChannel(t.db, 'slack');
    const clock = { t: Date.UTC(2026, 11, 17, 3, 0, 0) };
    const reg = new FakeRegistry([clusterRow('c1')]);
    reg.set('c1', 'pods', [crashPod('old-a'), crashPod('old-b')]);
    const a = makeEngine(t.db, { clock, reg });
    await a.engine.tick(); await a.engine.idle();
    assert.equal(a.del.calls.length, 2);
    a.engine.stop();

    // 서버 재기동: 같은 DB, 새 엔진, 60초 grace
    clock.t += 5 * MIN;
    reg.set('c1', 'pods', [crashPod('old-a'), crashPod('brand-new')]); // old-b 는 복구, brand-new 는 새로 발생
    const del2 = new FakeDeliverer();
    const b = makeEngine(t.db, { clock, reg, del: del2, graceMs: 60_000, resolveDelayMs: 0 });
    clock.t += 10_000;
    await b.engine.tick(); await b.engine.idle();
    assert.equal(del2.calls.length, 0, 'grace 동안은 아무것도 보내지 않는다');
    const rows = t.db.prepare('SELECT tgt, state, cnt FROM notifications ORDER BY tgt').all() as { tgt: string; state: string; cnt: number }[];
    assert.deepEqual(rows, [
      { tgt: 'pod/brand-new', state: 'firing', cnt: 1 },
      { tgt: 'pod/old-a', state: 'firing', cnt: 1 },
      { tgt: 'pod/old-b', state: 'resolved', cnt: 1 },
    ]);

    // grace 가 끝난 뒤: 다시 알림 간격(60분) 전에는 조용하다
    clock.t += 60_000;
    await b.engine.tick(); await b.engine.idle();
    assert.equal(del2.calls.length, 0);
    assert.equal(countRows(t.db), 3);
    b.engine.stop();
  } finally { t.cleanup(); }
});

test('다시 알림: 정책 간격이 지나면 횟수를 올리고 한 번 더 보낸다', async () => {
  const t = tempDb();
  try {
    enableChannel(t.db, 'slack');
    const h = makeEngine(t.db, { policy: { re: 60 } });
    h.reg.set('c1', 'pods', [crashPod('api-0')]);
    await h.engine.tick(); await h.engine.idle();
    h.clock.t += 59 * MIN; await h.engine.tick(); await h.engine.idle();
    assert.equal(h.del.calls.length, 1);
    h.clock.t += 2 * MIN; await h.engine.tick(); await h.engine.idle();
    assert.equal(h.del.calls.length, 2);
    assert.equal((t.db.prepare('SELECT cnt FROM notifications').get() as { cnt: number }).cnt, 2);
    h.engine.stop();
  } finally { t.cleanup(); }
});

test('복구: 조건이 사라지면 해결 처리하고 "복구됨" 을 같은 채널로 보낸다 (resolve=false 면 보내지 않음)', async () => {
  for (const resolve of [true, false]) {
    const t = tempDb();
    try {
      enableChannel(t.db, 'slack');
      const h = makeEngine(t.db, { policy: { resolve } });
      h.reg.set('c1', 'pods', [crashPod('api-0')]);
      await h.engine.tick(); await h.engine.idle();
      h.reg.set('c1', 'pods', [okPod('api-0')]);
      h.clock.t += MIN;
      await h.engine.tick(); await h.engine.idle();
      const row = t.db.prepare('SELECT state, resolved_t FROM notifications').get() as { state: string; resolved_t: number | null };
      assert.equal(row.state, 'resolved');
      assert.equal(row.resolved_t, h.clock.t);
      assert.equal(h.del.calls.filter((c) => c.msg.state === 'resolved').length, resolve ? 1 : 0, `resolve=${resolve}`);
      h.engine.stop();
    } finally { t.cleanup(); }
  }
});

test('깜빡임 방지: 조건이 잠깐 사라졌다 돌아오면 해결·재발화하지 않는다', async () => {
  const t = tempDb();
  try {
    const h = makeEngine(t.db, { resolveDelayMs: 60_000 });
    h.reg.set('c1', 'pods', [crashPod('api-0')]);
    await h.engine.tick();
    h.reg.set('c1', 'pods', [okPod('api-0')]); h.clock.t += 15_000; await h.engine.tick();
    assert.equal(countRows(t.db, "state='firing'"), 1);
    h.reg.set('c1', 'pods', [crashPod('api-0')]); h.clock.t += 15_000; await h.engine.tick();
    h.reg.set('c1', 'pods', [okPod('api-0')]); h.clock.t += 15_000; await h.engine.tick();
    h.clock.t += 61_000; await h.engine.tick();
    assert.equal(countRows(t.db), 1, '새 알림이 생기지 않았다');
    assert.equal(countRows(t.db, "state='resolved'"), 1);
    h.engine.stop();
  } finally { t.cleanup(); }
});

test('동기화 전(rows null)이거나 연결이 끊긴 동안에는 해결로 보지 않는다', async () => {
  const t = tempDb();
  try {
    const h = makeEngine(t.db);
    h.reg.set('c1', 'pods', [crashPod('api-0')]);
    await h.engine.tick();
    const rt = h.reg.runtime.bind(h.reg);
    h.reg.runtime = (cid: string) => { const r = rt(cid) as any; r.store.get = () => ({ state: 'error', rows: new Map() }); return r; };
    h.clock.t += 5 * MIN; await h.engine.tick();
    assert.equal(countRows(t.db, "state='firing'"), 1);
    h.engine.stop();
  } finally { t.cleanup(); }
});

test('감사 훅: 운영 쓰기가 알림이 되고 묶기 시간 안에서는 횟수만 오른다', async () => {
  const t = tempDb();
  try {
    addCluster(t.db, 'cp'); t.db.prepare("UPDATE clusters SET name='acme-prod', env='prod' WHERE id='cp'").run();
    enableChannel(t.db, 'slack');
    const reg = new FakeRegistry([clusterRow('cp', { name: 'acme-prod', env: 'prod' })]);
    const h = makeEngine(t.db, { reg, policy: { grp: 10 } });
    const ev = { act: 'delete', u: 'lee.ops', tgt: 'pod/collector-1', ns: 'prod', cl: 'acme-prod', res: 'ok' as const };
    writeAudit(t.db, ev, h.clock.t);
    h.clock.t += 3 * MIN; writeAudit(t.db, ev, h.clock.t);
    await h.engine.idle();
    const row = t.db.prepare('SELECT rule, cnt, cl, sev FROM notifications').get() as { rule: string; cnt: number; cl: string; sev: string };
    assert.deepEqual(row, { rule: 'prodw', cnt: 2, cl: 'cp', sev: 'mid' });
    assert.equal(h.del.calls.length, 1, '묶인 알림은 다시 보내지 않는다');
    h.clock.t += 11 * MIN; writeAudit(t.db, ev, h.clock.t);
    assert.equal(countRows(t.db), 2, '묶기 시간이 지나면 새 알림');
    await h.engine.idle();
    h.engine.stop();
  } finally { t.cleanup(); }
});

test('감사 훅: 끈 규칙은 발화하지 않고, 엔진을 멈추면 훅이 해제된다', () => {
  const t = tempDb();
  try {
    const h = makeEngine(t.db);
    t.db.prepare("UPDATE notify_rules SET enabled = 0 WHERE id = 'lfail'").run();
    writeAudit(t.db, { act: 'locked', u: 'admin' });
    assert.equal(countRows(t.db), 0);
    t.db.prepare("UPDATE notify_rules SET enabled = 1 WHERE id = 'lfail'").run();
    h.engine.stop();
    writeAudit(t.db, { act: 'locked', u: 'admin' });
    assert.equal(countRows(t.db), 0, 'stop 뒤에는 듣지 않는다');
  } finally { t.cleanup(); }
});

test('조용한 시간: 외부 채널은 막고 앱 알림함에만 쌓되, 높음은 예외로 보낸다', async () => {
  const t = tempDb();
  try {
    enableChannel(t.db, 'slack'); enableChannel(t.db, 'telegram');
    const clock = { t: Date.UTC(2026, 11, 17, 14, 0, 0) }; // 23:00 KST
    const h = makeEngine(t.db, { clock, policy: { quiet: true, qf: '22:00', qt: '08:00', qhigh: true } });
    t.db.prepare("UPDATE notify_rules SET channels = '[\"slack\"]' WHERE id IN ('pend','crash')").run();
    (h.engine as unknown as { tz: string }).tz = 'Asia/Seoul';
    h.reg.set('c1', 'pods', [crashPod('hi'), { ...okPod('mid'), phase: 'Pending', status: 'Pending', pendingSince: clock.t - 30 * MIN }]);
    await h.engine.tick(); await h.engine.idle();
    assert.deepEqual(h.del.calls.map((c) => `${c.msg.rule}:${c.type}`), ['crash:slack']);
    assert.equal(countRows(t.db), 2, '두 건 모두 알림함에는 있다');
    h.engine.stop();
  } finally { t.cleanup(); }
});

test('끈 규칙은 평가하지 않고, 규칙을 끄면 활성 알림이 조용히 해결된다', async () => {
  const t = tempDb();
  try {
    enableChannel(t.db, 'slack');
    const h = makeEngine(t.db);
    h.reg.set('c1', 'pods', [crashPod('a')]);
    await h.engine.tick(); await h.engine.idle();
    h.engine.resolveRule('crash'); await h.engine.idle();
    assert.equal(countRows(t.db, "state='resolved'"), 1);
    assert.equal(h.del.calls.filter((c) => c.msg.state === 'resolved').length, 0);
    t.db.prepare("UPDATE notify_rules SET enabled = 0 WHERE id = 'crash'").run();
    h.reg.set('c1', 'pods', [crashPod('b')]);
    await h.engine.tick();
    assert.equal(countRows(t.db), 1);
    h.engine.stop();
  } finally { t.cleanup(); }
});

test('수동 해결: 조건이 남아 있어도 사라질 때까지 다시 만들지 않는다', async () => {
  const t = tempDb();
  try {
    const h = makeEngine(t.db);
    h.reg.set('c1', 'pods', [crashPod('a')]);
    await h.engine.tick();
    const id = (t.db.prepare('SELECT id FROM notifications').get() as { id: number }).id;
    assert.equal(h.engine.resolveManual(id)!.state, 'resolved');
    h.clock.t += MIN; await h.engine.tick();
    assert.equal(countRows(t.db), 1, '조건이 남아 있어도 새 알림을 만들지 않는다');
    h.reg.set('c1', 'pods', [okPod('a')]); await h.engine.tick();
    h.reg.set('c1', 'pods', [crashPod('a')]); await h.engine.tick();
    assert.equal(countRows(t.db), 2, '한 번 사라졌다 다시 생기면 새 알림');
    assert.equal(h.engine.resolveManual(99999), null);
    h.engine.stop();
  } finally { t.cleanup(); }
});

test('발송 실패는 deliveries 에 기록하고 sent_to 에는 넣지 않는다 (앱 알림은 영향 없음)', async () => {
  const t = tempDb();
  try {
    enableChannel(t.db, 'slack'); enableChannel(t.db, 'telegram');
    const del = new FakeDeliverer(); del.fail.add('slack');
    const h = makeEngine(t.db, { del });
    h.reg.set('c1', 'pods', [crashPod('a')]);
    await h.engine.tick(); await h.engine.idle();
    const row = t.db.prepare('SELECT sent_to FROM notifications').get() as { sent_to: string };
    assert.ok(!JSON.parse(row.sent_to).includes('slack'));
    assert.ok(JSON.parse(row.sent_to).includes('telegram'));
    const d = t.db.prepare('SELECT channel, ok, err FROM deliveries ORDER BY channel').all();
    assert.deepEqual(d, [{ channel: 'slack', ok: 0, err: 'boom' }, { channel: 'telegram', ok: 1, err: null }]);
    h.engine.stop();
  } finally { t.cleanup(); }
});

test('인박스 푸시: 볼 수 있는 사용자에게만 {n} 이 가고, 삭제된 클러스터의 알림은 해결된다', async () => {
  const t = tempDb();
  try {
    addCluster(t.db, 'c1');
    t.db.prepare("INSERT INTO users (id,name,role,pw_hash,created_at) VALUES ('admin','a','admin','x',1),('kim','k','user','x',1),('other','o','user','x',1)").run();
    t.db.prepare("INSERT INTO grants VALUES ('kim','c1','view')").run();
    const h = makeEngine(t.db);
    h.hub.users = [{ id: 'admin', role: 'admin' }, { id: 'kim', role: 'user' }, { id: 'other', role: 'user' }];
    h.reg.set('c1', 'pods', [crashPod('a')]);
    await h.engine.tick();
    assert.deepEqual(h.hub.pushes.map((p) => p.user).sort(), ['admin', 'kim']);
    const n = h.hub.pushes[0]!.n;
    assert.equal(n.rule, 'crash'); assert.equal(n.st, 'firing'); assert.equal(n.rd, false); assert.equal(n.tgt, 'pod/a');
    h.reg.clusters = [];
    h.hub.pushes = []; h.clock.t += MIN;
    await h.engine.tick();
    assert.equal(countRows(t.db, "state='resolved'"), 1);
    assert.ok(h.hub.pushes.some((p) => p.n.st === 'resolved'));
    h.engine.stop();
  } finally { t.cleanup(); }
});

test('알림함은 300건을 넘지 않고 해결된 오래된 것부터 지운다', async () => {
  const t = tempDb();
  try {
    const h = makeEngine(t.db);
    const pods = Array.from({ length: INBOX_MAX + 20 }, (_, i) => crashPod(`p${i}`));
    h.reg.set('c1', 'pods', pods);
    await h.engine.tick();
    assert.equal(countRows(t.db), INBOX_MAX);
    h.engine.stop();
  } finally { t.cleanup(); }
});
