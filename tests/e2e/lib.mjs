// Helm 설치본(Ingress 경유)을 대상으로 하는 E2E 공용 도우미: API 클라이언트, kubectl, 검사 기록, 시험 워크로드, 관리자 준비
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const ROOT = resolve(new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
export const BASE = (process.env.BASE || 'http://127.0.0.1:18480').replace(/\/$/, '');
export const CTX = process.env.K9SWEB_KUBE_CONTEXT ?? 'docker-desktop';
export const NS = process.env.E2E_NS ?? 'k9sweb-p9';           // Helm 릴리스(보호된) 네임스페이스
export const REL = process.env.E2E_REL ?? 'k9s';
export const WL_NS = process.env.E2E_WL_NS ?? 'k9sweb-p9-e2e';  // 시험 워크로드 네임스페이스 (보호되지 않음)
export const APP = `deploy/${REL}-k9s-web`;
export const KC_FILE = join(ROOT, '.data/e2e/kc.yaml');
export const MAILHOG = process.env.MAILHOG_API ?? 'http://127.0.0.1:8025';
export const ADMIN_PW = 'Adm1n-P9-Flow-77!';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const kubectl = (args, input) => execFileSync('kubectl', ['--context', CTX, ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
/** 실패해도 던지지 않고 { ok, out } 로 돌려준다 */
export function kubectlTry(args) {
  try { return { ok: true, out: kubectl(args) }; } catch (e) { return { ok: false, out: String(e.stderr || e.message) }; }
}
export const initialPw = () => Buffer.from(kubectl(['-n', NS, 'get', 'secret', `${REL}-k9s-web-initial-admin`, '-o', 'jsonpath={.data.password}']), 'base64').toString();
export const kubeconfig = () => readFileSync(KC_FILE, 'utf8');

/** 쿠키를 들고 API 를 부르는 클라이언트 (CSRF 헤더 포함). opts.csrf=false 로 헤더를 뺄 수 있다. */
export function client(origin = BASE) {
  const jar = {};
  const call = async (method, path, body, opts = {}) => {
    const headers = { 'content-type': 'application/json', ...(opts.csrf === false ? {} : { 'x-k9s-req': '1', origin }), ...(jar.c ? { cookie: jar.c } : {}), ...(opts.headers ?? {}) };
    const r = await fetch(origin + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const sc = r.headers.getSetCookie?.() ?? [];
    if (sc.length && !opts.noJar) jar.c = sc.map((x) => x.split(';')[0]).join('; ');
    const text = await r.text();
    let json = {}; try { json = text ? JSON.parse(text) : {}; } catch { json = { _text: text }; }
    return { status: r.status, json, headers: r.headers, setCookie: sc, text };
  };
  call.jar = jar;
  return call;
}

export function checker() {
  const results = [];
  const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); return !!ok; };
  const done = () => {
    const pass = results.filter((x) => x.ok).length;
    console.log(`\n${pass} of ${results.length} checks pass`);
    return results.every((x) => x.ok);
  };
  return { check, done, results };
}

/** 서버가 준비될 때까지 기다린다 (Ingress 경유) */
export async function waitReady(ms = 120000) {
  for (let t = 0; t < ms; t += 1000) { try { if ((await fetch(BASE + '/readyz')).ok) return; } catch { /* 연결 전 */ } await sleep(1000); }
  throw new Error(`${BASE}/readyz 가 열리지 않습니다. 먼저 source tests/support/env.sh && e2e_env_up 을 실행하세요.`);
}

/** 시험 워크로드 네임스페이스·디플로이먼트·sh 파드를 멱등으로 만든다. crashloop 파드는 따로 만든다(알림 시험). */
export function ensureWorkloads() {
  kubectl(['apply', '-f', '-'], JSON.stringify({ apiVersion: 'v1', kind: 'List', items: [
    { apiVersion: 'v1', kind: 'Namespace', metadata: { name: WL_NS } },
    { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'e2e-web', namespace: WL_NS }, spec: { replicas: 1, selector: { matchLabels: { a: 'e2e' } }, template: { metadata: { labels: { a: 'e2e' } }, spec: { containers: [{ name: 'c', image: 'registry.k8s.io/pause:3.10' }] } } } },
    { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'e2e-talk', namespace: WL_NS }, spec: { terminationGracePeriodSeconds: 1, containers: [{ name: 'main', image: 'k9s-web:dev', imagePullPolicy: 'IfNotPresent', command: ['sh', '-c', 'i=0; while true; do echo "tick $i"; i=$((i+1)); sleep 1; done'] }] } },
  ] }));
  kubectl(['-n', WL_NS, 'wait', '--for=condition=Ready', 'pod/e2e-talk', '--timeout=120s']);
}
export function createCrashloop() {
  kubectlTry(['-n', WL_NS, 'delete', 'pod', 'crashloop', '--ignore-not-found', '--wait=true']);
  kubectl(['apply', '-f', '-'], JSON.stringify({ apiVersion: 'v1', kind: 'Pod', metadata: { name: 'crashloop', namespace: WL_NS }, spec: { terminationGracePeriodSeconds: 1, containers: [{ name: 'main', image: 'k9s-web:dev', imagePullPolicy: 'IfNotPresent', command: ['sh', '-c', 'echo boom; exit 3'] }] } }));
}
/** 서버는 기동 뒤 60초 동안 새 조건을 조용히 기록만 한다. 앱 컨테이너가 뜬 지 65초가 지날 때까지 기다린다. */
export async function waitGrace(sec = 65) {
  const at = kubectl(['-n', NS, 'get', 'pod', '-l', `app.kubernetes.io/instance=${REL}`, '-o', 'jsonpath={.items[0].status.containerStatuses[0].state.running.startedAt}']);
  const wait = Date.parse(at) + sec * 1000 - Date.now();
  if (wait > 0) { console.log(`(서버 유예 시간 ${Math.ceil(wait / 1000)}초 대기)`); await sleep(wait); }
}
export const replicas = () => JSON.parse(kubectl(['-n', WL_NS, 'get', 'deploy', 'e2e-web', '-o', 'json'])).spec.replicas;

