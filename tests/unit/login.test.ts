// 로그인 로직 단위 테스트 (잠금, 더미 검증, 비활성·클러스터 미할당 거부, 감사, 세션 해시 저장)
import test from 'node:test';
import assert from 'node:assert/strict';
import { login, type LoginInput } from '../../server/src/auth/login.ts';
import { createSession, hashToken, lookupSession, revokeUserSessions } from '../../server/src/auth/session.ts';
import { clearLocks } from '../../server/src/auth/lockout.ts';
import { setPassword } from '../../server/src/auth/password-service.ts';
import { LOGIN_IP_BUCKET, LOGIN_MAX_FAILS, SESSION_IDLE_MS, SESSION_KEEP_MS } from '../../server/src/constants.ts';
import { addCluster, addUser, tempDb } from './helpers.ts';

const inp = (id: string, pw: string, keep = false): LoginInput => ({ id, pw, keep, ip: '1.2.3.4', ua: 'test', reqId: 'r1' });
const acts = (db: ReturnType<typeof tempDb>['db']) => (db.prepare('SELECT act,res,msg,u FROM audit ORDER BY id').all() as { act: string; res: string; msg: string; u: string }[]);

test('성공: 세션 토큰 발급, DB 에는 해시만 저장, login 감사', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    const r = await login(t.db, inp('admin', 'Pw-123456!'));
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(Buffer.from(r.token, 'base64url').length, 32);
    const rows = t.db.prepare('SELECT id_hash FROM sessions').all() as { id_hash: string }[];
    assert.deepEqual(rows.map((x) => x.id_hash), [hashToken(r.token)]);
    assert.ok(!JSON.stringify(rows).includes(r.token));
    assert.deepEqual(acts(t.db).map((a) => a.act), ['login']);
  } finally { t.cleanup(); }
});

test('5회 실패 → locked 감사 + 30초 잠금, 잠금 중엔 정답도 거부, 30초 후 성공', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    let now = 1_000_000;
    const clock = () => now;
    for (let i = 1; i <= 4; i++) {
      const r = await login(t.db, inp('admin', 'bad'), clock);
      assert.ok(!r.ok && r.status === 401 && r.left === 5 - i);
    }
    const fifth = await login(t.db, inp('admin', 'bad'), clock);
    assert.ok(!fifth.ok && fifth.status === 429 && fifth.error === 'locked');
    const during = await login(t.db, inp('admin', 'Pw-123456!'), clock);
    assert.ok(!during.ok && during.status === 429);
    now += 30_001;
    assert.ok((await login(t.db, inp('admin', 'Pw-123456!'), clock)).ok);
    assert.deepEqual(acts(t.db).map((a) => a.act), ['login-fail', 'login-fail', 'login-fail', 'login-fail', 'locked', 'login']);
  } finally { t.cleanup(); }
});

test('없는 아이디: 같은 오류 문구, 감사 기록, 5회 후 잠금, 존재 여부가 드러나지 않는다', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    const a = await login(t.db, inp('ghost-x', 'bad'));
    const b = await login(t.db, inp('admin', 'bad'));
    assert.ok(!a.ok && !b.ok && a.error === b.error && a.message === b.message);
    for (let i = 0; i < 3; i++) await login(t.db, inp('ghost-x', 'bad'));
    const fifth = await login(t.db, inp('ghost-x', 'bad'));
    assert.ok(!fifth.ok && fifth.error === 'locked');
    assert.ok(acts(t.db).some((x) => x.act === 'locked' && x.u === 'ghost-x' && x.msg.startsWith('없는 아이디')));
  } finally { t.cleanup(); }
});

test('없는 아이디와 틀린 비밀번호의 응답 시간이 비슷하다 (더미 argon2 검증)', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    await login(t.db, inp('nobody-warm', 'x')); // 더미 해시 준비
    const time = async (id: string) => { const s = process.hrtime.bigint(); await login(t.db, inp(id, 'wrong')); return Number(process.hrtime.bigint() - s) / 1e6; };
    const med = async (id: string) => { const xs: number[] = []; for (let i = 0; i < 3; i++) xs.push(await time(id + i)); return xs.sort((p, q) => p - q)[1]!; };
    const ghostMs = await med('ghost'); // 매번 다른 아이디라 잠기지 않음
    const realRuns: number[] = [];
    for (let i = 0; i < 3; i++) { clearLocks(t.db, 'admin'); realRuns.push(await time('admin')); }
    const realMs = realRuns.sort((p, q) => p - q)[1]!;
    assert.ok(ghostMs > realMs * 0.4 && ghostMs < realMs * 2.5, `ghost=${ghostMs}ms real=${realMs}ms`);
  } finally { t.cleanup(); }
});

