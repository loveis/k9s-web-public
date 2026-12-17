// kubeconfig 정화 단위 테스트: 거부 필드마다 1케이스, 허용 샘플, 다중 context, 저장본 재검사
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KubeconfigError, listContexts, loadSanitized, sanitizeKubeconfig } from '../../server/src/clusters/kubeconfig.ts';

const fx = (n: string): string => readFileSync(new URL(`../fixtures/kubeconfig/${n}.yaml`, import.meta.url), 'utf8');
const rejects = (name: string, fieldPart: string): void => {
  test(`거부: ${name} (${fieldPart})`, () => {
    assert.throws(() => sanitizeKubeconfig(fx(name)), (e: unknown) => e instanceof KubeconfigError && e.field.includes(fieldPart) && e.message.includes('외부 명령·파일') && e.message.includes(fieldPart));
  });
};

rejects('exec', 'user.exec');
rejects('auth-provider', 'user.auth-provider');
rejects('client-cert-path', 'user.client-certificate');
rejects('client-key-path', 'user.client-key');
rejects('token-file', 'user.tokenFile');
rejects('ca-path', 'cluster.certificate-authority');
rejects('proxy-url', 'cluster.proxy-url');
rejects('basic-auth', 'user.username');
rejects('impersonate', 'user.as');

test('거부: password 만 있어도 거부', () => {
  const t = fx('ok').replace('token: abc123', 'password: x');
  assert.throws(() => sanitizeKubeconfig(t), (e: unknown) => e instanceof KubeconfigError && e.field.includes('user.password'));
});

test('거부: as-groups 만 있어도 거부', () => {
  const t = fx('ok').replace('token: abc123', 'token: abc123\n    as-groups: [x]');
  assert.throws(() => sanitizeKubeconfig(t), (e: unknown) => e instanceof KubeconfigError && e.field.includes('user.as-groups'));
});

test('거부: http server', () => {
  assert.throws(() => sanitizeKubeconfig(fx('http-server')), (e: unknown) => e instanceof KubeconfigError && /https/.test(e.message));
});

test('허용: inline 데이터 + token', () => {
  const kc = sanitizeKubeconfig(fx('ok'));
  assert.equal(kc.server, 'https://10.0.0.1:6443');
  assert.equal(kc.token, 'abc123');
  assert.equal(kc.caData, 'Q0E=');
  assert.equal(kc.namespace, 'team-a');
  assert.equal(kc.insecure, false);
});

test('허용: client-certificate-data/client-key-data, insecure-skip-tls-verify, tls-server-name', () => {
  const t = fx('ok').replace('token: abc123', 'client-certificate-data: Q0VSVA==\n    client-key-data: S0VZ').replace('certificate-authority-data: Q0E=', 'insecure-skip-tls-verify: true\n    tls-server-name: kube.local');
  const kc = sanitizeKubeconfig(t);
  assert.equal(kc.certData, 'Q0VSVA=='); assert.equal(kc.keyData, 'S0VZ');
  assert.equal(kc.insecure, true); assert.equal(kc.tlsServerName, 'kube.local');
});

test('인증 정보가 없으면 거부, 인증서는 쌍이어야 함', () => {
  assert.throws(() => sanitizeKubeconfig(fx('ok').replace('token: abc123', 'foo: bar')), KubeconfigError);
  assert.throws(() => sanitizeKubeconfig(fx('ok').replace('token: abc123', 'client-certificate-data: Q0VSVA==')), KubeconfigError);
});

test('다중 context: 목록은 거부 사유를 표시하고, 고른 context 만 정화한다', () => {
  const l = listContexts(fx('multi-context'));
  assert.equal(l.current, 'good');
  const good = l.contexts.find((c) => c.name === 'good')!, evil = l.contexts.find((c) => c.name === 'evil')!;
  assert.equal(good.ok, true);
  assert.equal(evil.ok, false);
  assert.match(evil.reason!, /user\.exec/);
  const kc = sanitizeKubeconfig(fx('multi-context'), 'good');
  assert.deepEqual(Object.keys(kc).sort(), ['caData', 'context', 'insecure', 'namespace', 'server', 'token'].sort());
  assert.throws(() => sanitizeKubeconfig(fx('multi-context'), 'evil'), KubeconfigError);
});

test('저장본에 거부 필드가 끼어 있으면 로드에서도 거부한다', () => {
  const kc = sanitizeKubeconfig(fx('ok'));
  assert.equal(loadSanitized(JSON.stringify(kc)).server, kc.server);
  assert.throws(() => loadSanitized(JSON.stringify({ ...kc, exec: { command: 'x' } })), KubeconfigError);
  assert.throws(() => loadSanitized(JSON.stringify({ ...kc, server: 'http://x' })), KubeconfigError);
});

test('빈 입력·깨진 YAML·YAML 폭탄은 KubeconfigError', () => {
  assert.throws(() => sanitizeKubeconfig(''), KubeconfigError);
  assert.throws(() => sanitizeKubeconfig('a: [unclosed'), KubeconfigError);
  assert.throws(() => sanitizeKubeconfig('x'.repeat(300_000)), KubeconfigError);
});
