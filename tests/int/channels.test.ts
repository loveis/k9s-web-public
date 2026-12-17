// 채널 실발송 통합 테스트: MailHog·webhook-sink·가짜 Slack/Telegram 에 실제로 보내 수신 내용을 검증한다 (사전 준비: bash tests/support/sinks.sh up)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { channelsApi } from '../../server/src/api/channels.ts';
import { readJson, type ApiCtx } from '../../server/src/api/http.ts';
import { loadConfig } from '../../server/src/config.ts';
import type { Db } from '../../server/src/db/db.ts';
import { createChannels, createDeliverer, type Channels } from '../../server/src/notify/channels/index.ts';
import { loadChannel, saveChannel } from '../../server/src/notify/channels/store.ts';
import { verifyWebhook } from '../../server/src/notify/channels/webhook.ts';
import type { ChannelType, OutboundMsg } from '../../server/src/notify/channels/types.ts';
import { runDigestOnce } from '../../server/src/notify/digest.ts';
import { tempDb, testBox, addUser } from '../unit/helpers.ts';

const MAIL_API = 'http://127.0.0.1:8025';
const WEBHOOK = `http://127.0.0.1:${process.env.WEBHOOK_SINK_PORT ?? 18081}`;
const SLACK = `http://127.0.0.1:${process.env.FAKE_SLACK_PORT ?? 18082}`;
const TELEGRAM = `http://127.0.0.1:${process.env.FAKE_TELEGRAM_PORT ?? 18083}`;
const SLACK_URL = 'https://hooks.slack.com/services/T0ACME/B07K9S/9fK2mQx7Lr';
const TOKEN = '123456789:AAH_abcdefghijklmnopqrstuvwxyz0123456';

// U4 테스트 모드: 저장 URL 은 그대로 두고 보낼 때 origin 만 가짜 서버로 바뀐다
process.env.K9SWEB_TEST_MODE = '1';
process.env.SLACK_BASE_URL = SLACK;
process.env.TELEGRAM_API_BASE = TELEGRAM;

