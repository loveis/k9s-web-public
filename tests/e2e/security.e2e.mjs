// 보안 E2E: Helm 설치본(Ingress 경유)에서 악성 kubeconfig 거부(RCE), 앱 Pod 의 SA 토큰 부재, view·tmp 사용자 우회, 보호된 네임스페이스, 응답 헤더, /metrics 비노출, npm audit 를 확인한다
// 사전: source tests/support/env.sh && e2e_env_up  (BASE=http://127.0.0.1:18480). flow.e2e.mjs 와 같은 설치본을 쓰며 순서는 상관없다.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { parse, stringify } from 'yaml';
import { launch } from './cdp.mjs';
import { ADMIN_PW, APP, BASE, NS, REL, ROOT, WL_NS, adminClient, checker, client, ensureWorkloads, kubeconfig, kubectl, kubectlTry, waitReady } from './lib.mjs';

const OUT = join(ROOT, '.data/e2e-shots/security');
const { check, done } = checker();
const PW = 'Sec-User-Pass-91!';

/** WS 업그레이드를 시도해 HTTP 상태를 돌려준다 (열리면 101 로 보고 바로 닫는다) */
const wsStatus = (path, cookie, origin = BASE) => new Promise((resolve) => {
  const sock = new WebSocket(BASE.replace(/^http/, 'ws') + path, { headers: { ...(cookie ? { cookie } : {}), origin } });
  const t = setTimeout(() => { sock.terminate(); resolve(-1); }, 15000);
  sock.on('open', () => { clearTimeout(t); sock.close(); resolve(101); });
  sock.on('unexpected-response', (_q, res) => { clearTimeout(t); resolve(res.statusCode); });
  sock.on('error', () => { /* unexpected-response 나 timeout 이 처리한다 */ });
});

