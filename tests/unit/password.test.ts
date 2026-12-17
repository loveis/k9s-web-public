// argon2id 해시·검증·더미 검증·비밀번호 정책 단위 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPasswordPolicy, dummyVerify, hashPassword, verifyPassword } from '../../server/src/crypto/password.ts';

test('해시 왕복과 형식', async () => {
  const h = await hashPassword('Correct-horse9');
  assert.match(h, /^argon2id\$m=\d+,t=\d+,p=\d+\$/);
  assert.equal(await verifyPassword('Correct-horse9', h), true);
  assert.equal(await verifyPassword('Correct-horse8', h), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
  assert.notEqual(h, await hashPassword('Correct-horse9'), '솔트가 달라야 한다');
});

test('더미 검증은 항상 false', async () => {
  assert.equal(await dummyVerify('anything'), false);
});

test('정책: 10자 이상·영문+숫자·특수문자·현재와 다름', () => {
  const ok = (n: string, c = 'old') => checkPasswordPolicy(n, c).every((r) => r.ok);
  assert.equal(ok('Abcdef12!x'), true);
  assert.equal(ok('Abc12!'), false, '짧음');
  assert.equal(ok('abcdefghij!'), false, '숫자 없음');
  assert.equal(ok('abcdefgh12'), false, '특수문자 없음');
  assert.equal(ok('Abcdef12!x', 'Abcdef12!x'), false, '현재와 같음');
});
