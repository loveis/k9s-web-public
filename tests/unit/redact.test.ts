// 셸 명령 감사 가림 처리(redact)의 단위 시험
import test from 'node:test';
import assert from 'node:assert/strict';
import { redact } from '../../server/src/audit/redact.ts';
import { FirstLine } from '../../server/src/k8s/exec.ts';

const SECRET = 'S3cr3t-Value-77';

test('key=value 형태의 password·token·secret·key 값을 가린다', () => {
  assert.equal(redact('export DB_PASSWORD=hunter2'), 'export DB_PASSWORD=***');
  assert.equal(redact('curl --token=abc123 http://x'), 'curl --token=*** http://x');
  assert.equal(redact('AWS_SECRET_ACCESS_KEY=abc/def+ghi ls'), 'AWS_SECRET_ACCESS_KEY=*** ls');
  assert.equal(redact('run --password="a b c" now'), 'run --password=*** now');
  assert.equal(redact('api_key: zzz'), 'api_key: ***');
});

test('--password foo 처럼 공백으로 띄운 값과 -pSECRET 을 가린다', () => {
  assert.equal(redact('mysql -u root -pSuper1 db'), 'mysql -u root -p*** db');
  assert.equal(redact('login --password hunter2 --user a'), 'login --password *** --user a');
  assert.equal(redact('ps -p 1234 && ls -a'), 'ps -p 1234 && ls -a', '-p 뒤에 공백이 있으면 포트·pid 이므로 그대로');
});

test('Authorization 헤더·Bearer·URL 자격증명을 가린다', () => {
  assert.equal(redact('curl -H "Authorization: Bearer abc.def.ghi" http://x'), 'curl -H "Authorization: ***" http://x');
  assert.equal(redact('curl -H Authorization:Basic\\ dXNlcjpwYXNz http://x').includes('dXNlcjpwYXNz'), false);
  assert.equal(redact('curl https://user:pw123@host/path'), 'curl https://user:***@host/path');
  assert.equal(redact('echo Bearer abcdefghij12345'), 'echo Bearer ***');
});

test('긴 base64·hex 문자열(40자 이상)을 가리고 평범한 명령은 그대로 둔다', () => {
  const b64 = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU2Nzg5';
  assert.equal(redact(`echo ${b64} | base64 -d`), 'echo *** | base64 -d');
  assert.equal(redact(`echo ${'a1b2c3d4'.repeat(8)}`), 'echo ***');
  assert.equal(redact('ls -al /app && cat /etc/hostname'), 'ls -al /app && cat /etc/hostname');
});

test('결과는 200자로 자르고 제어 문자는 공백으로 바꾼다', () => {
  const r = redact('echo ' + 'x '.repeat(300));
  assert.equal(r.length, 201); assert.ok(r.endsWith('…'));
  assert.equal(redact('a\x1bb\x07c'), 'a b c');
});

test('가림 결과에 원본 비밀이 남지 않는다', () => {
  for (const c of [`TOKEN=${SECRET}`, `--password=${SECRET}`, `-p${SECRET}`, `Authorization: ${SECRET}`, `--secret ${SECRET}`]) assert.ok(!redact(c).includes(SECRET), c);
});

test('FirstLine: 처음 Enter 로 끝난 비어 있지 않은 줄만 돌려주고 이후는 무시한다', () => {
  const f = new FirstLine();
  assert.equal(f.feed('\r'), null, '빈 줄은 건너뜀');
  assert.equal(f.feed('ls -'), null);
  assert.equal(f.feed('al\r'), 'ls -al');
  assert.equal(f.feed('whoami\r'), null);
  const g = new FirstLine();
  assert.equal(g.feed('lx\x7fs\x1b[A\r'), 'ls', '백스페이스 처리·방향키 이스케이프 무시');
  assert.equal(new FirstLine().feed('abc\x03ls\n'), 'ls', 'Ctrl-C 로 줄을 버림');
});

test('curl -u user:pass, --pass, sshpass -p 를 가린다', () => {
  assert.equal(redact('curl -u admin:hunter2 http://x'), 'curl -u *** http://x');
  assert.equal(redact('curl --user admin:hunter2 http://x'), 'curl --user *** http://x');
  assert.equal(redact('tool --pass hunter2 go'), 'tool --pass *** go');
  assert.equal(redact('tool --pass=hunter2 go'), 'tool --pass=*** go');
  assert.equal(redact('tool --pass="a b" go'), 'tool --pass=*** go');
  assert.equal(redact('sshpass -p hunter2 ssh a@b'), 'sshpass -p *** ssh a@b');
  assert.equal(redact('mysql -u root db'), 'mysql -u root db', '콜론 없는 -u 는 그대로');
});

test('PendingBuf: 연결 전 입력은 합계 256KB 까지만 쌓고 넘으면 거절한다', async () => {
  const { PendingBuf, PENDING_MAX } = await import('../../server/src/k8s/exec.ts');
  const p = new PendingBuf();
  assert.ok(p.push(Buffer.alloc(PENDING_MAX - 10), true));
  assert.ok(p.push(Buffer.alloc(10), false));
  assert.equal(p.push(Buffer.alloc(1), true), false);
  assert.equal(p.drain().length, 2);
  assert.ok(p.push(Buffer.alloc(PENDING_MAX), true), '비운 뒤에는 다시 쌓을 수 있다');
});