/** 관리자로 로그인된 클라이언트를 돌려준다. 초기 비밀번호면 ADMIN_PW 로 바꾼다. 클러스터가 없으면 등록한다. */
export async function adminClient({ register = true } = {}) {
  const api = client();
  let r = await api('POST', '/api/auth/login', { id: 'admin', pw: ADMIN_PW });
  if (r.status !== 200) {
    const pw0 = initialPw();
    r = await api('POST', '/api/auth/login', { id: 'admin', pw: pw0 });
    if (r.status !== 200) throw new Error(`admin 로그인 실패 ${r.status} ${JSON.stringify(r.json)}`);
    const c = await api('POST', '/api/me/password', { cur: pw0, next: ADMIN_PW });
    if (c.status !== 200) throw new Error('관리자 비밀번호를 바꾸지 못했습니다 ' + JSON.stringify(c.json));
    r = await api('POST', '/api/auth/login', { id: 'admin', pw: ADMIN_PW });
  }
  let cid = (await api('GET', '/api/clusters')).json.clusters?.[0]?.id;
  if (!cid && register) {
    const c = await api('POST', '/api/clusters', { name: 'p9-incluster', env: 'dev', desc: 'P9 E2E', kubeconfig: kubeconfig(), context: 'k9sweb-e2e', ro: false, def: true });
    if (c.status !== 201) throw new Error('클러스터 등록 실패 ' + JSON.stringify(c.json));
    cid = c.json.cluster.id;
  }
  return { api, cid };
}

const mails = async () => (await (await fetch(MAILHOG + '/api/v2/messages?limit=200')).json()).items ?? [];
export const mailSubjects = async () => (await mails()).map((m) => decodeSubj(m.Content?.Headers?.Subject?.[0] ?? ''));
/** RFC 2047 인코딩된 제목(B·Q)을 풀어 한 줄로 */
export const decodeSubj = (s) => s.replace(/\?=\s+=\?/g, '?==?').replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=/gi, (x, e, b) => (e.toUpperCase() === 'B' ? Buffer.from(b, 'base64').toString('utf8') : Buffer.from(b.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8')));
