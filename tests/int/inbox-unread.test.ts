// 통합: 알림함 「안 읽음으로」 API 와 비관리자의 「내 알림 받기 설정」 유효 규칙 목록 (관리자가 끈 규칙·policy.self 반영)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, userCookie, type App } from './harness.ts';
import { addCluster } from '../unit/helpers.ts';
import { insertNotif } from '../../server/src/notify/inbox.ts';

let app: App, admin: string, user: string, id: number;

before(async () => {
  app = await startApp({ notify: { deliver: async () => ({ ok: true }) } });
  admin = await app.login('admin', 'Admin-pass1!');
  addCluster(app.db, 'c1');
  user = await userCookie(app, 'viewer', { c1: 'view' });
  id = insertNotif(app.db, { t: Date.now(), firstT: Date.now(), rule: 'crash', sev: 'high', cl: 'c1', tgt: 'pod/x', ns: 'ns', title: '파드 재시작 반복', body: 'b', actor: '', state: 'firing', resolvedT: null, cnt: 1, sentTo: ['app'], dedupKey: 'k', lastSentT: Date.now() }).id;
});
after(async () => { await app.stop(); app.cleanup(); });

const unread = async (cookie: string): Promise<number> => (await app.call('GET', '/api/inbox', { cookie })).json.unread;

test('읽음 → 안 읽음으로: 내 읽음만 되돌리고 다른 사용자의 읽음은 그대로다', async () => {
  assert.equal(await unread(user), 1);
  assert.equal((await app.call('POST', `/api/inbox/${id}/read`, { cookie: user, body: {} })).status, 200);
  assert.equal((await app.call('POST', `/api/inbox/${id}/read`, { cookie: admin, body: {} })).status, 200);
  assert.equal(await unread(user), 0);
  assert.equal((await app.call('POST', `/api/inbox/${id}/unread`, { cookie: user, body: {} })).status, 200);
  assert.equal(await unread(user), 1);
  assert.equal(await unread(admin), 0, '관리자의 읽음은 유지');
  const item = (await app.call('GET', '/api/inbox', { cookie: user })).json.items.find((n: any) => n.id === id);
  assert.equal(item.rd, false);
});

test('안 읽음으로: 없는 알림은 404, CSRF 헤더가 없으면 거부, 로그인 없으면 401', async () => {
  assert.equal((await app.call('POST', '/api/inbox/99999/unread', { cookie: user, body: {} })).status, 404);
  assert.ok([400, 403].includes((await app.call('POST', `/api/inbox/${id}/unread`, { cookie: user, body: {}, csrf: false })).status));
  assert.equal((await app.call('POST', `/api/inbox/${id}/unread`, { body: {} })).status, 401);
});

test('비관리자도 /api/me/notify 로 유효 규칙을 받는다: 관리자 전용 규칙은 숨기고, 꺼진 규칙은 on=false', async () => {
  const r = await app.call('GET', '/api/me/notify', { cookie: user });
  assert.equal(r.status, 200);
  assert.ok(r.json.rules.length > 0 && r.json.rules.every((x: any) => x.to !== 'admin'), '관리자 전용 규칙 없음');
  assert.deepEqual(Object.keys(r.json.rules[0]).sort(), ['cat', 'id', 'name', 'on', 'sev', 'to']);
  assert.equal(r.json.rules.find((x: any) => x.id === 'crash').on, true);
  assert.equal(r.json.policy.self, true);
  const all = (await app.call('GET', '/api/me/notify', { cookie: admin })).json.rules;
  assert.equal(all.length, 22, '관리자는 22개 모두');

  assert.equal((await app.call('PUT', '/api/notify/rules/crash', { cookie: admin, body: { on: false } })).status, 200);
  assert.equal((await app.call('GET', '/api/me/notify', { cookie: user })).json.rules.find((x: any) => x.id === 'crash').on, false);
});

test('policy.self=false 가 /api/me/notify 에 반영되고 mute 는 403', async () => {
  const pol = (await app.call('GET', '/api/notify', { cookie: admin })).json.policy;
  assert.equal((await app.call('PUT', '/api/notify/policy', { cookie: admin, body: { ...pol, self: false } })).status, 200);
  assert.equal((await app.call('GET', '/api/me/notify', { cookie: user })).json.policy.self, false);
  const soft = (await app.call('GET', '/api/me/notify', { cookie: user })).json.rules.find((x: any) => x.sev !== 'high').id;
  assert.equal((await app.call('PUT', '/api/me/mute', { cookie: user, body: { rule: soft, on: true } })).status, 403);
  assert.equal((await app.call('GET', '/api/me/notify', { cookie: admin })).json.policy.self, false);
});