test('사용 중지 계정은 올바른 비밀번호여도 deny 감사', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'off', 'Pw-123456!', { enabled: false });
    const r = await login(t.db, inp('off', 'Pw-123456!'));
    assert.ok(!r.ok && r.error === 'disabled' && r.status === 403);
    assert.deepEqual(acts(t.db).map((a) => [a.act, a.res, a.msg]), [['login-fail', 'deny', '사용 중지된 계정']]);
  } finally { t.cleanup(); }
});

test('할당된 클러스터가 없는 일반 사용자는 거부 + 감사, grant 가 생기면 통과, admin 은 예외', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'lee', 'Pw-123456!');
    await addUser(t.db, 'root', 'Pw-123456!', { role: 'admin' });
    const r = await login(t.db, inp('lee', 'Pw-123456!'));
    assert.ok(!r.ok && r.error === 'no_cluster' && r.message === '이 계정에 할당된 클러스터가 없습니다. 관리자에게 요청하세요.');
    assert.deepEqual(acts(t.db).map((a) => [a.act, a.res, a.msg, a.u]), [['login-fail', 'deny', '할당된 클러스터 없음', 'lee']]);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n, 0);
    assert.ok((await login(t.db, inp('root', 'Pw-123456!'))).ok);
    addCluster(t.db, 'c1');
    t.db.prepare("INSERT INTO grants VALUES ('lee','c1','view')").run();
    assert.ok((await login(t.db, inp('lee', 'Pw-123456!'))).ok);
  } finally { t.cleanup(); }
});

test('세션 만료: 12시간 idle, keep 은 30일, 비활성 사용자 세션은 무효', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'u1', 'Pw-123456!', { role: 'admin' });
    const t0 = 5_000_000;
    const a = createSession(t.db, 'u1', { keep: false, ip: '', ua: '', now: t0 });
    const b = createSession(t.db, 'u1', { keep: true, ip: '', ua: '', now: t0 });
    assert.ok(lookupSession(t.db, a, t0 + SESSION_IDLE_MS - 1));
    assert.equal(lookupSession(t.db, a, t0 + SESSION_IDLE_MS + 1_000_000_000), null);
    assert.ok(lookupSession(t.db, b, t0 + SESSION_IDLE_MS + 1));
    assert.equal(lookupSession(t.db, b, t0 + SESSION_IDLE_MS + 1 + SESSION_KEEP_MS + 1), null);
    const c = createSession(t.db, 'u1', { keep: false, ip: '', ua: '' });
    t.db.prepare("UPDATE users SET enabled=0 WHERE id='u1'").run();
    assert.equal(lookupSession(t.db, c), null);
  } finally { t.cleanup(); }
});

test('비밀번호 변경·초기화는 다른 세션을 모두 폐기 (현재 세션만 유지 가능)', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'u1', 'Pw-123456!', { role: 'admin' });
    await addUser(t.db, 'u2', 'Pw-123456!', { role: 'admin' });
    const cur = createSession(t.db, 'u1', { keep: false, ip: '', ua: '' });
    const other = createSession(t.db, 'u1', { keep: true, ip: '', ua: '' });
    const u2 = createSession(t.db, 'u2', { keep: false, ip: '', ua: '' });
    await setPassword(t.db, 'u1', 'New-pass-123!', { tmp: false, keepHash: hashToken(cur) });
    assert.ok(lookupSession(t.db, cur));
    assert.equal(lookupSession(t.db, other), null);
    assert.ok(lookupSession(t.db, u2), '다른 사용자 세션은 영향 없음');
    await setPassword(t.db, 'u1', 'Reset-pass-1!', { tmp: true });
    assert.equal(lookupSession(t.db, cur), null);
    assert.equal((t.db.prepare("SELECT tmp FROM users WHERE id='u1'").get() as { tmp: number }).tmp, 1);
    assert.equal(revokeUserSessions(t.db, 'u2'), 1);
  } finally { t.cleanup(); }
});

