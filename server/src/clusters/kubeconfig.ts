// kubeconfig 파싱·정화: inline 데이터만 허용하고 외부 명령·파일·프록시·impersonation 필드는 거부한다
import { parse } from 'yaml';

export class KubeconfigError extends Error {
  field: string;
  constructor(field: string, message: string) { super(message); this.field = field; }
}

/** 정화된 연결 정보. 이것만 암호화해 저장하고 K8sClient 에 넘긴다. */
export interface SanitizedKc {
  server: string;
  caData?: string;
  insecure: boolean;
  tlsServerName?: string;
  certData?: string;
  keyData?: string;
  token?: string;
  namespace: string;
  context: string;
}

export interface ContextInfo { name: string; cluster: string; user: string; server: string; namespace: string; ok: boolean; reason?: string }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

const MAX_BYTES = 256 * 1024;
const reject = (field: string): never => {
  throw new KubeconfigError(field, `이 kubeconfig 는 외부 명령·파일을 써서 등록할 수 없습니다 — ${field}`);
};

/** 사용자 항목에서 거부 필드를 찾는다 (값이 있으면 거부, 이름 기준). */
const USER_REJECT = ['exec', 'auth-provider', 'client-certificate', 'client-key', 'tokenFile', 'token-file', 'username', 'password', 'as', 'as-user-extra', 'as-groups', 'as-uid'] as const;
const CLUSTER_REJECT = ['certificate-authority', 'proxy-url'] as const;

function parseDoc(text: string): Obj {
  if (typeof text !== 'string' || !text.trim()) throw new KubeconfigError('kubeconfig', 'kubeconfig 내용이 비어 있습니다.');
  if (text.length > MAX_BYTES) throw new KubeconfigError('kubeconfig', 'kubeconfig 가 너무 큽니다.');
  let doc: unknown;
  try { doc = parse(text, { maxAliasCount: 20 }); } catch { throw new KubeconfigError('kubeconfig', 'kubeconfig 를 YAML 로 읽을 수 없습니다.'); }
  if (!isObj(doc) || !Array.isArray(doc.contexts)) throw new KubeconfigError('contexts', 'kubeconfig 에 contexts 가 없습니다.');
  return doc;
}

const named = (list: unknown, name: string, key: string): Obj | undefined => {
  if (!Array.isArray(list)) return undefined;
  const e = list.find((x) => isObj(x) && x.name === name);
  return isObj(e) && isObj(e[key]) ? (e[key] as Obj) : undefined;
};

/** 선택한 context 의 cluster·user 를 검사해 정화된 객체를 만든다. 거부 필드가 있으면 KubeconfigError. */
function sanitizeContext(doc: Obj, contextName: string): SanitizedKc {
  const ctxEntry = Array.isArray(doc.contexts) ? doc.contexts.find((c) => isObj(c) && c.name === contextName) : undefined;
  const ctx = isObj(ctxEntry) && isObj(ctxEntry.context) ? ctxEntry.context : undefined;
  if (!ctx) throw new KubeconfigError('contexts', `context '${contextName}' 를 찾을 수 없습니다.`);
  const clusterName = str(ctx.cluster) ?? '', userName = str(ctx.user) ?? '';
  const cluster = named(doc.clusters, clusterName, 'cluster');
  if (!cluster) throw new KubeconfigError(`clusters[${clusterName}]`, `cluster '${clusterName}' 를 찾을 수 없습니다.`);
  const user = named(doc.users, userName, 'user') ?? {};

  for (const k of CLUSTER_REJECT) if (k in cluster) reject(`clusters[${clusterName}].cluster.${k}`);
  for (const k of USER_REJECT) if (k in user) reject(`users[${userName}].user.${k}`);

  const server = str(cluster.server) ?? '';
  let url: URL;
  try { url = new URL(server); } catch { throw new KubeconfigError(`clusters[${clusterName}].cluster.server`, 'server 주소가 올바르지 않습니다.'); }
  if (url.protocol !== 'https:') throw new KubeconfigError(`clusters[${clusterName}].cluster.server`, 'server 는 https 주소여야 합니다.');

  const out: SanitizedKc = {
    server: url.origin + (url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '')),
    insecure: cluster['insecure-skip-tls-verify'] === true,
    namespace: str(ctx.namespace) ?? 'default',
    context: contextName,
  };
  const ca = str(cluster['certificate-authority-data']); if (ca) out.caData = ca;
  const sn = str(cluster['tls-server-name']); if (sn) out.tlsServerName = sn;
  const cert = str(user['client-certificate-data']), key = str(user['client-key-data']), token = str(user.token);
  if (cert) out.certData = cert;
  if (key) out.keyData = key;
  if (token) out.token = token;
  if (!!cert !== !!key) throw new KubeconfigError(`users[${userName}].user`, 'client-certificate-data 와 client-key-data 는 함께 있어야 합니다.');
  if (!token && !cert) throw new KubeconfigError(`users[${userName}].user`, '인증 정보(token 또는 client-certificate-data/client-key-data)가 없습니다.');
  return out;
}

/** context 목록을 거부 사유와 함께 돌려준다. 아무것도 저장하지 않는다. */
export function listContexts(text: string): { current: string; contexts: ContextInfo[] } {
  const doc = parseDoc(text);
  const contexts: ContextInfo[] = [];
  for (const c of doc.contexts as unknown[]) {
    if (!isObj(c) || !str(c.name)) continue;
    const name = c.name as string;
    const ctx = isObj(c.context) ? c.context : {};
    const clusterName = str(ctx.cluster) ?? '';
    const info: ContextInfo = {
      name, cluster: clusterName, user: str(ctx.user) ?? '', namespace: str(ctx.namespace) ?? 'default',
      server: str(named(doc.clusters, clusterName, 'cluster')?.server) ?? '', ok: true,
    };
    try { sanitizeContext(doc, name); } catch (e) {
      if (!(e instanceof KubeconfigError)) throw e;
      info.ok = false; info.reason = e.message;
    }
    contexts.push(info);
  }
  return { current: str(doc['current-context']) ?? '', contexts };
}

/** context 를 골라 정화한다. contextName 이 없으면 current-context. */
export function sanitizeKubeconfig(text: string, contextName?: string): SanitizedKc {
  const doc = parseDoc(text);
  const name = contextName || str(doc['current-context']);
  if (!name) throw new KubeconfigError('current-context', 'context 를 고르세요.');
  return sanitizeContext(doc, name);
}

/** 저장본(JSON)을 읽을 때에도 한 번 더 검사한다 (정화 규칙 3중 적용 중 "로드 전"). */
export function loadSanitized(json: string): SanitizedKc {
  const o: unknown = JSON.parse(json);
  if (!isObj(o) || typeof o.server !== 'string' || !o.server.startsWith('https://')) throw new KubeconfigError('server', '저장된 연결 정보가 올바르지 않습니다.');
  for (const k of [...USER_REJECT, ...CLUSTER_REJECT]) if (k in o) reject(k);
  return o as unknown as SanitizedKc;
}
