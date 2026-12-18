// 변경 작업 API: guard(권한) → K8s 호출 → 감사(ok/deny/fail). view 권한은 403+deny 감사, grant 없음은 404
import { PROTECTED_NS_MESSAGE, authorizeCluster } from '../authz/perm.ts';
import { K8sError } from '../k8s/client.ts';
import { ACTION_KINDS, ActionError, USER_APPLY_KINDS, checkApply, doApply, doCordon, doDecode, doDelete, doRestart, doScale, doSuspend, doTrigger, type Action, type ActionOut } from '../k8s/actions.ts';
import { KINDS } from '../k8s/kinds.ts';
import { audit, send, sendErr, type ApiCtx, type Obj } from './http.ts';
import { NAME_RE } from './resources.ts';

const ROUTE = /^\/api\/c\/([A-Za-z0-9_-]+)\/r\/([a-z]+)\/([^/]+)(?:\/([^/]+))?(?:\/(yaml|scale|restart|trigger|suspend|cordon|decode))?$/;
const POST_ACTIONS: Record<string, Action> = { scale: 'scale', restart: 'restart', trigger: 'trigger', suspend: 'suspend', cordon: 'cordon', decode: 'decode' };

interface Target { cid: string; kindKey: string; ns: string; name: string; action: Action }

/** URL 을 (클러스터, 종류, ns, 이름, 작업) 으로 푼다. 맞지 않으면 null. */
function parseTarget(method: string, path: string): Target | null {
  const m = ROUTE.exec(path);
  if (!m) return null;
  const [, cid, kindKey, a, b, sub] = m as unknown as [string, string, string, string, string | undefined, string | undefined];
  if (kindKey === 'nodes' && method === 'POST' && b === 'cordon' && sub === undefined) return { cid, kindKey, ns: '-', name: decodeURIComponent(a), action: 'cordon' }; // /r/nodes/:name/cordon
  if (b === undefined) return null;
  const ns = decodeURIComponent(a), name = decodeURIComponent(b);
  if (method === 'DELETE' && !sub) return { cid, kindKey, ns, name, action: 'delete' };
  if (method === 'PUT' && sub === 'yaml') return { cid, kindKey, ns, name, action: 'apply' };
  if (method === 'POST' && sub && POST_ACTIONS[sub]) return { cid, kindKey, ns, name, action: POST_ACTIONS[sub]! };
  return null;
}

const clip = (s: string): string => (s.length > 200 ? s.slice(0, 200) + '…' : s);

export async function handleMutations(c: ApiCtx): Promise<boolean> {
  const { method, path, db, registry } = c;
  if (method === 'GET') return false;
  let t: Target | null;
  try { t = parseTarget(method, path); } catch { sendErr(c, 400, 'invalid_name', '이름 형식이 올바르지 않습니다.'); return true; } // 잘못된 퍼센트 인코딩
  if (!t) return false;
  const k = Object.hasOwn(KINDS, t.kindKey) ? KINDS[t.kindKey]! : null;
  const tgt = clip(`${k ? k.objKind.toLowerCase() : t.kindKey}/${t.name}`);
  const ns = t.ns === '-' ? '' : t.ns;

  const a = authorizeCluster(db, c.auth.user, t.cid, t.action, { ip: c.ip, reqId: c.reqId, ns: clip(ns), tgt, protectedNs: c.config.protectedNs });
  if (!a.ok) { sendErr(c, a.status, a.error, a.message || undefined); return true; }
  const cl = a.cluster.name;
  const fail = (status: number, error: string, message: string, extra: Obj = {}): true => {
    audit(c, { act: t.action, tgt, ns: clip(ns), cl, res: 'fail', msg: clip(message), detail: { status, error, ...extra } });
    sendErr(c, status, error, message, extra);
    return true;
  };

  if (!k) return fail(404, 'unknown_kind', '알 수 없는 종류입니다.');
  if (t.action === 'apply' && !USER_APPLY_KINDS.includes(t.kindKey) && c.auth.user.role !== 'admin') return fail(403, 'admin_only', '이 종류의 YAML 편집은 관리자만 할 수 있습니다.');
  if (t.action === 'apply' && t.kindKey === 'ns' && c.config.protectedNs.includes(t.name)) return fail(403, 'protected_namespace', PROTECTED_NS_MESSAGE);
  if (!ACTION_KINDS[t.action].includes(t.kindKey)) return fail(400, 'unsupported_kind', `${t.kindKey} 에는 ${t.action} 을(를) 쓸 수 없습니다.`);
  if (!(k.namespaced ? NAME_RE.test(t.ns) : t.ns === '-') || !NAME_RE.test(t.name)) return fail(400, 'invalid_name', '이름 형식이 올바르지 않습니다.');
  const rt = registry.runtime(t.cid);
  if (!rt) return fail(502, 'cluster_unavailable', '클러스터 연결 정보를 읽을 수 없습니다.');

  let body: Obj = {};
  if (method !== 'GET' && !(t.action === 'restart' || t.action === 'trigger' || t.action === 'decode')) {
    const b = await c.body();
    if (!b) return fail(400, 'bad_json', '요청 본문이 올바르지 않습니다.');
    body = b;
  }

  try {
    let out: ActionOut;
    switch (t.action) {
      case 'delete': out = await doDelete(rt.client, t.kindKey, t.ns, t.name, { cascade: body.cascade as boolean | undefined, force: body.force === true }); break;
      case 'scale': out = await doScale(rt.client, t.kindKey, t.ns, t.name, body.replicas); break;
      case 'restart': out = await doRestart(rt.client, t.kindKey, t.ns, t.name); break;
      case 'trigger': out = await doTrigger(rt.client, t.ns, t.name); break;
      case 'suspend': out = await doSuspend(rt.client, t.ns, t.name, body.suspend); break;
      case 'cordon': out = await doCordon(rt.client, t.name, body.unschedulable); break;
      case 'decode': out = await doDecode(rt.client, t.ns, t.name); break;
      case 'apply': {
        const chk = checkApply(t.kindKey, t.ns, t.name, body.yaml);
        if (!chk.ok) return fail(chk.status, chk.code ?? (chk.message === '대상 불일치' ? 'target_mismatch' : 'invalid_yaml'), chk.message, chk.paths ? { paths: chk.paths } : {});
        out = await doApply(rt.client, t.kindKey, t.ns, t.name, chk.obj);
        break;
      }
    }
    audit(c, { act: t.action, tgt, ns: clip(ns), cl, res: 'ok', msg: out.msg });
    send(c.res, 200, { ok: true, ...out.body });
  } catch (e) {
    if (e instanceof ActionError) return fail(e.status, 'invalid', e.message);
    if (e instanceof K8sError) {
      const s = e.status;
      return fail(s === 404 ? 404 : s === 403 ? 403 : s === 409 ? 409 : s === 422 ? 422 : 502, s === 404 ? 'not_found' : s === 403 ? 'k8s_forbidden' : s === 409 ? 'conflict' : s === 422 ? 'invalid' : 'k8s_error', e.message);
    }
    return fail(502, 'k8s_error', e instanceof Error ? e.message : String(e));
  }
  return true;
}