test('동시 오답 로그인 N건: 잠금 전에 검증이 시작되는 횟수는 최대 5회 (원자적 선점)', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    const rs = await Promise.all(Array.from({ length: 20 }, () => login(t.db, inp('admin', 'bad'))));
    // 감사 기록은 검증까지 간 시도에만 남는다 (잠금으로 거부된 요청은 검증하지 않는다).
    assert.equal(acts(t.db).length, LOGIN_MAX_FAILS);
    assert.equal(rs.filter((r) => !r.ok && r.status === 401).length, LOGIN_MAX_FAILS - 1);
    assert.equal(rs.filter((r) => !r.ok && r.status === 429).length, 20 - (LOGIN_MAX_FAILS - 1));
    assert.deepEqual(acts(t.db).map((a) => a.act).slice(-1), ['locked']);
    // 없는 아이디도 같다
    const gs = await Promise.all(Array.from({ length: 20 }, () => login(t.db, inp('nobody', 'bad'))));
    assert.equal(gs.filter((r) => !r.ok && r.status !== 429).length, LOGIN_MAX_FAILS - 1);
    assert.equal(acts(t.db).length, LOGIN_MAX_FAILS * 2);
  } finally { t.cleanup(); }
});

test('IP A 가 건 잠금은 IP B 의 정답 로그인을 막지 않는다 (admin 잠금 DoS 방지)', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    const from = (ip: string, pw: string): LoginInput => ({ ...inp('admin', pw), ip });
    for (let i = 0; i < LOGIN_MAX_FAILS; i++) await login(t.db, from('10.0.0.1', 'bad'));
    const a = await login(t.db, from('10.0.0.1', 'Pw-123456!'));
    assert.ok(!a.ok && a.status === 429, 'A 는 잠김');
    const b = await login(t.db, from('10.0.0.2', 'Pw-123456!'));
    assert.ok(b.ok, 'B 는 로그인 가능');
  } finally { t.cleanup(); }
});

test('같은 (계정, IP) 가 반복해서 잠기면 잠금 시간이 지수로 늘고, 성공하면 초기화된다', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'admin', 'Pw-123456!', { role: 'admin' });
    let now = 1_000_000;
    const clock = () => now;
    const lockSecs: number[] = [];
    for (let round = 0; round < 3; round++) {
      let last;
      for (let i = 0; i < LOGIN_MAX_FAILS; i++) last = await login(t.db, inp('admin', 'bad'), clock);
      assert.ok(last && !last.ok && last.status === 429);
      lockSecs.push(last.retryAfter!);
      now += last.retryAfter! * 1000 + 1;
    }
    assert.deepEqual(lockSecs, [30, 60, 120]);
    assert.ok((await login(t.db, inp('admin', 'Pw-123456!'), clock)).ok);
    let last;
    for (let i = 0; i < LOGIN_MAX_FAILS; i++) last = await login(t.db, inp('admin', 'bad'), clock);
    assert.ok(last && !last.ok && last.retryAfter === 30, '성공 후에는 다시 30초부터');
  } finally { t.cleanup(); }
});

test('IP 버킷 용량은 잠금 한도보다 작아 한 IP 가 잠금 전에 속도 제한에 걸린다', () => {
  assert.ok(LOGIN_IP_BUCKET < LOGIN_MAX_FAILS);
});

test('세션 절대 만료: keep 없음 7일, keep 30일 — 슬라이딩으로도 넘지 못한다', async () => {
  const t = tempDb();
  try {
    await addUser(t.db, 'u1', 'Pw-123456!', { role: 'admin' });
    const DAY = 24 * 3600_000, t0 = 9_000_000;
    const a = createSession(t.db, 'u1', { keep: false, ip: '', ua: '', now: t0 });
    const b = createSession(t.db, 'u1', { keep: true, ip: '', ua: '', now: t0 });
    // 매 시간 사용해 idle 만료는 계속 미룬다.
    for (let h = 1; h <= 30 * 24; h++) {
      const now = t0 + h * 3600_000;
      const la = lookupSession(t.db, a, now), lb = lookupSession(t.db, b, now);
      if (now < t0 + 7 * DAY) assert.ok(la, `a ${h}h`); else assert.equal(la, null, `a ${h}h`);
      if (now < t0 + 30 * DAY) assert.ok(lb, `b ${h}h`); else assert.equal(lb, null, `b ${h}h`);
    }
    assert.equal(lookupSession(t.db, b, t0 + 30 * DAY + 1), null);
    const c = createSession(t.db, 'u1', { keep: false, ip: '', ua: '', now: t0 });
    const exp = (t.db.prepare('SELECT expires_at FROM sessions WHERE id_hash = ?').get(hashToken(c)) as { expires_at: number }).expires_at;
    assert.equal(exp, t0 + SESSION_IDLE_MS);
    assert.ok(lookupSession(t.db, c, t0 + 7 * DAY - 1000) === null, '12시간 idle 후 사용 없으면 만료');
  } finally { t.cleanup(); }
});
