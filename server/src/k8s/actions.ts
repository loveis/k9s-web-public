// 변경 작업의 K8s 호출부: delete·scale·restart·apply·trigger·suspend·cordon·decode (권한·감사는 api/mutations.ts 가 맡는다)
import { randomInt } from 'node:crypto';
import { parse, stringify } from 'yaml';
import type { K8sClient } from './client.ts';
import { KINDS, objectPath } from './kinds.ts';
import { filterObject, toYaml } from './yaml-filter.ts';

export type Action = 'delete' | 'scale' | 'restart' | 'apply' | 'trigger' | 'suspend' | 'cordon' | 'decode';

/** 작업별로 허용하는 종류. apply 는 events 를 뺀 전부지만 USER_APPLY_KINDS 밖은 관리자만 (api/mutations.ts) */
export const ACTION_KINDS: Record<Action, readonly string[]> = {
  delete: ['pods', 'deploy', 'sts', 'ds', 'jobs', 'cronjobs', 'svc', 'ing', 'cm', 'secrets', 'pvc'],
  scale: ['deploy', 'sts'],
  restart: ['deploy', 'sts', 'ds'],
  apply: ['pods', 'deploy', 'sts', 'ds', 'rs', 'jobs', 'cronjobs', 'svc', 'ing', 'cm', 'secrets', 'pvc', 'nodes', 'ns'],
  trigger: ['cronjobs'],
  suspend: ['cronjobs'],
  cordon: ['nodes'],
  decode: ['secrets'],
};

/** 일반 사용자(edit 권한)도 YAML 을 적용할 수 있는 종류 */
export const USER_APPLY_KINDS: readonly string[] = ['pods', 'deploy', 'cm'];

export const MAX_REPLICAS = 20;
export const APPLY_MAX_BYTES = 262_144;

/** 입력 오류 등 K8s 호출 전에 거부하는 경우 (status 는 HTTP 상태) */
export class ActionError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export interface ActionOut { msg: string; body: Record<string, unknown> }
type Client = Pick<K8sClient, 'request' | 'getJson'>;

const MERGE = 'application/merge-patch+json';
const merge = (c: Client, path: string, body: unknown): Promise<any> => c.request('PATCH', path, { body, contentType: MERGE });

export async function doDelete(c: Client, kind: string, ns: string, name: string, o: { cascade?: boolean; force?: boolean }): Promise<ActionOut> {
  const k = KINDS[kind]!;
  const body: Record<string, unknown> = { apiVersion: 'v1', kind: 'DeleteOptions', propagationPolicy: o.cascade === false ? 'Orphan' : 'Background' };
  if (o.force) body.gracePeriodSeconds = 0;
  await c.request('DELETE', objectPath(k, ns, name), { body });
  return { msg: o.force ? 'force (grace period 0)' : '', body: {} };
}

export async function doScale(c: Client, kind: string, ns: string, name: string, replicas: unknown): Promise<ActionOut> {
  if (typeof replicas !== 'number' || !Number.isInteger(replicas) || replicas < 0 || replicas > MAX_REPLICAS) throw new ActionError(400, `replicas 는 0~${MAX_REPLICAS} 사이의 정수여야 합니다.`);
  const path = objectPath(KINDS[kind]!, ns, name) + '/scale';
  const old = (await c.getJson(path))?.spec?.replicas ?? 0;
  if (old !== replicas) await merge(c, path, { spec: { replicas } });
  return { msg: `${old} → ${replicas}`, body: { from: old, to: replicas } };
}

export async function doRestart(c: Client, kind: string, ns: string, name: string, now: Date = new Date()): Promise<ActionOut> {
  await merge(c, objectPath(KINDS[kind]!, ns, name), { spec: { template: { metadata: { annotations: { 'kubectl.kubernetes.io/restartedAt': now.toISOString() } } } } });
  return { msg: '', body: {} };
}

const suffix = (): string => Array.from({ length: 5 }, () => 'bcdfghjklmnpqrstvwxz2456789'[randomInt(27)]).join('');

