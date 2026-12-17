// 지원하는 15종(RES 14종 + ReplicaSet)의 API 경로·범위·정규화 함수 정의
import { normalizeCronJob, normalizeDeploy, normalizeDs, normalizeJob, normalizeRs, normalizeSts } from './normalize/workloads.ts';
import { normalizeCm, normalizeEvent, normalizeIng, normalizeNode, normalizeNs, normalizePvc, normalizeSecret, normalizeSvc } from './normalize/misc.ts';
import { normalizePod } from './normalize/pod.ts';
import type { Row } from './normalize/common.ts';

export interface KindDef {
  key: string;
  /** 'api/v1' 같은 그룹 경로 */
  base: string;
  plural: string;
  /** 객체 kind (describe·yaml 필터용) */
  objKind: string;
  namespaced: boolean;
  normalize: (o: any, prev?: Row) => Row;
  /** 이 시각보다 오래된 행은 버린다 (event: 1시간) */
  maxAgeMs?: number;
}

const def = (key: string, base: string, plural: string, objKind: string, namespaced: boolean, normalize: KindDef['normalize'], maxAgeMs?: number): KindDef =>
  ({ key, base, plural, objKind, namespaced, normalize, maxAgeMs });

export const KINDS: Record<string, KindDef> = Object.fromEntries([
  def('pods', 'api/v1', 'pods', 'Pod', true, normalizePod),
  def('deploy', 'apis/apps/v1', 'deployments', 'Deployment', true, normalizeDeploy),
  def('sts', 'apis/apps/v1', 'statefulsets', 'StatefulSet', true, normalizeSts),
  def('ds', 'apis/apps/v1', 'daemonsets', 'DaemonSet', true, normalizeDs),
  def('rs', 'apis/apps/v1', 'replicasets', 'ReplicaSet', true, normalizeRs),
  def('jobs', 'apis/batch/v1', 'jobs', 'Job', true, normalizeJob),
  def('cronjobs', 'apis/batch/v1', 'cronjobs', 'CronJob', true, normalizeCronJob),
  def('svc', 'api/v1', 'services', 'Service', true, normalizeSvc),
  def('ing', 'apis/networking.k8s.io/v1', 'ingresses', 'Ingress', true, normalizeIng),
  def('cm', 'api/v1', 'configmaps', 'ConfigMap', true, normalizeCm),
  def('secrets', 'api/v1', 'secrets', 'Secret', true, normalizeSecret),
  def('pvc', 'api/v1', 'persistentvolumeclaims', 'PersistentVolumeClaim', true, normalizePvc),
  def('nodes', 'api/v1', 'nodes', 'Node', false, normalizeNode),
  def('ns', 'api/v1', 'namespaces', 'Namespace', false, normalizeNs),
  def('events', 'api/v1', 'events', 'Event', true, normalizeEvent, 3600_000),
].map((k) => [k.key, k]));

export const isKind = (k: string): boolean => Object.hasOwn(KINDS, k);

/** list/watch 경로. ns 가 있고 namespaced 면 네임스페이스 범위. */
export function listPath(k: KindDef, ns?: string): string {
  return k.namespaced && ns ? `/${k.base}/namespaces/${ns}/${k.plural}` : `/${k.base}/${k.plural}`;
}
export const objectPath = (k: KindDef, ns: string, name: string): string =>
  k.namespaced ? `/${k.base}/namespaces/${ns}/${k.plural}/${name}` : `/${k.base}/${k.plural}/${name}`;
