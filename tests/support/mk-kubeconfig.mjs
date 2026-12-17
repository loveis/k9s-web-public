// 통합 테스트용 별도 ServiceAccount(k9sweb-e2e)와 토큰 기반 inline kubeconfig 를 만든다 (앱 SA 와 무관, stdout 으로 출력)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const CTX = process.env.K9SWEB_KUBE_CONTEXT ?? 'docker-desktop';
// K9SWEB_E2E_WRITE=1 이면 변경 작업(P3 통합 테스트)용 별도 SA·ClusterRole(k9sweb-e2e-write)을 만든다. 기본(읽기 전용)은 그대로.
const WRITE = process.env.K9SWEB_E2E_WRITE === '1';
// K9SWEB_E2E_NSONLY=1 이면 클러스터 범위 권한이 전혀 없고 k9sweb-fx 네임스페이스의 Role 만 가진 SA(k9sweb-e2e-ns)를 만든다 (네임스페이스 fallback 시험)
const NSONLY = process.env.K9SWEB_E2E_NSONLY === '1', FX = 'k9sweb-fx';
const NS = 'k9sweb-it', SA = NSONLY ? 'k9sweb-e2e-ns' : WRITE ? 'k9sweb-e2e-write' : 'k9sweb-e2e', ROLE = NSONLY ? 'k9sweb-e2e-ns' : WRITE ? 'k9sweb-e2e-write' : 'k9sweb-e2e-read';
const VERBS = WRITE ? ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete'] : ['get', 'list', 'watch'];
const kubectl = (args, input) => execFileSync('kubectl', ['--context', CTX, ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

const nsOnlyItems = [
  { apiVersion: 'v1', kind: 'Namespace', metadata: { name: NS } },
  { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: SA, namespace: NS } },
  { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'Role', metadata: { name: ROLE, namespace: FX }, rules: [
    { apiGroups: [''], resources: ['pods', 'services', 'configmaps', 'secrets', 'persistentvolumeclaims', 'events'], verbs: VERBS },
    { apiGroups: ['apps'], resources: ['deployments', 'statefulsets', 'daemonsets', 'replicasets'], verbs: VERBS },
    { apiGroups: ['batch'], resources: ['jobs', 'cronjobs'], verbs: VERBS },
    { apiGroups: ['networking.k8s.io'], resources: ['ingresses'], verbs: VERBS },
  ] },
  { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'RoleBinding', metadata: { name: ROLE, namespace: FX }, roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: ROLE }, subjects: [{ kind: 'ServiceAccount', name: SA, namespace: NS }] },
];
const manifest = JSON.stringify({
  apiVersion: 'v1', kind: 'List', items: NSONLY ? nsOnlyItems : [
    { apiVersion: 'v1', kind: 'Namespace', metadata: { name: NS } },
    { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: SA, namespace: NS } },
    { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name: ROLE }, rules: [
      { apiGroups: [''], resources: ['pods', 'services', 'configmaps', 'secrets', 'persistentvolumeclaims', 'nodes', 'namespaces', 'events'], verbs: VERBS },
      { apiGroups: [''], resources: WRITE ? ['pods/log', 'pods/exec'] : ['pods/log'], verbs: WRITE ? ['get', 'create'] : ['get'] }, // 로그(P4)는 읽기 SA 도, exec(P4)는 쓰기 SA 만
      { apiGroups: ['apps'], resources: ['deployments', 'deployments/scale', 'statefulsets', 'statefulsets/scale', 'daemonsets', 'replicasets'], verbs: VERBS },
      { apiGroups: ['batch'], resources: ['jobs', 'cronjobs'], verbs: VERBS },
      { apiGroups: ['networking.k8s.io'], resources: ['ingresses'], verbs: VERBS },
    ] },
    { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRoleBinding', metadata: { name: ROLE }, roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: ROLE }, subjects: [{ kind: 'ServiceAccount', name: SA, namespace: NS }] },
  ],
});
kubectl(['apply', '-f', '-'], manifest);
const token = kubectl(['-n', NS, 'create', 'token', SA, '--duration=2h']).trim();

const cfg = JSON.parse(kubectl(['config', 'view', '--minify', '--raw', '-o', 'json']));
const cluster = cfg.clusters[0].cluster;
const ca = cluster['certificate-authority-data'] ?? Buffer.from(readFileSync(cluster['certificate-authority'])).toString('base64');
const name = 'k9sweb-e2e'; // context 이름은 읽기·쓰기 SA 모두 같게 둔다 (harness.registerCluster 가 이 이름을 쓴다)
process.stdout.write(`apiVersion: v1
kind: Config
current-context: ${name}
clusters:
- name: ${name}
  cluster:
    server: ${cluster.server}
    certificate-authority-data: ${ca}
contexts:
- name: ${name}
  context: {cluster: ${name}, user: ${name}, namespace: k9sweb-fx}
users:
- name: ${name}
  user:
    token: ${token}
`);