export async function doTrigger(c: Client, ns: string, name: string): Promise<ActionOut> {
  const cj = await c.getJson(objectPath(KINDS.cronjobs!, ns, name));
  const jobName = `${name.slice(0, 44)}-manual-${suffix()}`;
  const tpl = cj.spec?.jobTemplate ?? {};
  await c.request('POST', `/apis/batch/v1/namespaces/${ns}/jobs`, { body: {
    apiVersion: 'batch/v1', kind: 'Job',
    metadata: {
      name: jobName, namespace: ns, labels: tpl.metadata?.labels ?? {},
      annotations: { ...(tpl.metadata?.annotations ?? {}), 'cronjob.kubernetes.io/instantiate': 'manual' },
      ownerReferences: [{ apiVersion: 'batch/v1', kind: 'CronJob', name, uid: cj.metadata?.uid, controller: true }],
    },
    spec: tpl.spec ?? {},
  } });
  return { msg: `job/${jobName} 생성`, body: { job: jobName } };
}

export async function doSuspend(c: Client, ns: string, name: string, want?: unknown): Promise<ActionOut> {
  const path = objectPath(KINDS.cronjobs!, ns, name);
  const cur = !!(await c.getJson(path)).spec?.suspend;
  const suspend = typeof want === 'boolean' ? want : !cur;
  await merge(c, path, { spec: { suspend } });
  return { msg: suspend ? '중지' : '재개', body: { suspend } };
}

export async function doCordon(c: Client, name: string, want?: unknown): Promise<ActionOut> {
  const path = objectPath(KINDS.nodes!, '-', name);
  const cur = !!(await c.getJson(path)).spec?.unschedulable;
  const unschedulable = typeof want === 'boolean' ? want : !cur;
  await merge(c, path, { spec: { unschedulable } });
  return { msg: unschedulable ? 'cordoned' : 'uncordoned', body: { unschedulable } };
}

/** Secret 값을 디코딩해서 돌려준다. UTF-8 이 아니면 binary 로 표시하고 base64 그대로. 값은 감사·로그에 남기지 않는다. */
export async function doDecode(c: Client, ns: string, name: string): Promise<ActionOut> {
  const s = await c.getJson(objectPath(KINDS.secrets!, ns, name));
  const data: Record<string, { value: string; binary: boolean }> = {};
  for (const [k, v] of Object.entries<string>(s.data ?? {})) {
    const buf = Buffer.from(String(v), 'base64');
    try { data[k] = { value: new TextDecoder('utf-8', { fatal: true }).decode(buf), binary: false }; }
    catch { data[k] = { value: String(v), binary: true }; }
  }
  // 편집용 YAML: 값을 stringData(UTF-8) 로 펼치고, UTF-8 이 아닌 값은 data(base64) 로 둔다
  const ed = filterObject(s), sd: Record<string, string> = {}, bin: Record<string, string> = {};
  for (const [k, v] of Object.entries(data)) (v.binary ? bin : sd)[k] = v.value;
  if (Object.keys(bin).length) ed.data = bin;
  ed.stringData = sd;
  return { msg: `${Object.keys(data).length}개 키`, body: { data, yaml: stringify(ed, { lineWidth: 0 }) } };
}

