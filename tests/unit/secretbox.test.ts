// AES-256-GCM secretbox 와 마스터 키 canary 단위 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createSecretbox, MasterKeyError, parseMasterKey, verifyKeyCanary } from '../../server/src/crypto/secretbox.ts';
import { tempDb, testBox } from './helpers.ts';

test('왕복과 형식 v1:kid:iv:tag:ct', () => {
  const b = testBox();
  const c = b.encrypt('토큰-값', 'clusters.kubeconfig_enc.c1');
  assert.match(c, /^v1:k1:[^:]+:[^:]+:[^:]+$/);
  assert.equal(b.decrypt(c, 'clusters.kubeconfig_enc.c1'), '토큰-값');
  assert.notEqual(b.encrypt('x', 'a.b.c'), b.encrypt('x', 'a.b.c'), 'IV 가 매번 달라야 한다');
});

test('AAD 가 다른 행이면 거부', () => {
  const b = testBox();
  const c = b.encrypt('v', 'clusters.kubeconfig_enc.c1');
  assert.throws(() => b.decrypt(c, 'clusters.kubeconfig_enc.c2'), MasterKeyError);
});

test('tag·ct 변조 거부', () => {
  const b = testBox();
  const p = b.encrypt('hello', 'a.b.c').split(':');
  const flip = (s: string) => { const x = Buffer.from(s, 'base64'); x[0] = x[0]! ^ 1; return x.toString('base64'); };
  assert.throws(() => b.decrypt([p[0], p[1], p[2], flip(p[3]!), p[4]].join(':'), 'a.b.c'), MasterKeyError);
  assert.throws(() => b.decrypt([p[0], p[1], p[2], p[3], flip(p[4]!)].join(':'), 'a.b.c'), MasterKeyError);
});

test('혼합 kid 복호화 (키 회전 대비)', () => {
  const k1 = randomBytes(32), k2 = randomBytes(32);
  const old = createSecretbox(new Map([['k1', k1]]), 'k1');
  const ring = createSecretbox(new Map([['k1', k1], ['k2', k2]]), 'k2');
  const c1 = old.encrypt('old', 'a.b.c'), c2 = ring.encrypt('new', 'a.b.c');
  assert.match(c2, /^v1:k2:/);
  assert.equal(ring.decrypt(c1, 'a.b.c'), 'old');
  assert.equal(ring.decrypt(c2, 'a.b.c'), 'new');
  assert.throws(() => old.decrypt(c2, 'a.b.c'), /알 수 없는 키/);
});

test('마스터 키 파싱 오류에 키 값이 노출되지 않는다', () => {
  assert.throws(() => parseMasterKey(null), MasterKeyError);
  const bad = Buffer.from('short-key-value').toString('base64');
  assert.throws(() => parseMasterKey(bad), (e: Error) => e instanceof MasterKeyError && !e.message.includes(bad));
  assert.equal(parseMasterKey(randomBytes(32).toString('base64')).length, 32);
});

test('canary: 처음엔 저장, 같은 키는 통과, 다른 키는 실패하며 덮어쓰지 않는다', () => {
  const t = tempDb();
  try {
    const a = testBox(), b = testBox();
    assert.deepEqual(verifyKeyCanary(t.db, a), { ok: true });
    const before = (t.db.prepare("SELECT v FROM settings WHERE k='key_check'").get() as { v: string }).v;
    assert.deepEqual(verifyKeyCanary(t.db, a), { ok: true });
    const r = verifyKeyCanary(t.db, b);
    assert.equal(r.ok, false);
    assert.equal((t.db.prepare("SELECT v FROM settings WHERE k='key_check'").get() as { v: string }).v, before);
  } finally { t.cleanup(); }
});

test('IV 가 12바이트가 아니거나 태그가 16바이트가 아니면 거부 (짧은 태그 위조 방지)', () => {
  const b = testBox();
  const p = b.encrypt('hello', 'a.b.c').split(':');
  const cut = (s: string, n: number) => Buffer.from(s, 'base64').subarray(0, n).toString('base64');
  const ext = (s: string) => Buffer.concat([Buffer.from(s, 'base64'), Buffer.alloc(4)]).toString('base64');
  const join = (iv: string, tag: string) => [p[0], p[1], iv, tag, p[4]].join(':');
  assert.equal(b.decrypt(join(p[2]!, p[3]!), 'a.b.c'), 'hello');
  for (const blob of [join(p[2]!, cut(p[3]!, 4)), join(p[2]!, cut(p[3]!, 12)), join(p[2]!, ext(p[3]!)), join(cut(p[2]!, 8), p[3]!), join(ext(p[2]!), p[3]!), join('', p[3]!), join(p[2]!, '')]) {
    assert.throws(() => b.decrypt(blob, 'a.b.c'), /길이가 올바르지 않습니다/);
  }
});
