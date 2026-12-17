// HTTP 계층 단위 테스트 (CSRF, 로그인 쿠키, tmp 409 게이트, 비밀번호 변경, ops 엔드포인트, 속도 제한)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../server/src/app.ts';
import { loadConfig } from '../../server/src/config.ts';
import { TokenBuckets } from '../../server/src/auth/ratelimit.ts';
import { addUser, tempDb, testBox } from './helpers.ts';

async function setup(env: Record<string, string> = {}, buckets?: TokenBuckets) {
  const t = tempDb();
  const box = testBox();
  const config = loadConfig({ ...env });
  const server = createServer(createApp({ db: t.db, box, config, buckets }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, o: { body?: unknown; cookie?: string; csrf?: boolean; origin?: string } = {}) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (o.csrf !== false) { headers['x-k9s-req'] = '1'; headers.origin = o.origin ?? origin; }
    if (o.cookie) headers.cookie = o.cookie;
    const r = await fetch(origin + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await r.text();
    return { status: r.status, json: text ? JSON.parse(text) : null, setCookie: r.headers.get('set-cookie') ?? '' };
  };
  return { t, box, call, origin, close: async () => { server.close(); server.closeAllConnections(); t.cleanup(); } };
}
const cookieOf = (sc: string) => sc.split(';')[0]!;

test('healthz/readyz 는 인증 없이 응답하고, 키 canary 가 어긋나면 503', async () => {
  const s = await setup();
  try {
    assert.equal((await s.call('GET', '/healthz')).status, 200);
    const ok = await s.call('GET', '/readyz');
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.checks, { db: true, migrations: true, masterKey: true });
    s.t.db.prepare("UPDATE settings SET v = ? WHERE k='key_check'").run(JSON.stringify(testBox().encrypt('k9sweb-key-check', 'settings.v.key_check')));
    const bad = await s.call('GET', '/readyz');
    assert.equal(bad.status, 503);
    assert.equal(bad.json.reason, 'master_key_mismatch');
  } finally { await s.close(); }
});

