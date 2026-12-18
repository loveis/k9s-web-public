// YAML 적용 가드: 종류 제한, 대상 일치, 파드 스펙 안전 검사, status·managedFields 제거 (§3.4)
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { ACTION_KINDS, USER_APPLY_KINDS, checkApply, doDecode } from '../../server/src/k8s/actions.ts';

const cm = (extra = '', name = 'app', ns = 'dev') => `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${name}\n  namespace: ${ns}\n${extra}data:\n  a: b\n`;
const dep = `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n  namespace: dev\nspec:\n  replicas: 2\nstatus:\n  readyReplicas: 2\n`;
const pod = `apiVersion: v1\nkind: Pod\nmetadata:\n  name: p\n  namespace: dev\n  managedFields:\n  - manager: x\nspec: {}\nstatus: {phase: Running}\n`;

test('events 와 모르는 종류만 400, 일반 사용자용은 pods·deploy·cm', () => {
  assert.deepEqual([...USER_APPLY_KINDS], ['pods', 'deploy', 'cm']);
  for (const k of ['events', 'nope', '__proto__']) {
    const r = checkApply(k, 'dev', 'x', cm());
    assert.equal(r.ok, false, k); assert.equal(!r.ok && r.status, 400);
  }
  for (const k of ['pods', 'deploy', 'sts', 'ds', 'rs', 'jobs', 'cronjobs', 'svc', 'ing', 'cm', 'secrets', 'pvc', 'nodes', 'ns']) assert.ok(ACTION_KINDS.apply.includes(k), k);
});

test('Secret: stringData 본문을 통과시키고, 다른 종류 URL 에 Secret 본문은 대상 불일치', () => {
  const sec = 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: app\n  namespace: dev\nstringData:\n  a: b\n';
  const a = checkApply('secrets', 'dev', 'app', sec);
  assert.ok(a.ok); assert.deepEqual(a.obj.stringData, { a: 'b' });
  const b = checkApply('cm', 'dev', 'app', sec);
  assert.ok(!b.ok && b.message === '대상 불일치');
});

test('클러스터 범위 종류(nodes·ns)는 namespace 가 없어야 한다', () => {
  const node = (ns = '') => `apiVersion: v1\nkind: Node\nmetadata:\n  name: n1\n${ns}spec: {}\n`;
  assert.ok(checkApply('nodes', '-', 'n1', node()).ok);
  const r = checkApply('nodes', '-', 'n1', node('  namespace: dev\n'));
  assert.ok(!r.ok && r.message === '대상 불일치');
});

test('파드 템플릿을 가진 종류(sts·cronjobs 등)도 노드 탈출 필드를 거부', () => {
  const sts = 'apiVersion: apps/v1\nkind: StatefulSet\nmetadata:\n  name: s\n  namespace: dev\nspec:\n  template:\n    spec:\n      hostNetwork: true\n';
  const r1 = checkApply('sts', 'dev', 's', sts);
  assert.ok(!r1.ok && r1.code === 'unsafe_pod_spec'); assert.deepEqual(!r1.ok && r1.paths, ['spec.template.spec.hostNetwork']);
  const cj = 'apiVersion: batch/v1\nkind: CronJob\nmetadata:\n  name: c\n  namespace: dev\nspec:\n  jobTemplate:\n    spec:\n      template:\n        spec:\n          volumes:\n          - name: h\n            hostPath: {path: /}\n';
  const r2 = checkApply('cronjobs', 'dev', 'c', cj);
  assert.ok(!r2.ok && r2.code === 'unsafe_pod_spec'); assert.deepEqual(!r2.ok && r2.paths, ['spec.jobTemplate.spec.template.spec.volumes[0].hostPath']);
});

test('본문의 kind·apiVersion·namespace·name 이 URL 과 다르면 대상 불일치', () => {
  assert.equal(checkApply('cm', 'dev', 'app', cm()).ok, true);
  for (const [k, ns, n, y] of [
    ['cm', 'dev', 'other', cm()], ['cm', 'prod', 'app', cm()], ['deploy', 'dev', 'app', cm()], ['pods', 'dev', 'app', cm()],
    ['cm', 'dev', 'app', cm('', 'app', 'prod')], ['cm', 'dev', 'app', cm('').replace('v1', 'v2')],
    ['cm', 'dev', 'app', 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: app\ndata: {}\n'], // namespace 없음
  ] as const) {
    const r = checkApply(k, ns, n, y);
    assert.ok(!r.ok && r.message === '대상 불일치', `${k}/${ns}/${n}`);
  }
});

test('status·managedFields 를 떼고 나머지는 그대로', () => {
  const d = checkApply('deploy', 'dev', 'web', dep);
  assert.ok(d.ok); assert.equal(d.obj.status, undefined); assert.equal(d.obj.spec.replicas, 2);
  const p = checkApply('pods', 'dev', 'p', pod);
  assert.ok(p.ok); assert.equal(p.obj.metadata.managedFields, undefined); assert.equal(p.obj.status, undefined);
});

test('깨진 YAML·빈 본문·배열·여러 문서·중복 키·너무 큰 본문은 400', () => {
  for (const y of ['', '   ', 'a: [', '- a\n- b\n', cm() + '---\n' + cm(), 'a: 1\na: 2\n', 5, null, 'x'.repeat(300_000)] as unknown[]) {
    const r = checkApply('cm', 'dev', 'app', y);
    assert.ok(!r.ok && r.status === 400, String(y).slice(0, 20));
  }
});

test('alias 폭탄은 거부', () => {
  const bomb = 'a: &a [x]\n' + Array.from({ length: 40 }, (_, i) => `b${i}: *a\n`).join('');
  assert.equal(checkApply('cm', 'dev', 'app', bomb).ok, false);
});

test('decode 의 편집용 YAML: 값은 stringData, binary 는 data(base64), last-applied 는 빠진다', async () => {
  const sec = { apiVersion: 'v1', kind: 'Secret', type: 'Opaque',
    metadata: { name: 's', namespace: 'dev', managedFields: [{}], annotations: { 'kubectl.kubernetes.io/last-applied-configuration': '{"data":{"pw":"c2VjcmV0"}}' } },
    data: { pw: Buffer.from('secret\nline2').toString('base64'), bin: Buffer.from([0xff, 0xfe]).toString('base64') } };
  const fake = { getJson: async () => structuredClone(sec), request: async () => ({}) };
  const out = await doDecode(fake as never, 'dev', 's');
  const y = parse(out.body.yaml as string);
  assert.deepEqual(y.stringData, { pw: 'secret\nline2' });
  assert.deepEqual(y.data, { bin: sec.data.bin });
  assert.equal(y.metadata.annotations, undefined); assert.equal(y.metadata.managedFields, undefined);
  const chk = checkApply('secrets', 'dev', 's', out.body.yaml);
  assert.ok(chk.ok, '편집용 YAML 을 그대로 적용할 수 있다');
});
