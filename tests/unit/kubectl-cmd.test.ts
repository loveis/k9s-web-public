// 포트포워드 kubectl 명령 생성기(shared/kubectl-cmd.js)의 단위 시험
import test from 'node:test';
import assert from 'node:assert/strict';
import { pfCommand, shq, validPort } from '../../shared/kubectl-cmd.js';

test('기본 모양: kubectl port-forward -n <ns> <kind>/<name> <local>:<remote> --context <ctx>', () => {
  assert.equal(pfCommand({ ns: 'acme-prod', kind: 'svc', name: 'postgres', local: 5432, remote: 5432, context: 'acme-prod' }),
    'kubectl port-forward -n acme-prod svc/postgres 5432:5432 --context acme-prod');
  assert.equal(pfCommand({ ns: 'default', kind: 'pod', name: 'web-0', local: 8080, remote: 80, context: 'docker-desktop' }),
    'kubectl port-forward -n default pod/web-0 8080:80 --context docker-desktop');
});

test('셸 메타문자가 든 값은 작은따옴표로 감싸고, 작은따옴표는 이스케이프한다', () => {
  assert.equal(shq('a b'), "'a b'");
  assert.equal(shq("it's"), "'it'\\''s'");
  assert.equal(shq('$(rm -rf /)'), "'$(rm -rf /)'");
  assert.equal(shq(''), "''");
  assert.equal(shq('safe-name.v1_2'), 'safe-name.v1_2');
  const c = pfCommand({ ns: 'n', kind: 'pod', name: 'p', local: 1, remote: 2, context: 'ctx; rm -rf ~' });
  assert.ok(c.endsWith("--context 'ctx; rm -rf ~'"));
});

test('포트와 종류 검증', () => {
  for (const bad of [0, 65536, -1, 1.5, NaN, '80' as unknown as number]) assert.equal(validPort(bad), false, String(bad));
  assert.equal(validPort(1), true); assert.equal(validPort(65535), true);
  assert.throws(() => pfCommand({ ns: 'n', kind: 'pod', name: 'p', local: 0, remote: 80, context: 'c' }));
  assert.throws(() => pfCommand({ ns: 'n', kind: 'deploy' as 'pod', name: 'p', local: 80, remote: 80, context: 'c' }));
});
