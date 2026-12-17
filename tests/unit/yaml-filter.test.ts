// 출력 필터 단위 테스트: Secret data·stringData·last-applied, managedFields 제거
import test from 'node:test';
import assert from 'node:assert/strict';
import { filterObject, toYaml } from '../../server/src/k8s/yaml-filter.ts';
import { describe } from '../../server/src/k8s/describe.ts';

const secret = () => ({
  kind: 'Secret', type: 'Opaque', data: { password: Buffer.from('s3cr3t-value').toString('base64') }, stringData: { x: 'plain-secret' },
  metadata: { name: 's', namespace: 'n', managedFields: [{ manager: 'kubectl' }], annotations: { 'kubectl.kubernetes.io/last-applied-configuration': '{"data":{"password":"czNjcjN0"}}', keep: 'me' } },
});

test('Secret: data·stringData·last-applied 가 YAML 에서 빠진다', () => {
  const y = toYaml(secret());
  for (const bad of ['s3cr3t', 'czNjcjN0', 'plain-secret', 'last-applied', 'managedFields', 'stringData']) assert.ok(!y.includes(bad), bad);
  assert.ok(y.includes('keep: me'));
});

test('Secret describe 는 키 이름과 바이트 수만 보여 준다', () => {
  const d = describe(secret(), []);
  assert.match(d, /password: 12 bytes/);
  assert.ok(!d.includes('s3cr3t') && !d.includes('czNjcjN0'));
});

test('원본은 변경하지 않고, 다른 종류는 managedFields 만 뺀다', () => {
  const s = secret(); filterObject(s);
  assert.ok(s.data && s.metadata.managedFields);
  const cm = filterObject({ kind: 'ConfigMap', data: { a: '1' }, metadata: { managedFields: [1], annotations: { 'kubectl.kubernetes.io/last-applied-configuration': 'x' } } });
  assert.deepEqual(cm.data, { a: '1' });
  assert.equal(cm.metadata.managedFields, undefined);
  assert.ok(cm.metadata.annotations['kubectl.kubernetes.io/last-applied-configuration']);
});
