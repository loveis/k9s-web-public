// node:crypto 에 argon2 가 내장돼 있는지 확인하는 게이트 테스트 (없으면 비밀번호 모듈 전체가 불가)
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

test('crypto.argon2 는 함수여야 한다 (Node 24.7+)', () => {
  assert.equal(typeof crypto.argon2, 'function');
});
