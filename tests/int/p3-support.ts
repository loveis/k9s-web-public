// P3 통합 테스트 공용: 시험 전용 네임스페이스(공유 k9sweb-fx 는 건드리지 않음)에 객체를 만들고 kubectl 로 상태를 읽는다
import { execFileSync } from 'node:child_process';
import { KUBE_CTX, kubectl } from './harness.ts';

export const kget = (...args: string[]): any => JSON.parse(kubectl('get', ...args, '-o', 'json'));
export const kexists = (...args: string[]): boolean => {
  try { kubectl('get', ...args); return true; } catch { return false; }
};

/** 시험 네임스페이스를 비우고 새로 만든 뒤 객체를 적용한다 */
export function setupNs(ns: string, objects: unknown[]): void {
  try { kubectl('delete', 'ns', ns, '--wait=true', '--ignore-not-found=true', '--timeout=90s'); } catch { /* 없으면 통과 */ }
  const list = { apiVersion: 'v1', kind: 'List', items: [{ apiVersion: 'v1', kind: 'Namespace', metadata: { name: ns } }, ...objects.map((o: any) => ({ ...o, metadata: { ...o.metadata, namespace: ns } }))] };
  execFileSync('kubectl', ['--context', KUBE_CTX, 'apply', '-f', '-'], { input: JSON.stringify(list), encoding: 'utf8' });
}
export const teardownNs = (ns: string): void => { try { kubectl('delete', 'ns', ns, '--wait=false', '--ignore-not-found=true'); } catch { /* 이미 없음 */ } };

const pause = { name: 'c', image: 'registry.k8s.io/pause:3.10' };
export const B64 = (s: string): string => Buffer.from(s).toString('base64');
export const SECRET_PLAIN = { user: 'admin-p3', pass: 'S3cr3t-Value!p3' };

export const objects = (): unknown[] => [
  { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web' }, spec: { replicas: 1, selector: { matchLabels: { a: 'web' } }, template: { metadata: { labels: { a: 'web' } }, spec: { containers: [pause] } } } },
  { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'cfg' }, data: { k: 'v1' } },
  { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'victim' }, data: { k: 'x' } },
  { apiVersion: 'v1', kind: 'Secret', metadata: { name: 'creds' }, type: 'Opaque', data: { user: B64(SECRET_PLAIN.user), pass: B64(SECRET_PLAIN.pass), bin: Buffer.from([0xff, 0xfe, 0x00, 0x80]).toString('base64') } },
  { apiVersion: 'batch/v1', kind: 'CronJob', metadata: { name: 'cj' }, spec: { schedule: '0 0 1 1 *', jobTemplate: { spec: { template: { spec: { restartPolicy: 'Never', containers: [pause] } } } } } },
  { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'solo', labels: { a: 'solo' } }, spec: { terminationGracePeriodSeconds: 1, containers: [pause] } },
];
