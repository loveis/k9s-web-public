// checkApply 의 위험 파드 스펙 거부: 필드마다 400 unsafe_pod_spec + JSON 경로 (pods, deploy.spec.template.spec)
import test from 'node:test';
import assert from 'node:assert/strict';
import { stringify } from 'yaml';
import { checkApply } from '../../server/src/k8s/actions.ts';

const podY = (spec: object): string => stringify({ apiVersion: 'v1', kind: 'Pod', metadata: { name: 'x', namespace: 'dev' }, spec: { containers: [{ name: 'a', image: 'i' }], ...spec } });
const depY = (spec: object): string => stringify({ apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'x', namespace: 'dev' }, spec: { template: { spec: { containers: [{ name: 'a', image: 'i' }], ...spec } } } });
const ctr = (group: string, sc: object) => ({ [group]: [{ name: 'a', image: 'i', securityContext: sc }] });

const CASES: [string, object, string][] = [
  ['hostPID', { hostPID: true }, 'hostPID'],
  ['hostIPC', { hostIPC: true }, 'hostIPC'],
  ['hostNetwork', { hostNetwork: true }, 'hostNetwork'],
  ['hostPath', { volumes: [{ name: 'e', emptyDir: {} }, { name: 'h', hostPath: { path: '/' } }] }, 'volumes[1].hostPath'],
];
for (const group of ['containers', 'initContainers', 'ephemeralContainers']) {
  CASES.push(
    [`${group} privileged`, ctr(group, { privileged: true }), `${group}[0].securityContext.privileged`],
    [`${group} allowPrivilegeEscalation`, ctr(group, { allowPrivilegeEscalation: true }), `${group}[0].securityContext.allowPrivilegeEscalation`],
    [`${group} procMount`, ctr(group, { procMount: 'Unmasked' }), `${group}[0].securityContext.procMount`],
    [`${group} SYS_ADMIN`, ctr(group, { capabilities: { add: ['SYS_ADMIN'] } }), `${group}[0].securityContext.capabilities.add[0]`],
    [`${group} NET_ADMIN`, ctr(group, { capabilities: { add: ['NET_ADMIN'] } }), `${group}[0].securityContext.capabilities.add[0]`],
    [`${group} ALL`, ctr(group, { capabilities: { add: ['ALL'] } }), `${group}[0].securityContext.capabilities.add[0]`],
    [`${group} 기타 capability`, ctr(group, { capabilities: { add: ['NET_BIND_SERVICE', 'CAP_SYS_PTRACE'] } }), `${group}[0].securityContext.capabilities.add[1]`],
  );
}

for (const [label, spec, path] of CASES) {
  test(`pods 거부: ${label}`, () => {
    const r = checkApply('pods', 'dev', 'x', podY(spec));
    assert.equal(r.ok, false);
    if (!r.ok) { assert.equal(r.status, 400); assert.equal(r.code, 'unsafe_pod_spec'); assert.deepEqual(r.paths, [`spec.${path}`]); }
  });
  test(`deploy 거부: ${label}`, () => {
    const r = checkApply('deploy', 'dev', 'x', depY(spec));
    assert.equal(r.ok, false);
    if (!r.ok) { assert.equal(r.status, 400); assert.equal(r.code, 'unsafe_pod_spec'); assert.deepEqual(r.paths, [`spec.template.spec.${path}`]); }
  });
}

test('여러 위반은 경로를 모두 돌려준다', () => {
  const r = checkApply('deploy', 'dev', 'x', depY({ hostPID: true, hostNetwork: true, ...ctr('containers', { privileged: true }) }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.deepEqual(r.paths, ['spec.template.spec.hostPID', 'spec.template.spec.hostNetwork', 'spec.template.spec.containers[0].securityContext.privileged']);
});

test('안전한 스펙은 통과 (false 값·NET_BIND_SERVICE·다른 procMount·emptyDir)', () => {
  const ok = { hostPID: false, hostIPC: false, hostNetwork: false, volumes: [{ name: 'e', emptyDir: {} }],
    containers: [{ name: 'a', image: 'i', securityContext: { privileged: false, allowPrivilegeEscalation: false, procMount: 'Default', capabilities: { add: ['NET_BIND_SERVICE'], drop: ['ALL'] } } }] };
  assert.equal(checkApply('pods', 'dev', 'x', podY(ok)).ok, true);
  assert.equal(checkApply('deploy', 'dev', 'x', depY(ok)).ok, true);
});

test('ConfigMap 은 이 검사 대상이 아니다', () => {
  assert.equal(checkApply('cm', 'dev', 'x', stringify({ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'x', namespace: 'dev' }, data: { hostPID: 'true' } })).ok, true);
});
