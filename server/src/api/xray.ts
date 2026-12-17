// XRay·Pulses API: GET /api/c/:cid/xray?root= , GET /api/c/:cid/pulses?ns= . 정규화 store 만 읽으므로 Secret 값은 나가지 않는다
import { authorizeCluster } from '../authz/perm.ts';
import { buildPulses, PULSES_KINDS } from '../k8s/pulses.ts';
import { buildXray, XRAY_ROOTS, xrayKinds } from '../k8s/xray.ts';
import { NAME_RE } from './resources.ts';
import { send, sendErr, type ApiCtx } from './http.ts';

export async function handleXray(c: ApiCtx): Promise<boolean> {
  const { method, path, db, registry } = c;
  const m = /^\/api\/c\/([A-Za-z0-9_-]+)\/(xray|pulses)$/.exec(path);
  if (!m || method !== 'GET') return false;
  const [, cid, what] = m as unknown as [string, string, 'xray' | 'pulses'];
  const a = authorizeCluster(db, c.auth.user, cid, null, { ip: c.ip, reqId: c.reqId, protectedNs: c.config.protectedNs });
  if (!a.ok) { sendErr(c, a.status, a.error); return true; }
  const rt = registry.runtime(cid);
  if (!rt) { sendErr(c, 502, 'cluster_unavailable', '클러스터 연결 정보를 읽을 수 없습니다.'); return true; }

  let root = '', ns = 'all';
  if (what === 'xray') {
    root = c.url.searchParams.get('root') ?? 'deploy';
    if (!(XRAY_ROOTS as readonly string[]).includes(root)) { sendErr(c, 400, 'invalid_root'); return true; }
  } else {
    ns = c.url.searchParams.get('ns') ?? 'all';
    if (ns !== 'all' && !NAME_RE.test(ns)) { sendErr(c, 400, 'invalid_ns'); return true; }
  }
  const kinds = what === 'xray' ? xrayKinds(root) : PULSES_KINDS;
  const held = kinds.map((k) => rt.store.acquire(k));
  try {
    const states = await Promise.all(held.map((h) => h.lw.whenSettled()));
    const data: Record<string, any[] | null> = {};
    kinds.forEach((k, i) => { data[k] = states[i] === 'ready' ? held[i]!.lw.snapshot('all') : null; });
    if (what === 'xray') send(c.res, 200, { cid, root, roots: buildXray(data, root) });
    else send(c.res, 200, { cid, ...buildPulses(data, ns, rt.store.metricsAvailable) });
  } finally { for (const h of held) h.release(); }
  return true;
}