let h;
try {
  await waitReady();
  ensureWorkloads();
  kubectlTry(['-n', WL_NS, 'create', 'secret', 'generic', 'e2e-secret', '--from-literal=k=v']);
  const { api, cid } = await adminClient();
  const appPod = kubectl(['-n', NS, 'get', 'pod', '-l', `app.kubernetes.io/instance=${REL}`, '-o', 'jsonpath={.items[0].metadata.name}']);
  const cookieOf = (c) => c.jar.c;

  /* 1. 악성 kubeconfig 등록 거부 (RCE·SSRF·파일 읽기) — 사전 대조: 정상 kubeconfig 는 이미 등록돼 있다 */
  const base = parse(kubeconfig());
  const variant = (mut) => { const d = structuredClone(base); mut(d, d.users[0].user, d.clusters[0].cluster); return stringify(d); };
  const cases = [
    ['exec 플러그인', (d, u) => { for (const k of Object.keys(u)) delete u[k]; u.exec = { apiVersion: 'client.authentication.k8s.io/v1beta1', command: 'sh', args: ['-c', 'touch /tmp/pwned'] }; }, 'exec'],
    ['auth-provider', (d, u) => { for (const k of Object.keys(u)) delete u[k]; u['auth-provider'] = { name: 'gcp', config: { 'cmd-path': 'sh', 'cmd-args': '-c touch /tmp/pwned' } }; }, 'auth-provider'],
    ['CA 파일 경로(/proc/self/environ)', (d, u, c) => { delete c['certificate-authority-data']; c['certificate-authority'] = '/proc/self/environ'; }, 'certificate-authority'],
    ['클라이언트 인증서·키 파일 경로', (d, u) => { for (const k of Object.keys(u)) delete u[k]; u['client-certificate'] = '/etc/passwd'; u['client-key'] = '/proc/self/environ'; }, 'client-certificate'],
    ['tokenFile', (d, u) => { for (const k of Object.keys(u)) delete u[k]; u.tokenFile = '/var/run/secrets/kubernetes.io/serviceaccount/token'; }, 'tokenFile'],
    ['proxy-url (SSRF)', (d, u, c) => { c['proxy-url'] = 'http://169.254.169.254/'; }, 'proxy-url'],
    ['impersonation', (d, u) => { u.as = 'system:admin'; }, 'as'],
    ['basic auth', (d, u) => { for (const k of Object.keys(u)) delete u[k]; u.username = 'admin'; u.password = 'x'; }, 'username'],
  ];
  const before = (await api('GET', '/api/clusters')).json.clusters.length;
  for (const [label, mut, field] of cases) {
    const r = await api('POST', '/api/clusters', { name: 'evil-' + field.replace(/\W/g, ''), env: 'dev', desc: 'p9 security', kubeconfig: variant(mut), context: 'k9sweb-e2e', ro: false, def: false });
    check(`악성 kubeconfig 거부: ${label}`, r.status === 400 && r.json.error === 'kubeconfig_rejected' && (r.json.message ?? '').includes(field), `${r.status} ${r.json.error} ${r.json.message ?? ''}`);
  }
  check('거부된 kubeconfig 는 하나도 저장되지 않았다', (await api('GET', '/api/clusters')).json.clusters.length === before);
  const aud = await api('GET', '/api/audit?limit=200');
  const fails = (aud.json.items ?? []).filter((x) => x.act === 'cluster-add' && x.res === 'fail');
  check('감사에 cluster-add res=fail 행이 거부 건수만큼 남았다', fails.length >= cases.length, `fail 행 ${fails.length}`);
  const ctl = kubectlTry(['-n', NS, 'exec', APP, '--', 'sh', '-c', 'touch /tmp/p9-control && test -f /tmp/p9-control && rm /tmp/p9-control && echo control-ok']);
  check('대조군: 앱 Pod 의 /tmp 는 쓸 수 있고 test -f 가 참을 돌려준다 (검사 방식이 유효함)', ctl.ok && ctl.out.includes('control-ok'), ctl.out.slice(0, 120));
  const pwned = kubectlTry(['-n', NS, 'exec', APP, '--', 'test', '-f', '/tmp/pwned']);
  check('/tmp/pwned 가 앱 Pod 에 없다 (악성 명령이 실행되지 않았다)', !pwned.ok);

  /* 2. 앱 Pod 에 SA 토큰 없음 */
  const sa = kubectlTry(['-n', NS, 'exec', APP, '--', 'ls', '/var/run/secrets/kubernetes.io/serviceaccount']);
  check('앱 Pod 에 /var/run/secrets/kubernetes.io/serviceaccount 가 없다', !sa.ok, sa.out.slice(0, 100));
  const podSpec = JSON.parse(kubectl(['-n', NS, 'get', 'pod', appPod, '-o', 'json'])).spec;
  check('Pod 스펙: automountServiceAccountToken=false, 투영 볼륨 없음, 루트 파일시스템 읽기 전용', podSpec.automountServiceAccountToken === false && !(podSpec.volumes ?? []).some((v) => v.projected || v.name?.startsWith('kube-api-access')) && podSpec.containers[0].securityContext.readOnlyRootFilesystem === true);

  /* 3. view 사용자 우회 시도 (REST + WS) */
  const mkUser = async (id, grants) => {
    await api('DELETE', `/api/users/${id}`);
    const c = await api('POST', '/api/users', { id, name: id, role: 'user', grants });
    if (c.status !== 201) throw new Error(`사용자 ${id} 생성 실패 ${c.status} ${JSON.stringify(c.json)}`);
    return c.json.tempPassword;
  };
  const tmpPw = await mkUser('sec.view', { [cid]: 'view' });
  const v = client();
  let r = await v('POST', '/api/auth/login', { id: 'sec.view', pw: tmpPw });
  check('view 사용자 첫 로그인은 임시 비밀번호(tmp) 상태', r.status === 200 && r.json.tmp === true);
  const tmpCookie = cookieOf(v);
  const tmpWs = await wsStatus('/ws', tmpCookie), tmpExec = await wsStatus(`/ws/exec?cid=${cid}&ns=${WL_NS}&pod=e2e-talk`, tmpCookie), tmpLogs = await wsStatus(`/ws/logs?cid=${cid}&ns=${WL_NS}&pod=e2e-talk`, tmpCookie);
  check('tmp 사용자는 /ws·/ws/exec·/ws/logs 모두 409 로 거절된다', tmpWs === 409 && tmpExec === 409 && tmpLogs === 409, `${tmpWs}/${tmpExec}/${tmpLogs}`);
  check('tmp 사용자의 일반 API(/api/clusters)도 409', (await v('GET', '/api/clusters')).status === 409);
  r = await v('POST', '/api/me/password', { cur: tmpPw, next: PW });
  check('비밀번호를 바꾸면 tmp 가 풀린다', r.status === 200);
  await v('POST', '/api/auth/login', { id: 'sec.view', pw: PW });
  const vc = cookieOf(v);
  const repl0 = kubectl(['-n', WL_NS, 'get', 'deploy', 'e2e-web', '-o', 'jsonpath={.spec.replicas}']);
  const R = `/api/c/${cid}/r`;
  const deny = async (name, method, path, body) => { const x = await v(method, path, body); check(`view 사용자 REST 거절: ${name}`, x.status === 403, `${x.status} ${x.json.error ?? ''}`); };
  await deny('Secret 값 보기(decode)', 'POST', `${R}/secrets/${WL_NS}/e2e-secret/decode`, {});
  await deny('포트포워드 명령(pf-command)', 'POST', `/api/c/${cid}/pf-command`, { kind: 'pods', ns: WL_NS, name: 'e2e-talk', local: 8080, remote: 80 });
  await deny('YAML 적용(apply)', 'PUT', `${R}/cm/${WL_NS}/p9-view-cm/yaml`, { yaml: `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: p9-view-cm\n  namespace: ${WL_NS}\ndata:\n  a: b\n` });
  await deny('스케일', 'POST', `${R}/deploy/${WL_NS}/e2e-web/scale`, { replicas: 5 });
  await deny('삭제', 'DELETE', `${R}/pods/${WL_NS}/e2e-talk`, {});
  const vws = await wsStatus(`/ws/exec?cid=${cid}&ns=${WL_NS}&pod=e2e-talk`, vc);
  check('view 사용자 WS 거절: /ws/exec 업그레이드 403', vws === 403, String(vws));
  check('대조군: view 사용자도 /ws 와 /ws/logs 는 열린다', (await wsStatus('/ws', vc)) === 101 && (await wsStatus(`/ws/logs?cid=${cid}&ns=${WL_NS}&pod=e2e-talk`, vc)) === 101);
  check('K8s 쪽은 그대로다 (replicas 불변, ConfigMap 없음, 파드 살아 있음)', kubectl(['-n', WL_NS, 'get', 'deploy', 'e2e-web', '-o', 'jsonpath={.spec.replicas}']) === repl0 && !kubectlTry(['-n', WL_NS, 'get', 'cm', 'p9-view-cm']).ok && kubectlTry(['-n', WL_NS, 'get', 'pod', 'e2e-talk']).ok);
  const aud2 = await api('GET', '/api/audit?u=sec.view&limit=100');
  const denies = (aud2.json.items ?? []).filter((x) => x.res === 'deny');
  check('감사에 view 사용자의 deny 행이 남았다 (decode·pf·apply·exec 등)', ['decode', 'port-forward', 'apply', 'exec'].every((a) => denies.some((x) => x.act === a)), JSON.stringify([...new Set(denies.map((x) => x.act))]));

  /* 4. 보호된 네임스페이스: 관리자(쓰기 SA)도 막힌다. 보호되지 않은 네임스페이스에서는 같은 작업이 된다 */
  const sys = kubectl(['-n', 'kube-system', 'get', 'pod', '-o', 'jsonpath={.items[0].metadata.name}']);
  const mk0 = kubectl(['-n', NS, 'get', 'secret', `${REL}-k9s-web-masterkey`, '-o', 'jsonpath={.metadata.uid}']);
  const appUid = kubectl(['-n', NS, 'get', 'pod', appPod, '-o', 'jsonpath={.metadata.uid}']);
  for (const [ns, pod, sec] of [[NS, appPod, `${REL}-k9s-web-masterkey`], ['kube-system', sys, 'coredns']]) {
    const p = async (name, method, path, body) => { const x = await api(method, path, body); check(`보호 ns(${ns}) 관리자 거절: ${name}`, x.status === 403 && x.json.error === 'protected_namespace' && !JSON.stringify(x.json).includes('master-key'), `${x.status} ${x.json.error ?? ''}`); };
    await p('Secret 값 보기(decode)', 'POST', `${R}/secrets/${ns}/${sec}/decode`, {});
    await p('파드 삭제', 'DELETE', `${R}/pods/${ns}/${pod}`, {});
    await p('Secret 삭제', 'DELETE', `${R}/secrets/${ns}/${sec}`, {});
    await p('YAML 적용(apply)', 'PUT', `${R}/cm/${ns}/p9-nope/yaml`, { yaml: `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: p9-nope\n  namespace: ${ns}\ndata:\n  a: b\n` });
    await p('포트포워드 명령', 'POST', `/api/c/${cid}/pf-command`, { kind: 'pods', ns, name: pod, local: 8080, remote: 8080 });
    const w = await wsStatus(`/ws/exec?cid=${cid}&ns=${ns}&pod=${pod}`, cookieOf(api));
    check(`보호 ns(${ns}) 관리자 거절: /ws/exec 업그레이드 403`, w === 403, String(w));
  }
  check('보호 ns 의 자원이 그대로다 (앱 파드 UID·마스터 키 Secret 유지, ConfigMap 안 생김)', kubectl(['-n', NS, 'get', 'pod', appPod, '-o', 'jsonpath={.metadata.uid}']) === appUid && kubectl(['-n', NS, 'get', 'secret', `${REL}-k9s-web-masterkey`, '-o', 'jsonpath={.metadata.uid}']) === mk0 && !kubectlTry(['-n', NS, 'get', 'cm', 'p9-nope']).ok);
  const hp = await api('PUT', `${R}/pods/${WL_NS}/p9-hostpath/yaml`, { yaml: `apiVersion: v1\nkind: Pod\nmetadata:\n  name: p9-hostpath\n  namespace: ${WL_NS}\nspec:\n  containers:\n  - name: c\n    image: registry.k8s.io/pause:3.10\n    volumeMounts:\n    - {name: h, mountPath: /host}\n  volumes:\n  - name: h\n    hostPath: {path: /}\n` });
  check('위험한 파드 스펙(hostPath)은 400 unsafe_pod_spec', hp.status === 400 && hp.json.error === 'unsafe_pod_spec' && !kubectlTry(['-n', WL_NS, 'get', 'pod', 'p9-hostpath']).ok, `${hp.status} ${hp.json.error}`);
  const okDecode = await api('POST', `${R}/secrets/${WL_NS}/e2e-secret/decode`, {});
  const okWs = await wsStatus(`/ws/exec?cid=${cid}&ns=${WL_NS}&pod=e2e-talk`, cookieOf(api));
  check('대조군: 보호되지 않은 ns 에서는 관리자가 decode·exec 가능하다', okDecode.status === 200 && okWs === 101, `${okDecode.status} ${okWs}`);
  const aud3 = await api('GET', '/api/audit?limit=200&bad=1');
  check('감사에 보호 ns deny 행이 남았다 (msg 보호된 네임스페이스)', (aud3.json.items ?? []).some((x) => x.res === 'deny' && (x.msg ?? '').includes('보호된 네임스페이스')), `${(aud3.json.items ?? []).length}건`);

  /* 5. 응답 헤더 (Ingress 경유) */
  const root = await fetch(BASE + '/');
  const csp = root.headers.get('content-security-policy') ?? '';
  const scriptSrc = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('script-src')) ?? '';
  check('CSP: default-src \'self\', script-src 에 unsafe-inline·unsafe-eval 없음', csp.includes("default-src 'self'") && !/unsafe-(inline|eval)/.test(scriptSrc), csp.slice(0, 200));
  check("CSP: frame-ancestors 'none', object-src 'none', base-uri 'none'", ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'"].every((d) => csp.includes(d)));
  check('Referrer-Policy: same-origin, X-Content-Type-Options: nosniff (페이지)', root.headers.get('referrer-policy') === 'same-origin' && root.headers.get('x-content-type-options') === 'nosniff');
  const me = await fetch(BASE + '/api/me');
  check('API 응답도 Referrer-Policy·nosniff·no-store 를 낸다', me.headers.get('referrer-policy') === 'same-origin' && me.headers.get('x-content-type-options') === 'nosniff' && me.headers.get('cache-control') === 'no-store', `${me.status}`);
  const lg = await client()('POST', '/api/auth/login', { id: 'sec.view', pw: PW });
  const sc = lg.setCookie[0] ?? '';
  const secure = BASE.startsWith('https://');
  check('세션 쿠키 플래그: HttpOnly; SameSite=Strict; Path=/' + (secure ? '; Secure; __Host-' : ' (이 설치는 http 라 Secure 없음)'), /HttpOnly/.test(sc) && /SameSite=Strict/.test(sc) && /Path=\//.test(sc) && (secure ? /Secure/.test(sc) && sc.startsWith('__Host-') : !/Secure/.test(sc)), sc.replace(/=[^;]+/, '=***'));
  const bad = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'sec.view', pw: PW }) });
  check('CSRF: X-K9s-Req·Origin 없는 POST 는 거절된다', bad.status === 403 || bad.status === 400, String(bad.status));
  const foreign = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-k9s-req': '1', origin: 'http://evil.example' }, body: JSON.stringify({ id: 'sec.view', pw: PW }) });
  check('CSRF: 다른 Origin 의 POST 는 거절된다', foreign.status === 403, String(foreign.status));
  check('WS: 다른 Origin 의 /ws 업그레이드는 403', (await wsStatus('/ws', vc, 'http://evil.example')) === 403);

  /* 6. /metrics 는 Ingress 로 열리지 않는다 */
  const m1 = await fetch(BASE + '/metrics'), m1t = await m1.text();
  const m2 = await fetch(BASE + '/metrics', { headers: { host: 'other.example' } }).catch(() => null);
  check('Ingress 경유 /metrics 는 404 이고 k9sweb_ 지표가 없다', m1.status === 404 && !m1t.includes('k9sweb_'), `${m1.status}`);
  void m2;

  /* 7. 브라우저: 관리자 화면에 악성 kubeconfig 를 붙여 넣으면 오류 문구가 보이고, 세션 쿠키는 JS 로 읽을 수 없다 */
  rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
  h = await launch({ url: BASE + '/', out: OUT, port: 9411, deterministic: false });
  const { ev, sleep, shot, clickSel, setv, pick } = h;
  const waitFor = async (expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (await ev(expr)) return true; await sleep(200); } return false; };
  await waitFor(`!!document.querySelector('#lgForm')`, 20000);
  // 앞에서 API 로그인을 여러 번 했으므로 IP 별 로그인 속도 제한에 걸리면 토큰이 찰 때까지 기다렸다 다시 시도한다
  let loggedIn = false;
  for (let i = 0; i < 5 && !loggedIn; i++) {
    await ev(`document.querySelector('#lgId').value='admin';document.querySelector('#lgPw').value=${JSON.stringify(ADMIN_PW)};document.querySelector('#lgForm').requestSubmit()`);
    loggedIn = await waitFor(`!document.querySelector('#login').firstChild&&!!document.querySelector('#rail [data-v]')`, 8000);
    if (!loggedIn) await sleep(13000);
  }
  check('관리자 로그인 (브라우저, Ingress 경유)', loggedIn);
  check('document.cookie 로 세션 쿠키가 보이지 않는다 (HttpOnly)', (await ev(`document.cookie`)) === '');
  await ev(`document.querySelector('#userBtn').click()`); await pick('클러스터 관리'); await sleep(300);
  await clickSel('[data-clx="add"]'); await sleep(200);
  await setv('#fName', 'evil-ui');
  await setv('[data-f="kc"]', variant(cases[0][1]));
  await ev(`document.querySelector('[data-f="kc"]').dispatchEvent(new Event('change',{bubbles:true}))`);
  await clickSel('[data-fx="save"]');
  check('화면에 거부 문구가 보인다 (외부 명령·파일을 써서 등록할 수 없습니다 — exec)', await waitFor(`document.body.textContent.includes('외부 명령·파일을 써서 등록할 수 없습니다')&&document.body.textContent.includes('exec')`, 10000));
  await shot('s01-rejected');
  check('거부 뒤에도 클러스터 목록은 그대로다 (evil-ui 없음)', !(await api('GET', '/api/clusters')).json.clusters.some((c) => c.name === 'evil-ui'));
  const pwned2 = kubectlTry(['-n', NS, 'exec', APP, '--', 'test', '-f', '/tmp/pwned']);
  check('UI 시도 뒤에도 /tmp/pwned 가 없다', !pwned2.ok);
  const net = h.errs.filter((e) => /Failed to load resource: the server responded with a status of 4\d\d/.test(e));
  const badErrs = h.errs.filter((e) => !net.includes(e));
  check('콘솔 오류 0건 (일부러 만든 4xx 네트워크 로그 제외)', badErrs.length === 0, badErrs.join(' | ').slice(0, 1500));
  console.log(`(거부 시나리오의 4xx 네트워크 로그 ${net.length}건 제외)`);

  /* 8. 의존성 감사 */
  const au = spawnSync('npm audit --omit=dev --json', { cwd: ROOT, encoding: 'utf8', shell: true });
  let meta; try { meta = JSON.parse(au.stdout).metadata?.vulnerabilities; } catch { /* 네트워크 오류 등 */ }
  if (!meta) console.log(`SKIP npm audit --omit=dev (결과를 읽지 못했습니다: ${(au.stderr || au.stdout).slice(0, 200)})`);
  else check(`npm audit --omit=dev: 취약점 ${meta.total}건 (critical ${meta.critical}, high ${meta.high}, moderate ${meta.moderate}, low ${meta.low})`, meta.critical === 0 && meta.high === 0, JSON.stringify(meta));
} catch (e) {
  check('예외 없이 끝까지 실행', false, e?.stack ?? String(e));
} finally { h?.close(); }
// 시험이 만든 사용자는 지운다 (재실행 가능)
try { const { api } = await adminClient({ register: false }); await api('DELETE', '/api/users/sec.view'); } catch { /* 정리 실패는 무시 */ }
process.exit(done() ? 0 : 1);
