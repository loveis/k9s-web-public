// 리소스 읽기 API: 종류별 스냅숏, 객체 상세(describe + yaml + events). Secret 값은 어떤 경로로도 나가지 않는다
import { authorizeCluster } from '../authz/perm.ts';
import { K8sError } from '../k8s/client.ts';
import { describe, type EventLite } from '../k8s/describe.ts';
import { KINDS, objectPath } from '../k8s/kinds.ts';
import { toYaml } from '../k8s/yaml-filter.ts';
import { ts } from '../k8s/normalize/common.ts';
import { send, sendErr, type ApiCtx } from './http.ts';

/** K8s 이름 규칙 (URL 경로에 그대로 들어가므로 엄격히 검사한다) */
export const NAME_RE = /^[a-z0-9]([-a-z0-9.]{0,251}[a-z0-9])?$/;

export async function handleResources(c: ApiCtx): Promise<boolean> {
  const { method, path, db, registry } = c;
  if (method !== 'GET') return false;
  const m = /^\/api\/c\/([A-Za-z0-9_-]+)\/r\/([a-z]+)(?:\/([^/]+)\/([^/]+))?$/.exec(path);
  if (!m) return false;
  const [, cid, kindKey, nsRaw, nameRaw] = m as unknown as [string, string, string, string | undefined, string | undefined];
  const kind = Object.hasOwn(KINDS, kindKey) ? KINDS[kindKey]! : null;
  const a = authorizeCluster(db, c.auth.user, cid, null, { ip: c.ip, reqId: c.reqId, protectedNs: c.config.protectedNs });
  if (!a.ok) { sendErr(c, a.status, a.error); return true; }
  if (!kind) { sendErr(c, 404, 'unknown_kind'); return true; }
  const rt = registry.runtime(cid);
  if (!rt) { sendErr(c, 502, 'cluster_unavailable', '클러스터 연결 정보를 읽을 수 없습니다.'); return true; }

  if (nsRaw === undefined) {
    const ns = c.url.searchParams.get('ns') ?? 'all';
    if (ns !== 'all' && !NAME_RE.test(ns)) { sendErr(c, 400, 'invalid_ns'); return true; }
    const { lw, release } = rt.store.acquire(kindKey);
    try {
      const state = await lw.whenSettled();
      send(c.res, 200, { cid, kind: kindKey, ns, state, scope: lw.scope, metrics: rt.store.metricsAvailable, rows: state === 'ready' ? lw.snapshot(ns) : [] });
    } finally { release(); }
    return true;
  }

  let ns: string, name: string;
  try { ns = decodeURIComponent(nsRaw), name = decodeURIComponent(nameRaw!); } catch { sendErr(c, 400, 'invalid_name'); return true; } // 잘못된 퍼센트 인코딩
  const nsOk = kind.namespaced ? NAME_RE.test(ns) : ns === '-';
  if (!nsOk || !NAME_RE.test(name)) { sendErr(c, 400, 'invalid_name'); return true; }
  try {
    const obj = await rt.client.getJson(objectPath(kind, ns, name));
    obj.kind = obj.kind ?? kind.objKind;
    const fs = `involvedObject.name=${name},involvedObject.kind=${kind.objKind}`;
    const evPath = kind.namespaced ? `/api/v1/namespaces/${ns}/events` : '/api/v1/events';
    let events: EventLite[] = [];
    try {
      const ev = await rt.client.getJson(evPath, { fieldSelector: fs, limit: '100' });
      events = (ev.items ?? []).map((e: any) => ({
        type: e.type ?? 'Normal', reason: e.reason ?? '', message: e.message ?? '', count: e.count ?? 1,
        last: ts(e.lastTimestamp) ?? ts(e.eventTime), src: e.source?.component ?? e.reportingComponent ?? '',
      })).sort((x: EventLite, y: EventLite) => (y.last ?? 0) - (x.last ?? 0));
    } catch { /* 이벤트 조회 권한이 없어도 상세는 보여 준다 */ }
    send(c.res, 200, { kind: kindKey, ns, name, describe: describe(obj, events), yaml: toYaml(obj), events });
  } catch (e) {
    if (e instanceof K8sError) sendErr(c, e.status === 404 ? 404 : e.status === 403 ? 403 : 502, e.status === 404 ? 'not_found' : 'k8s_error', e.message);
    else sendErr(c, 502, 'k8s_error', e instanceof Error ? e.message : String(e));
  }
  return true;
}