test('CSRF: 헤더 또는 Origin 이 없거나 다르면 403', async () => {
  const s = await setup();
  try {
    await addUser(s.t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    const body = { id: 'admin', pw: 'Pw-123456!' };
    assert.equal((await s.call('POST', '/api/auth/login', { body, csrf: false })).status, 403);
    assert.equal((await s.call('POST', '/api/auth/login', { body, origin: 'http://evil.example' })).status, 403);
    assert.equal((await s.call('POST', '/api/auth/login', { body })).status, 200);
  } finally { await s.close(); }
});

test('PUBLIC_ORIGIN 이 있으면 Origin 은 그 값과 같아야 한다', async () => {
  const s = await setup({ PUBLIC_ORIGIN: 'https://k9s.example.com' });
  try {
    await addUser(s.t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    const body = { id: 'admin', pw: 'Pw-123456!' };
    assert.equal((await s.call('POST', '/api/auth/login', { body })).status, 403, '요청 호스트와 같아도 PUBLIC_ORIGIN 과 다르면 거부');
    const r = await s.call('POST', '/api/auth/login', { body, origin: 'https://k9s.example.com' });
    assert.equal(r.status, 200);
    assert.match(r.setCookie, /HttpOnly/);
    assert.match(r.setCookie, /SameSite=Strict/);
    assert.match(r.setCookie, /; Secure/);
  } finally { await s.close(); }
});

test('쿠키 속성: 개발(http)은 Secure 없음, keep 은 Max-Age', async () => {
  const s = await setup();
  try {
    await addUser(s.t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    const a = await s.call('POST', '/api/auth/login', { body: { id: 'admin', pw: 'Pw-123456!' } });
    assert.ok(!/Secure/.test(a.setCookie) && !/Max-Age/.test(a.setCookie) && /HttpOnly; SameSite=Strict/.test(a.setCookie));
    const b = await s.call('POST', '/api/auth/login', { body: { id: 'admin', pw: 'Pw-123456!', keep: true } });
    assert.match(b.setCookie, /Max-Age=2592000/);
  } finally { await s.close(); }
});

test('tmp 사용자: /api/me 는 tmp:true, 다른 API 는 409, 비밀번호 변경 후 해제, 다른 세션 폐기', async () => {
  const s = await setup();
  try {
    await addUser(s.t.db, 'admin', 'Tmp-pass-1!', { role: 'admin', tmp: true });
    const l1 = await s.call('POST', '/api/auth/login', { body: { id: 'admin', pw: 'Tmp-pass-1!' } });
    const l2 = await s.call('POST', '/api/auth/login', { body: { id: 'admin', pw: 'Tmp-pass-1!' } });
    assert.equal(l1.json.tmp, true);
    const c1 = cookieOf(l1.setCookie), c2 = cookieOf(l2.setCookie);
    assert.equal((await s.call('GET', '/api/me', { cookie: c1 })).json.tmp, true);
    for (const p of ['/api/clusters', '/api/users', '/api/anything']) {
      const r = await s.call('GET', p, { cookie: c1 });
      assert.equal(r.status, 409, p);
      assert.equal(r.json.error, 'must_change_password');
    }
    assert.equal((await s.call('POST', '/api/me/password', { cookie: c1, body: { cur: 'wrong', next: 'Brand-new-pw-1!' } })).json.error, 'invalid_current');
    const weak = await s.call('POST', '/api/me/password', { cookie: c1, body: { cur: 'Tmp-pass-1!', next: 'short' } });
    assert.equal(weak.status, 400);
    assert.equal(weak.json.error, 'weak_password');
    assert.equal((await s.call('POST', '/api/me/password', { cookie: c1, body: { cur: 'Tmp-pass-1!', next: 'Tmp-pass-1!' } })).status, 400);
    assert.equal((await s.call('POST', '/api/me/password', { cookie: c1, body: { cur: 'Tmp-pass-1!', next: 'Brand-new-pw-1!' } })).status, 200);
    assert.equal((await s.call('GET', '/api/me', { cookie: c1 })).json.tmp, false);
    assert.equal((await s.call('GET', '/api/me', { cookie: c2 })).status, 401, '다른 세션은 폐기');
    assert.equal((await s.call('GET', '/api/nope', { cookie: c1 })).status, 404, 'tmp 해제 후에는 일반 라우팅');
    assert.equal((await s.call('POST', '/api/auth/login', { body: { id: 'admin', pw: 'Tmp-pass-1!' } })).status, 401);
    assert.equal((await s.call('POST', '/api/auth/login', { body: { id: 'admin', pw: 'Brand-new-pw-1!' } })).status, 200);
    const acts = (s.t.db.prepare("SELECT act,res FROM audit WHERE act='password' ORDER BY id").all() as { act: string; res: string }[]).map((r) => r.res);
    assert.deepEqual(acts, ['fail', 'ok']);
  } finally { await s.close(); }
});

test('로그아웃: 세션 폐기 + 쿠키 삭제 + logout 감사, tmp 사용자도 가능', async () => {
  const s = await setup();
  try {
    await addUser(s.t.db, 'admin', 'Tmp-pass-1!', { role: 'admin', tmp: true });
    const c = cookieOf((await s.call('POST', '/api/auth/login', { body: { id: 'admin', pw: 'Tmp-pass-1!' } })).setCookie);
    const out = await s.call('POST', '/api/auth/logout', { cookie: c });
    assert.equal(out.status, 200);
    assert.match(out.setCookie, /Max-Age=0/);
    assert.equal((await s.call('GET', '/api/me', { cookie: c })).status, 401);
    assert.ok(s.t.db.prepare("SELECT 1 FROM audit WHERE act='logout'").get());
  } finally { await s.close(); }
});

test('IP 토큰 버킷: 한도를 넘으면 계정 검사 전에 429', async () => {
  const s = await setup({}, new TokenBuckets(3, 0));
  try {
    await addUser(s.t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await s.call('POST', '/api/auth/login', { body: { id: `u${i}`, pw: 'x' } })).status);
    assert.deepEqual(codes, [401, 401, 401, 429, 429]);
    assert.equal((await s.call('POST', '/api/auth/login', { body: { id: 'admin', pw: 'Pw-123456!' } })).json.error, 'rate_limited');
  } finally { await s.close(); }
});

test('인증 없는 /api 요청은 401, 세션 토큰 원문은 DB 에 없다', async () => {
  const s = await setup();
  try {
    await addUser(s.t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    assert.equal((await s.call('GET', '/api/me')).status, 401);
    const c = cookieOf((await s.call('POST', '/api/auth/login', { body: { id: 'admin', pw: 'Pw-123456!' } })).setCookie);
    const token = c.split('=')[1]!;
    assert.ok(!JSON.stringify(s.t.db.prepare('SELECT * FROM sessions').all()).includes(token));
  } finally { await s.close(); }
});

test('Secure 환경(https PUBLIC_ORIGIN)에서는 __Host- 접두사 쿠키만 세션으로 인정한다', async () => {
  const s = await setup({ PUBLIC_ORIGIN: 'https://k9s.example.com' });
  try {
    await addUser(s.t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    const r = await s.call('POST', '/api/auth/login', { body: { id: 'admin', pw: 'Pw-123456!' }, origin: 'https://k9s.example.com' });
    assert.equal(r.status, 200);
    assert.match(r.setCookie, /^__Host-k9s_sid=[^;]+; Path=\/; HttpOnly; SameSite=Strict; Secure/);
    const c = cookieOf(r.setCookie);
    assert.equal((await s.call('GET', '/api/me', { cookie: c })).status, 200);
    assert.equal((await s.call('GET', '/api/me', { cookie: c.replace('__Host-', '') })).status, 401);
  } finally { await s.close(); }
});

test('/api/me/password 도 속도 제한 (사용자별 버킷)', async () => {
  const s = await setup();
  try {
    await addUser(s.t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    const c = cookieOf((await s.call('POST', '/api/auth/login', { body: { id: 'admin', pw: 'Pw-123456!' } })).setCookie);
    const codes: number[] = [];
    for (let i = 0; i < 8; i++) codes.push((await s.call('POST', '/api/me/password', { cookie: c, body: { cur: 'wrong', next: 'New-pass-123!' } })).status);
    assert.deepEqual(codes, [400, 400, 400, 400, 400, 429, 429, 429]);
  } finally { await s.close(); }
});
