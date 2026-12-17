// 클러스터 API: 목록(grant 기준), kubeconfig context 미리보기·연결 시험, 등록·수정·삭제·상태 확인·전환
import { grantOf, effectiveLevel, authorizeCluster } from '../authz/perm.ts';
import { KubeconfigError, listContexts, sanitizeKubeconfig, type SanitizedKc } from '../clusters/kubeconfig.ts';
import { testConnection } from '../clusters/registry.ts';
import { audit, requireAdmin, send, sendErr, type ApiCtx, type Obj } from './http.ts';

const ENVS = new Set(['prod', 'stg', 'dev', 'local']);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** 정화 실패는 400 으로 돌려주고 true. */
function kcFail(c: ApiCtx, e: unknown, act?: string, tgt = ''): boolean {
  if (!(e instanceof KubeconfigError)) return false;
  if (act) audit(c, { act, tgt, cl: tgt, res: 'fail', msg: e.message });
  sendErr(c, 400, 'kubeconfig_rejected', e.message, { field: e.field });
  return true;
}

function sanitizeBody(c: ApiCtx, b: Obj, act?: string, tgt = ''): SanitizedKc | null {
  try { return sanitizeKubeconfig(str(b.kubeconfig) ? (b.kubeconfig as string) : '', str(b.context) || undefined); }
  catch (e) { if (kcFail(c, e, act, tgt)) return null; throw e; }
}

