// 재기동 뒤 재시도 복구: 실패로 끝난 발송의 남은 재시도만 다시 예약되는지 확인
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createChannels } from '../../server/src/notify/channels/index.ts';
import { saveChannel } from '../../server/src/notify/channels/store.ts';
import { tempDb, testBox } from './helpers.ts';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

test('resume: 창 안의 실패만 이어서 재시도하고 성공·소진·오래된 실패는 건너뛴다', async () => {
  const got: string[] = [];
  const srv = createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { got.push(JSON.parse(b).title ?? b); res.end('ok'); }); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const { db, cleanup } = tempDb();
  try {
    const box = testBox();
    saveChannel(db, box, 'webhook', { on: true, config: { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/h`, fmt: 'json' }, secret: 'k' });
    const now = Date.now();
    const ins = db.prepare("INSERT INTO notifications (id,t,first_t,rule,sev,title,dedup_key) VALUES (?,?,?,'crash','high',?,?)");
    const del = db.prepare('INSERT INTO deliveries (notification_id, channel, t, ok, attempt, err) VALUES (?,?,?,?,?,?)');
    for (const id of [1, 2, 3, 4]) ins.run(id, now, now, `n${id}`, `k${id}`);
    del.run(1, 'webhook', now - 10, 0, 1, 'boom');            // 재시도 대기 중 -> 복구
    del.run(2, 'webhook', now - 10, 0, 1, 'boom'); del.run(2, 'webhook', now - 5, 1, 2, null); // 이미 성공
    del.run(3, 'webhook', now - 10, 0, 4, 'boom');            // 4번째까지 소진
    del.run(4, 'webhook', now - 3_600_000, 0, 1, 'boom');     // 한 시간 전 실패 -> 창 밖
    const ch = createChannels(db, { box, env: { K9SWEB_TEST_MODE: '1' }, retryDelaysMs: [50, 50, 50] });
    assert.equal(ch.resume(now), 1);
    await sleep(300);
    ch.close();
    assert.deepEqual(got, ['n1']);
    const r = db.prepare('SELECT attempt, ok FROM deliveries WHERE notification_id = 1 ORDER BY id').all();
    assert.deepEqual(r, [{ attempt: 1, ok: 0 }, { attempt: 2, ok: 1 }]);
  } finally { srv.close(); cleanup(); }
});