const now = Date.now();
const msg = (o: Partial<OutboundMsg> = {}): OutboundMsg => ({
  id: 0, rule: 'crash', ruleName: '파드 재시작 반복', sev: 'high', state: 'firing', cluster: 'acme-dev-cluster', clusterEnv: 'dev', ns: 'acme-dev',
  target: 'pod/agent-x', title: '파드 재시작 반복', body: 'pod/agent-x CrashLoopBackOff · 10분 안에 5번 재시작', cnt: 5, firstT: now - 21 * 60_000, lastT: now, link: 'https://k9s.example.com/#inbox/1', ...o,
});

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => Promise<T | undefined | false> | T | undefined | false, ms = 10_000, what = 'condition'): Promise<T> {
  const t = Date.now();
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() - t > ms) throw new Error(`timeout waiting for ${what}`);
    await sleep(100);
  }
}
const j = async (url: string, init?: RequestInit): Promise<any> => (await fetch(url, init)).json();
const received = (base: string): Promise<any[]> => j(base + '/__requests');
const clearSinks = async (): Promise<void> => {
  for (const b of [WEBHOOK, SLACK, TELEGRAM]) await fetch(b + '/__requests', { method: 'DELETE' });
  await fetch(MAIL_API + '/api/v1/messages', { method: 'DELETE' });
};
/** RFC 2047 encoded-word (UTF-8, B/Q) 를 풀어 준다 */
const decodeWords = (s: string): string => s.replace(/\?=\s+=\?/g, '?==?').replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=/gi, (_m, e: string, t: string) =>
  e.toUpperCase() === 'B' ? Buffer.from(t, 'base64').toString('utf8') : Buffer.from(t.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_x, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8'));
/** 파트 본문을 Content-Transfer-Encoding 에 맞게 푼다 */
const decodeBody = (p: any): string => {
  const enc = String(p.Headers['Content-Transfer-Encoding']?.[0] ?? '').toLowerCase();
  if (enc === 'base64') return Buffer.from(p.Body, 'base64').toString('utf8');
  if (enc === 'quoted-printable') return Buffer.from((p.Body as string).replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
  return p.Body;
};
const mails = async (): Promise<any[]> => (await j(MAIL_API + '/api/v2/messages')).items;

let db: Db, cleanup: () => void, box: ReturnType<typeof testBox>, ch: Channels, deliver: ReturnType<typeof createDeliverer>;
const setup = (type: ChannelType, config: Record<string, unknown>, secret: string | null = null, on = true): void => saveChannel(db, box, type, { on, config, secret });
const rows = (type: string): any[] => db.prepare('SELECT * FROM deliveries WHERE channel = ? ORDER BY id').all(type);

before(async () => {
  try { await fetch(MAIL_API + '/api/v2/messages'); } catch { throw new Error('sink 가 떠 있지 않습니다. 먼저 bash tests/support/sinks.sh up'); }
  ({ db, cleanup } = tempDb());
  box = testBox();
  ch = createChannels(db, { box, publicOrigin: 'https://k9s.example.com', retryDelaysMs: [60, 60, 60] });
  deliver = ch.deliver;
  await addUser(db, 'kim', 'Pw-pass1!', { role: 'user' });
  db.prepare("UPDATE users SET email = 'kim@example.com' WHERE id = 'kim'").run();
  await addUser(db, 'off', 'Pw-pass1!', { enabled: false });
  db.prepare("UPDATE users SET email = 'off@example.com' WHERE id = 'off'").run();
});
after(() => { ch?.close(); cleanup?.(); });

test('이메일: MailHog 가 multipart/alternative 를 받고 제목이 [k9s] [높음] 형식', async () => {
  await clearSinks();
  setup('email', { smtp: '127.0.0.1:1025', sec: 'none', auth: false, from: 'k9s-alerts@acme.local', fromName: 'k9s web 알림', to: 'ops@example.com', user: true, digest: false, digestHour: 9 });
  db.prepare("INSERT INTO notifications (id,t,first_t,rule,sev,title,dedup_key) VALUES (11,?,?,'crash','high','x','k')").run(now, now);
  const r = await deliver('email', msg({ id: 11 }));
  assert.deepEqual(r, { ok: true });
  const m = (await until(async () => (await mails())[0], 10_000, '메일 도착')) as any;
  assert.equal(decodeWords(m.Content.Headers.Subject[0]), '[k9s] [높음] 파드 재시작 반복 — acme-dev-cluster');
  assert.match(m.Content.Headers['Content-Type'][0], /^multipart\/alternative/);
  const parts = m.MIME.Parts.filter((p: any) => p.Headers['Content-Type']); // MailHog 가 끝 경계를 빈 파트로 보여 준다
  const types = parts.map((p: any) => p.Headers['Content-Type'][0] as string);
  assert.ok(types.some((t: string) => t.startsWith('text/plain')), '텍스트 파트');
  assert.ok(types.some((t: string) => t.startsWith('text/html')), 'HTML 파트');
  assert.match(decodeWords(m.Content.Headers.From[0]), /k9s web 알림.*<k9s-alerts@acme\.local>/);
  const to = m.To.map((t: any) => `${t.Mailbox}@${t.Domain}`).sort();
  assert.deepEqual(to, ['kim@example.com', 'ops@example.com'], '설정 주소 + 활성 사용자 이메일(비활성 제외)');
  const hp = parts.find((p: any) => p.Headers['Content-Type'][0].startsWith('text/html'));
  assert.match(decodeBody(hp), /background:#F04438/);
  assert.match(decodeBody(parts.find((p: any) => p.Headers['Content-Type'][0].startsWith('text/plain'))), /\[높음\] 파드 재시작 반복/);
  const d = rows('email');
  assert.equal(d.length, 1);
  assert.deepEqual([d[0].ok, d[0].attempt, d[0].notification_id], [1, 1, 11]);
  assert.ok(loadChannel(db, box, 'email').lastOkAt);
});

test('이메일: 하루 요약을 켜면 높음만 바로 보내고, 요약은 하루 한 번만 나간다', async () => {
  await clearSinks();
  setup('email', { smtp: '127.0.0.1:1025', sec: 'none', auth: false, from: 'k9s-alerts@acme.local', fromName: 'k9s web 알림', to: 'ops@example.com', user: false, digest: true, digestHour: 0 });
  assert.deepEqual(await deliver('email', msg({ sev: 'mid' })), { ok: true });
  assert.equal((await mails()).length, 0, '보통은 바로 보내지 않는다');
  const hi = await deliver('email', msg({ sev: 'high' }));
  assert.ok(hi.ok);
  await until(async () => (await mails()).length === 1, 10_000, '높음 즉시 메일');
  await clearSinks();

  db.prepare("INSERT INTO clusters (id,name,env,kubeconfig_enc,created_at) VALUES ('c1','prod-main','prod','x',?)").run(now);
  const ins = db.prepare("INSERT INTO notifications (t,first_t,rule,sev,cl,title,body,dedup_key) VALUES (?,?,'r',?,?,?,?,?)");
  ins.run(now - 3600_000, now - 3600_000, 'mid', 'c1', '노드 압박', 'node/n1 MemoryPressure', 'k1');
  ins.run(now - 7200_000, now - 7200_000, 'low', 'c1', '권한 거부 반복', 'kim 삭제 4번', 'k2');
  ins.run(now - 3600_000, now - 3600_000, 'high', 'c1', '높음은 요약 제외', 'x', 'k3');
  ins.run(now - 30 * 3600_000, now - 30 * 3600_000, 'mid', 'c1', '하루 지난 알림', 'x', 'k4');
  assert.equal(await runDigestOnce(db, box, ch, now), 'sent');
  const m = (await until(async () => (await mails())[0], 10_000, '요약 메일')) as any;
  assert.match(decodeWords(m.Content.Headers.Subject[0]), /^\[k9s\] 하루 요약 — .+ · 보통 1건 · 낮음 1건$/);
  const all = m.MIME.Parts.filter((p: any) => p.Headers['Content-Type']).map(decodeBody).join('\n');
  assert.ok(all.includes('prod-main') && all.includes('노드 압박') && !all.includes('높음은 요약 제외') && !all.includes('하루 지난 알림'));
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM digest_runs').get() as { n: number }).n, 1);
  assert.equal(await runDigestOnce(db, box, ch, now + 60_000), 'already');
  await sleep(300);
  assert.equal((await mails()).length, 1, '두 번째는 보내지 않는다');
});

test('웹훅: HMAC 서명이 수신 측에서 검증된다', async () => {
  await clearSinks();
  setup('webhook', { url: `${WEBHOOK}/hook`, fmt: 'json' }, 'whsec_test');
  assert.deepEqual(await deliver('webhook', msg({ id: 0, sev: 'mid' })), { ok: true });
  const [req] = await received(WEBHOOK);
  assert.equal(req.method, 'POST');
  assert.equal(req.url, '/hook');
  const ts = req.headers['x-k9s-timestamp'], sig = req.headers['x-k9s-signature'];
  assert.ok(verifyWebhook('whsec_test', ts, req.body, sig), '서명 검증');
  assert.ok(!verifyWebhook('wrong', ts, req.body, sig));
  const b = JSON.parse(req.body);
  assert.deepEqual([b.event, b.severity, b.cluster, b.namespace, b.count], ['alert', 'mid', 'acme-dev-cluster', 'acme-dev', 5]);
});

test('Slack: 저장은 hooks.slack.com, 전송은 가짜 서버로 가고 페이로드가 맞다', async () => {
  await clearSinks();
  setup('slack', { chan: '#acme-k8s-alerts' }, SLACK_URL);
  assert.deepEqual(await deliver('slack', msg()), { ok: true });
  const [req] = await received(SLACK);
  assert.equal(req.url, '/services/T0ACME/B07K9S/9fK2mQx7Lr');
  const p = JSON.parse(req.body);
  assert.equal(p.channel, '#acme-k8s-alerts');
  assert.equal(p.text, '[높음] 파드 재시작 반복');
  assert.equal(p.attachments[0].color, '#F04438');
  assert.equal(p.attachments[0].text, 'pod/agent-x CrashLoopBackOff · 10분 안에 5번 재시작');
  assert.ok(p.attachments[0].fields.some((f: any) => f.title === '클러스터' && f.value.startsWith('acme-dev-cluster')));
  assert.equal(loadChannel(db, box, 'slack').secret, SLACK_URL, '저장된 URL 은 그대로');
});

test('Telegram: sendMessage 페이로드(HTML, 낮음·보통은 소리 없이)와 getMe', async () => {
  await clearSinks();
  setup('telegram', { chat: '-1001234567890', fmt: 'html', silent: true, bot: '' }, TOKEN);
  assert.ok((await deliver('telegram', msg({ sev: 'low', title: '<포트포워드> 끊김' }))).ok);
  assert.ok((await deliver('telegram', msg({ sev: 'high' }))).ok);
  const [low, high] = (await received(TELEGRAM)).map((r) => ({ url: r.url, p: JSON.parse(r.body) }));
  assert.equal(low!.url, `/bot${TOKEN}/sendMessage`);
  assert.equal(low!.p.chat_id, '-1001234567890');
  assert.equal(low!.p.parse_mode, 'HTML');
  assert.equal(low!.p.disable_notification, true);
  assert.match(low!.p.text, /<b>\[낮음\] &lt;포트포워드&gt; 끊김<\/b>/);
  assert.equal(high!.p.disable_notification, false, '높음은 소리 있게');
  setup('telegram', { chat: '-1001234567890', fmt: 'md', silent: false, bot: '' }, TOKEN);
  await ch.sendOnce('telegram', msg({ title: 'a_b.c' }));
  const md = JSON.parse((await received(TELEGRAM)).at(-1).body);
  assert.equal(md.parse_mode, 'MarkdownV2');
  assert.match(md.text, /a\\_b\\\.c/);
  const me = await (await import('../../server/src/notify/channels/telegram.ts')).telegramGetMe(TOKEN);
  assert.deepEqual(me, { ok: true, bot: '@k9s_fake_bot', name: 'k9s fake' });
});

test('실패하면 1·2·3 차 재시도를 deliveries 에 남긴다 (간격은 테스트용 60ms)', async () => {
  setup('webhook', { url: 'http://127.0.0.1:1/none', fmt: 'json' }, 'k');
  db.prepare('DELETE FROM deliveries').run();
  const r = await deliver('webhook', msg());
  assert.equal(r.ok, false);
  await until(() => rows('webhook').length === 4, 5000, '재시도 3회');
  assert.deepEqual(rows('webhook').map((d) => [d.attempt, d.ok]), [[1, 0], [2, 0], [3, 0], [4, 0]]);
  assert.ok(loadChannel(db, box, 'webhook').lastErr);
  await sleep(300);
  assert.equal(rows('webhook').length, 4, '4번째 이후는 더 시도하지 않는다');
});

test('SSRF: 메타데이터·링크 로컬 웹훅 URL 은 저장돼 있어도 보내지 않는다', async () => {
  const c2 = createChannels(db, { box, retryDelaysMs: [] });
  for (const url of ['http://169.254.169.254/latest/meta-data', 'http://[fe80::1]/x', 'http://metadata.google.internal/']) {
    setup('webhook', { url, fmt: 'json' }, 'k');
    const r = await c2.deliver('webhook', msg());
    assert.equal(r.ok, false, url);
    assert.match(r.err ?? '', /링크 로컬|메타데이터/, url);
  }
});

test('꺼진 채널은 보내지 않고 오류를 돌려준다', async () => {
  setup('slack', { chan: '#a' }, SLACK_URL, false);
  const r = await createChannels(db, { box }).deliver('slack', msg());
  assert.equal(r.ok, false);
  assert.match(r.err ?? '', /꺼져/);
});

test('API: 저장·목록에 비밀이 없고, 테스트 발송이 가짜 Slack 에 도착하며 감사가 남는다', async () => {
  await clearSinks();
  const cfg = loadConfig({});
  let role: 'admin' | 'user' = 'admin';
  const srv: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    const c = {
      req, res, db, box, config: cfg, registry: null, hub: null, auth: { user: { id: 'admin', role }, idHash: 'x' }, ip: '127.0.0.1', reqId: 't', method: req.method ?? 'GET', path,
      url: new URL(req.url ?? '/', 'http://x'), body: () => readJson(req),
    } as unknown as ApiCtx;
    channelsApi.handle(c).then((h) => { if (!h) { res.writeHead(404); res.end('{}'); } });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> => {
    const r = await fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  try {
    const bad = await call('PUT', '/api/notify/channels/slack', { on: true, url: 'https://evil.example.com/x', chan: 'nohash' });
    assert.equal(bad.status, 400);
    assert.deepEqual(Object.keys(bad.json.fields).sort(), ['chan', 'url']);

    const put = await call('PUT', '/api/notify/channels/slack', { on: true, url: SLACK_URL, chan: '#acme-k8s-alerts' });
    assert.equal(put.status, 200);
    assert.equal(put.json.channel.hasSecret, true);
    assert.ok(!JSON.stringify(put.json).includes('9fK2mQx7Lr'), '응답에 비밀 없음');
    const list = await call('GET', '/api/notify/channels');
    assert.ok(!JSON.stringify(list.json).includes('9fK2mQx7Lr'));
    assert.deepEqual(Object.keys(list.json.channels).sort(), ['email', 'slack', 'telegram', 'webhook']);
    assert.equal(list.json.channels.slack.chan, '#acme-k8s-alerts');

    const t = await call('POST', '/api/notify/channels/slack/test', {});
    assert.equal(t.status, 200);
    assert.equal(t.json.detail, '#acme-k8s-alerts');
    const [req] = await received(SLACK);
    assert.equal(JSON.parse(req.body).attachments[0].title.includes('테스트 알림'), true);
    assert.ok(loadChannel(db, box, 'slack').lastOkAt);

    db.prepare("DELETE FROM notify_channels WHERE type = 'webhook'").run();
    const wh = await call('PUT', '/api/notify/channels/webhook', { on: true, url: `${WEBHOOK}/api`, fmt: 'am' });
    assert.equal(wh.status, 200);
    assert.match(wh.json.generatedSecret, /^[0-9a-f]{64}$/, '비밀이 없으면 켤 때 한 번만 생성해 돌려준다');
    const wh2 = await call('PUT', '/api/notify/channels/webhook', { fmt: 'json' });
    assert.equal(wh2.json.generatedSecret, undefined);

    const gm = await call('POST', '/api/notify/channels/telegram/getme', { token: TOKEN });
    assert.deepEqual([gm.status, gm.json.bot], [200, '@k9s_fake_bot']);

    const acts = (db.prepare("SELECT act, tgt, res FROM audit WHERE act LIKE 'notify-%' ORDER BY id").all() as any[]).map((a) => `${a.act}:${a.tgt}:${a.res}`);
    assert.deepEqual(acts, ['notify-channel:Slack:ok', 'notify-test:Slack:ok', 'notify-channel:웹훅:ok', 'notify-channel:웹훅:ok']);

    role = 'user';
    assert.equal((await call('GET', '/api/notify/channels')).status, 403);
    assert.equal((await call('PUT', '/api/notify/channels/slack', { on: false })).status, 403);
  } finally { srv.close(); srv.closeAllConnections(); }
});

// 실제 서비스 발송은 자격 증명이 있을 때만 (가짜 서버 덮어쓰기는 쓰지 않는다)
const REAL_ENV = { ...process.env, SLACK_BASE_URL: undefined, TELEGRAM_API_BASE: undefined };

test('실제 Slack 발송', (t) => {
  if (!process.env.SLACK_WEBHOOK_URL) { console.log('skipped (no SLACK_WEBHOOK_URL)'); return t.skip('skipped (no SLACK_WEBHOOK_URL)'); }
  setup('slack', { chan: '#k9s-test' }, process.env.SLACK_WEBHOOK_URL);
  return createChannels(db, { box, env: REAL_ENV }).sendOnce('slack', msg({ title: 'k9s web 통합 테스트 (실제 Slack)', sev: 'low' })).then((r) => assert.deepEqual(r, { ok: true }));
});

test('실제 Telegram 발송', (t) => {
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) { console.log('skipped (no TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID)'); return t.skip('skipped (no TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID)'); }
  setup('telegram', { chat: process.env.TELEGRAM_CHAT_ID, fmt: 'html', silent: true, bot: '' }, process.env.TELEGRAM_BOT_TOKEN);
  return createChannels(db, { box, env: REAL_ENV }).sendOnce('telegram', msg({ title: 'k9s web 통합 테스트 (실제 Telegram)', sev: 'low' })).then((r) => assert.deepEqual(r, { ok: true }));
});
