// 통합: 실제 클러스터(docker-desktop)의 crashloop fixture 가 알림 엔진을 거쳐 알림함 API·WebSocket·가짜 Deliverer 까지 도달한다
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { prepareCluster, registerCluster, startApp, until, userCookie, userCookieWithoutGrant, type App } from './harness.ts';
import { enableChannel } from '../unit/notify-fakes.ts';
import type { ChannelType, OutboundMsg } from '../../server/src/notify/types.ts';

let app: App, admin: string, cid: string, viewer: string, stranger: string;
const sent: { type: ChannelType; msg: OutboundMsg }[] = [];
const csrf = { body: {} };
let crashMsg: any;

before(async () => {
  const kc = prepareCluster();
  app = await startApp({ notify: { deliver: async (type, msg) => { sent.push({ type, msg }); return { ok: true }; }, tickMs: 500, graceMs: 0, resolveDelayMs: 0 } });
  admin = await app.login('admin', 'Admin-pass1!');
  enableChannel(app.db, 'slack'); // 가짜 Deliverer 로 나가는 채널
  cid = await registerCluster(app, admin, kc);
  viewer = await userCookie(app, 'viewer', { [cid]: 'view' });
  stranger = await userCookieWithoutGrant(app, 'stranger', cid);
});
after(async () => { await app.stop(); app.cleanup(); });

const inbox = async (cookie: string, q = ''): Promise<any> => (await app.call('GET', `/api/inbox${q}`, { cookie })).json;
const crashItem = (items: any[]): any => items.find((n) => n.rule === 'crash' && String(n.tgt).startsWith('pod/crashloop') && n.ns === 'k9sweb-fx');

test('설정 화면 데이터: 22개 규칙, pfd 는 측정 불가, 서버 시간대와 정책이 온다', async () => {
  const r = await app.call('GET', '/api/notify', { cookie: admin });
  assert.equal(r.status, 200);
  assert.equal(r.json.rules.length, 22);
  assert.match(r.json.rules.find((x: any) => x.id === 'pfd').unmeasurable, /측정 불가/);
  assert.equal(r.json.rules.find((x: any) => x.id === 'crash').on, true);
  assert.equal(r.json.rules.find((x: any) => x.id === 'cpu').on, false);
  assert.equal(typeof r.json.timezone, 'string');
  assert.equal(r.json.policy.grp, 10);
  assert.equal((await app.call('GET', '/api/notify', { cookie: viewer })).status, 403, '관리자만');
});

test('crashloop fixture 가 알림함과 WebSocket 과 가짜 Deliverer 에 도달한다', async () => {
  const ws = await app.ws(admin);
  try {
    const pushed = await ws.wait((m) => m.t === 'inbox' && m.n?.rule === 'crash' && String(m.n.tgt).startsWith('pod/crashloop'), 150_000);
    assert.equal(pushed.n.st, 'firing'); assert.equal(pushed.n.sev, 'high'); assert.equal(pushed.n.cl, cid); assert.equal(pushed.n.rd, false);
    const item = await until(async () => crashItem((await inbox(admin)).items), 30_000, 'crash 알림');
    assert.equal(item.title, '파드 재시작 반복');
    assert.match(item.body, /CrashLoopBackOff|재시작/);
    await app.engine!.idle();
    const out = await until(() => sent.find((s) => s.msg.rule === 'crash' && s.msg.target.startsWith('pod/crashloop')), 15_000, 'Deliverer 호출');
    crashMsg = out.msg;
    assert.equal(out.type, 'slack'); assert.equal(out.msg.state, 'firing'); assert.equal(out.msg.ns, 'k9sweb-fx'); assert.equal(out.msg.sev, 'high');
    assert.equal(out.msg.cluster, 'docker-desktop-it'); assert.equal(out.msg.clusterEnv, 'local');
    const dup = sent.filter((s) => s.msg.rule === 'crash' && s.msg.target === out.msg.target).length;
    assert.equal(dup, 1, '같은 조건은 한 번만 보낸다');
  } finally { ws.close(); }
});

test('가시성: grant 가 있는 사용자는 보이고 없는 사용자는 안 보이며, 읽음 처리가 미읽음 수를 줄인다', async () => {
  const mine = await inbox(viewer);
  const item = crashItem(mine.items);
  assert.ok(item, 'view 권한자에게 보임');
  assert.ok(mine.unread >= 1);
  assert.equal(crashItem((await inbox(stranger)).items), undefined, 'grant 없음');
  // 보안 규칙은 관리자에게만
  assert.ok(!mine.items.some((n: any) => n.rule === 'lfail' || n.rule === 'prodw'));
  const before = mine.unread;
  assert.equal((await app.call('POST', `/api/inbox/${item.id}/read`, { cookie: viewer, ...csrf })).status, 200);
  const after = await inbox(viewer);
  assert.equal(after.unread, before - 1);
  assert.equal(crashItem(after.items).rd, true);
  assert.equal((await app.call('POST', `/api/inbox/${item.id}/read`, { cookie: stranger, ...csrf })).status, 404, '못 보는 알림은 404');
  assert.equal((await app.call('POST', '/api/inbox/read-all', { cookie: viewer, ...csrf })).json.unread, 0);
  assert.equal((await inbox(viewer)).unread, 0);
  assert.ok((await inbox(viewer, '?f=unread')).items.length === 0);
  assert.ok(crashItem((await inbox(viewer, '?sev=high&st=firing&q=crashloop')).items), '필터');
});