export async function handleClusters(c: ApiCtx): Promise<boolean> {
  const { method, path, db, registry } = c;

  if (method === 'GET' && path === '/api/clusters') {
    const out = [];
    for (const row of registry.rows()) {
      const g = grantOf(db, c.auth.user, row.id);
      if (g) out.push(registry.view(row, effectiveLevel(g, row.ro)!));
    }
    send(c.res, 200, { clusters: out });
    return true;
  }

  if (method === 'POST' && path === '/api/kubeconfig/contexts') {
    if (!requireAdmin(c)) return true;
    const b = await c.body();
    if (!b) { sendErr(c, 400, 'bad_json'); return true; }
    try { send(c.res, 200, listContexts(str(b.kubeconfig) ? (b.kubeconfig as string) : '')); } catch (e) { if (!kcFail(c, e)) throw e; }
    return true;
  }

  if (method === 'POST' && path === '/api/clusters/test') {
    if (!requireAdmin(c)) return true;
    const b = await c.body();
    if (!b) { sendErr(c, 400, 'bad_json'); return true; }
    const kc = sanitizeBody(c, b);
    if (!kc) return true;
    send(c.res, 200, await testConnection(kc));
    return true;
  }

  if (method === 'POST' && path === '/api/clusters') {
    if (!requireAdmin(c)) return true;
    const b = await c.body();
    if (!b) { sendErr(c, 400, 'bad_json'); return true; }
    const name = str(b.name), env = str(b.env) || 'dev';
    if (!name || name.length > 64) { sendErr(c, 400, 'invalid_name', '클러스터 이름을 입력하세요 (64자 이하).'); return true; }
    if (!ENVS.has(env)) { sendErr(c, 400, 'invalid_env'); return true; }
    if (db.prepare('SELECT 1 FROM clusters WHERE name = ?').get(name)) { sendErr(c, 409, 'name_taken', '같은 이름의 클러스터가 있습니다.'); return true; }
    const kc = sanitizeBody(c, b, 'cluster-add', name);
    if (!kc) return true;
    const first = (db.prepare('SELECT COUNT(*) AS n FROM clusters').get() as { n: number }).n === 0;
    const row = registry.create({ name, env, desc: str(b.desc), kc, ro: b.ro === true, def: b.def === true || first });
    registry.runtime(row.id)?.store.startAlwaysOn();
    await registry.check(row.id);
    audit(c, { act: 'cluster-add', tgt: name, cl: name, msg: `${kc.server} · ${kc.context}${kc.insecure ? ' · insecure-skip-tls-verify 사용' : ''}` });
    send(c.res, 201, { cluster: registry.view(registry.row(row.id)!, 'edit') });
    return true;
  }

  const m = /^\/api\/clusters\/([A-Za-z0-9_-]+)(?:\/(test|switch))?$/.exec(path);
  if (!m) return false;
  const cid = m[1]!, sub = m[2];

  if (method === 'POST' && sub === 'switch') {
    const a = authorizeCluster(db, c.auth.user, cid, null, { protectedNs: c.config.protectedNs });
    if (!a.ok) { sendErr(c, a.status, a.error); return true; }
    audit(c, { act: 'switch', tgt: a.cluster.name, cl: a.cluster.name });
    send(c.res, 200, { cluster: registry.view(registry.row(cid)!, a.level) });
    return true;
  }

  // 이하 관리자 전용
  if (!(method === 'POST' && sub === 'test') && !(method === 'PATCH' && !sub) && !(method === 'DELETE' && !sub)) return false;
  if (!requireAdmin(c)) return true;
  const row = registry.row(cid);
  if (!row) { sendErr(c, 404, 'not_found'); return true; }

  if (method === 'POST' && sub === 'test') {
    const r = await registry.check(cid);
    send(c.res, 200, { ...r, cluster: registry.view(registry.row(cid)!, 'edit') });
    return true;
  }

  if (method === 'PATCH') {
    const b = await c.body();
    if (!b) { sendErr(c, 400, 'bad_json'); return true; }
    const changed: string[] = [];
    let kc: SanitizedKc | null = null;
    if (b.kubeconfig !== undefined) { kc = sanitizeBody(c, b, 'cluster-edit', row.name); if (!kc) return true; }
    const name = b.name !== undefined ? str(b.name) : row.name;
    if (!name || name.length > 64) { sendErr(c, 400, 'invalid_name'); return true; }
    if (name !== row.name && db.prepare('SELECT 1 FROM clusters WHERE name = ?').get(name)) { sendErr(c, 409, 'name_taken'); return true; }
    const env = b.env !== undefined ? str(b.env) : row.env;
    if (!ENVS.has(env)) { sendErr(c, 400, 'invalid_env'); return true; }
    const desc = b.desc !== undefined ? str(b.desc) : row.descr;
    const ro = b.ro !== undefined ? (b.ro === true ? 1 : 0) : row.ro;
    const def = b.def !== undefined ? (b.def === true ? 1 : 0) : row.is_default;
    if (name !== row.name) changed.push(`이름 ${row.name} → ${name}`);
    if (env !== row.env) changed.push(`환경 ${row.env} → ${env}`);
    if (desc !== row.descr) changed.push('설명');
    db.transaction(() => {
      if (def && !row.is_default) db.prepare('UPDATE clusters SET is_default = 0').run();
      db.prepare('UPDATE clusters SET name=?, env=?, descr=?, ro=?, is_default=? WHERE id=?').run(name, env, desc, ro, def, cid);
    })();
    if (kc) { registry.replaceKubeconfig(cid, kc); changed.push(`연결 정보 교체 (${kc.server}${kc.insecure ? ' · insecure-skip-tls-verify' : ''})`); }
    if (changed.length) audit(c, { act: 'cluster-edit', tgt: name, cl: name, msg: changed.join(', ') });
    if (ro !== row.ro) audit(c, { act: 'cluster-ro', tgt: name, cl: name, msg: ro ? '읽기 전용 켬' : '읽기 전용 끔' });
    if (def !== row.is_default) audit(c, { act: 'cluster-default', tgt: name, cl: name, msg: def ? '기본 클러스터로 지정' : '기본 클러스터 해제' });
    if (kc) await registry.check(cid);
    c.hub?.recheckAll();
    send(c.res, 200, { cluster: registry.view(registry.row(cid)!, 'edit') });
    return true;
  }

  // DELETE: 이름 확인 필요
  const b = await c.body();
  if (!b || str(b.confirm) !== row.name) { sendErr(c, 400, 'confirm_mismatch', '클러스터 이름이 일치하지 않습니다.'); return true; }
  registry.remove(cid);
  c.hub?.recheckAll();
  audit(c, { act: 'cluster-delete', tgt: row.name, cl: row.name, msg: row.server_display });
  send(c.res, 200, { ok: true });
  return true;
}