/** apiVersion 문자열: 'apis/apps/v1' → 'apps/v1', 'api/v1' → 'v1' */
const apiVersionOf = (base: string): string => base.replace(/^apis?\//, '');

export type ApplyCheck = { ok: true; obj: any } | { ok: false; status: number; message: string; code?: string; paths?: string[] };

const SAFE_CAPS = new Set(['NET_BIND_SERVICE']);
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * 노드·호스트 탈출로 이어지는 파드 스펙 필드의 JSON 경로 목록 (빈 배열이면 안전).
 * 호스트 네임스페이스 공유, hostPath, privileged·권한 상승, NET_BIND_SERVICE 외 capability 추가, procMount Unmasked 를 찾는다.
 * `spec` 은 파드 spec 이고 `base` 는 오류 메시지에 쓸 그 경로 접두사(pods: 'spec', deploy: 'spec.template.spec').
 */
export function findUnsafePodSpec(spec: unknown, base: string): string[] {
  const out: string[] = [];
  if (!isObj(spec)) return out;
  for (const f of ['hostPID', 'hostIPC', 'hostNetwork']) if (spec[f] === true) out.push(`${base}.${f}`);
  if (Array.isArray(spec.volumes)) spec.volumes.forEach((v, i) => { if (isObj(v) && v.hostPath != null) out.push(`${base}.volumes[${i}].hostPath`); });
  for (const group of ['containers', 'initContainers', 'ephemeralContainers']) {
    const list = spec[group];
    if (!Array.isArray(list)) continue;
    list.forEach((ctr, i) => {
      const sc = isObj(ctr) ? ctr.securityContext : null;
      if (!isObj(sc)) return;
      const p = `${base}.${group}[${i}].securityContext`;
      if (sc.privileged === true) out.push(`${p}.privileged`);
      if (sc.allowPrivilegeEscalation === true) out.push(`${p}.allowPrivilegeEscalation`);
      if (sc.procMount === 'Unmasked') out.push(`${p}.procMount`);
      const add = isObj(sc.capabilities) ? sc.capabilities.add : null;
      if (Array.isArray(add)) add.forEach((cap, j) => { if (!SAFE_CAPS.has(String(cap).toUpperCase().replace(/^CAP_/, ''))) out.push(`${p}.capabilities.add[${j}]`); });
    });
  }
  return out;
}

/** 종류별 파드 스펙 위치 (안전 검사용) */
const POD_SPEC_AT: Record<string, string> = {
  pods: 'spec', deploy: 'spec.template.spec', sts: 'spec.template.spec', ds: 'spec.template.spec', rs: 'spec.template.spec',
  jobs: 'spec.template.spec', cronjobs: 'spec.jobTemplate.spec.template.spec',
};
const at = (o: any, path: string): unknown => path.split('.').reduce((v, k) => (isObj(v) ? v[k] : undefined), o);

/**
 * YAML 적용 전 검사 (§3.4): 종류 제한(events 제외), 본문의 kind·apiVersion·namespace·name 이 URL 과 같아야 한다.
 * 파드 템플릿을 가진 종류는 노드 탈출 필드를 거부한다. 통과하면 status·managedFields 를 뗀 객체를 돌려준다.
 */
export function checkApply(kind: string, ns: string, name: string, text: unknown): ApplyCheck {
  const def = Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined;
  if (!def || !ACTION_KINDS.apply.includes(kind)) return { ok: false, status: 400, message: '이 종류는 YAML 편집을 지원하지 않습니다.' };
  if (typeof text !== 'string' || !text.trim()) return { ok: false, status: 400, message: 'yaml 이 비어 있습니다.' };
  if (Buffer.byteLength(text) > APPLY_MAX_BYTES) return { ok: false, status: 400, message: 'YAML 이 너무 큽니다.' };
  let obj: any;
  try { obj = parse(text, { maxAliasCount: 20, uniqueKeys: true }); } catch (e) { return { ok: false, status: 400, message: `YAML 문법 오류: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}` }; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, status: 400, message: 'YAML 최상위는 객체여야 합니다.' };
  const md = obj.metadata ?? {};
  const nsOk = def.namespaced ? md.namespace === ns : md.namespace == null;
  if (obj.kind !== def.objKind || obj.apiVersion !== apiVersionOf(def.base) || md.name !== name || !nsOk) return { ok: false, status: 400, message: '대상 불일치' };
  const specAt = POD_SPEC_AT[kind];
  if (specAt) {
    const paths = findUnsafePodSpec(at(obj, specAt), specAt);
    if (paths.length) return { ok: false, status: 400, code: 'unsafe_pod_spec', paths, message: `안전하지 않은 파드 스펙이라 적용할 수 없습니다 — ${paths.join(', ')}` };
  }
  delete obj.status;
  delete md.managedFields;
  return { ok: true, obj };
}

/** 검사를 통과한 객체를 PUT 으로 교체한다 (resourceVersion 이 있으면 서버가 충돌을 검사). 적용 뒤 필터된 YAML 을 돌려준다. */
export async function doApply(c: Client, kind: string, ns: string, name: string, obj: any): Promise<ActionOut> {
  const out = await c.request('PUT', objectPath(KINDS[kind]!, ns, name), { body: obj });
  out.kind = out.kind ?? KINDS[kind]!.objKind;
  return { msg: '', body: { yaml: toYaml(out) } };
}