test('개인 끄기: 보통 알림은 끌 수 있고 높음은 못 끈다', async () => {
  assert.equal((await app.call('PUT', '/api/me/mute', { cookie: viewer, body: { rule: 'crash', on: true } })).status, 400, '높음');
  const r = await app.call('PUT', '/api/me/mute', { cookie: viewer, body: { rule: 'pend', on: true } });
  assert.equal(r.status, 200);
  assert.ok(r.json.mute.pend > 0);
  assert.equal((await app.call('PUT', '/api/me/mute', { cookie: viewer, body: { rule: 'nope', on: true } })).status, 400);
  assert.equal((await app.call('PUT', '/api/me/mute', { cookie: viewer, body: { rule: 'pend', on: false } })).json.mute.pend, undefined);
});

test('관리자 해결: 일반 사용자는 403, 관리자는 해결 처리하고 감사에 남는다', async () => {
  const item = crashItem((await inbox(admin)).items);
  assert.equal((await app.call('POST', `/api/inbox/${item.id}/resolve`, { cookie: viewer, ...csrf })).status, 403);
  const r = await app.call('POST', `/api/inbox/${item.id}/resolve`, { cookie: admin, ...csrf });
  assert.equal(r.status, 200);
  assert.equal(r.json.n.st, 'resolved');
  assert.ok(r.json.n.rt > 0);
  const a = app.db.prepare("SELECT u, res FROM audit WHERE act = 'notify-resolve'").all();
  assert.deepEqual(a, [{ u: 'admin', res: 'ok' }]);
  assert.equal((await app.call('POST', '/api/inbox/999999/resolve', { cookie: admin, ...csrf })).status, 404);
});

test('규칙·정책 수정: 검증하고 저장하며 감사에 남긴다', async () => {
  const bad = await app.call('PUT', '/api/notify/rules/crash', { cookie: admin, body: { p: { n: 999 } } });
  assert.equal(bad.status, 400);
  assert.equal((await app.call('PUT', '/api/notify/rules/nope', { cookie: admin, body: {} })).status, 404);
  const ok = await app.call('PUT', '/api/notify/rules/crash', { cookie: admin, body: { p: { n: 5, min: 20 }, ch: { slack: true, telegram: false } } });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json.rule.p, { n: 5, min: 20 });
  assert.equal(ok.json.rule.ch.telegram, false);
  const pol = await app.call('PUT', '/api/notify/policy', { cookie: admin, body: { grp: 5, re: 30, resolve: true, quiet: false, qf: '22:00', qt: '08:00', qhigh: true, self: true } });
  assert.equal(pol.status, 200);
  assert.equal((await app.call('PUT', '/api/notify/policy', { cookie: admin, body: { grp: 500 } })).status, 400);
  assert.equal((await app.call('GET', '/api/notify', { cookie: admin })).json.policy.grp, 5);
  const off = await app.call('PUT', '/api/notify/rules/img', { cookie: admin, body: { on: false } });
  assert.equal(off.json.rule.on, false);
  const acts = (app.db.prepare("SELECT act, msg FROM audit WHERE act LIKE 'notify-%' ORDER BY id").all() as { act: string; msg: string }[]).map((r) => `${r.act}:${r.msg}`);
  assert.ok(acts.includes('notify-rule:끔'));
  assert.ok(acts.some((a) => a.startsWith('notify-policy:묶기 5분')));
});

test('채널 라우트: channelsApi 가 없으면 501, 테스트 알림은 켜진 채널로 나간다', async () => {
  assert.equal((await app.call('PUT', '/api/notify/channels/slack', { cookie: admin, body: {} })).status, 501);
  assert.equal((await app.call('POST', '/api/notify/channels/slack/test', { cookie: admin, ...csrf })).status, 501);
  assert.equal((await app.call('POST', '/api/notify/channels/telegram/getme', { cookie: admin, ...csrf })).status, 501);
  const n = sent.length;
  const r = await app.call('POST', '/api/notify/test', { cookie: admin, ...csrf });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.results, [{ channel: 'slack', ok: true }]);
  assert.equal(sent.length, n + 1);
  assert.equal(sent[n]!.msg.rule, 'test');
  assert.ok(crashMsg);
});

test('보안 규칙은 감사 훅으로: 로그인 잠금이 관리자 알림함에만 생긴다', async () => {
  for (let i = 0; i < 6; i++) await app.call('POST', '/api/auth/login', { body: { id: 'viewer', pw: 'wrong-pass' } });
  const adm = (await inbox(admin)).items.find((n: any) => n.rule === 'lfail');
  assert.ok(adm, 'locked 감사가 lfail 알림이 된다');
  assert.equal(adm.tgt, 'user/viewer');
  assert.ok(!(await inbox(viewer)).items.some((n: any) => n.rule === 'lfail'));
});
