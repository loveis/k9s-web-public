// IP 토큰 버킷 단위 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import { TokenBuckets } from '../../server/src/auth/ratelimit.ts';

test('용량까지 허용하고 이후 거부, 시간이 지나면 보충', () => {
  const b = new TokenBuckets(3, 1);
  const t = 1_000_000;
  assert.deepEqual([b.take('a', t), b.take('a', t), b.take('a', t), b.take('a', t)], [true, true, true, false]);
  assert.equal(b.take('b', t), true, '다른 IP 는 독립');
  assert.equal(b.take('a', t + 1000), true);
  assert.equal(b.take('a', t + 1000), false);
});
