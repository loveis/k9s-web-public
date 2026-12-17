// YAML 적용 가드: 종류 제한, 대상 일치, Secret 거부, status·managedFields 제거 (§3.4)
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_KINDS, checkApply } from '../../server/src/k8s/actions.ts';

const cm = (extra = '', name = 'app', ns = 'dev') => `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: ${name}\n  namespace: ${ns}\n${extra}data:\n  a: b\n`;
const dep = `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n  namespace: dev\nspec:\n  replicas: 2\nstatus:\n  readyReplicas: 2\n`;
const pod = `apiVersion: v1\nkind: Pod\nmetadata:\n  name: p\n  namespace: dev\n  managedFields:\n  - manager: x\nspec: {}\nstatus: {phase: Running}\n`;

test('pods·deploy·cm 만 허용하고 나머지 종류는 400', () => {
  assert.deepEqual([...ACTION_KINDS.apply], ['pods', 'deploy', 'cm']);
  for (const k of ['sts', 'ds', 'svc', 'ing', 'jobs', 'cronjobs', 'pvc', 'nodes', 'ns', 'rs', 'events', 'nope']) {
    const r = checkApply(k, 'dev', 'x', cm());
    assert.equal(r.ok, false, k); assert.equal(!r.ok && r.status, 400);
  }
});

test('Secret 은 URL 종류로도 본문 kind 로도 거부', () => {
  const a = checkApply('secrets', 'dev', 'app', cm());
  assert.ok(!a.ok && /Secret/.test(a.message));
  const b = checkApply('cm', 'dev', 'app', 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: app\n  namespace: dev\ndata: {a: Yg==}\n');
  assert.ok(!b.ok && /Secret/.test(b.message));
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
