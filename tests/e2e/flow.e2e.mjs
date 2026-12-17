// 흐름 E2E: Helm 설치본을 Ingress 로 접속해 임시 비밀번호 변경 → 클러스터 등록 → 파드·YAML → 스케일·감사 → 로그 → 셸 → crashloop 알림(벨·알림함·메일·브라우저 알림)을 브라우저로 걷는다
// 사전: source tests/support/env.sh && e2e_env_up  (BASE=http://127.0.0.1:18480). 새로 설치한 직후(초기 비밀번호 상태)에 돌려야 한다.
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './cdp.mjs';
import { ADMIN_PW, BASE, MAILHOG, ROOT, WL_NS, adminClient, checker, createCrashloop, ensureWorkloads, initialPw, kubeconfig, kubectlTry, mailSubjects, replicas, sleep, waitGrace, waitReady } from './lib.mjs';

const OUT = join(ROOT, '.data/e2e-shots/flow');
const { check, done } = checker();
/** AC-F2 허용 목록: 이 앱이 localStorage 에 둘 수 있는 키 (web/js/data/prefs.js 의 PREF_KEYS 와 같다) */
const LS_ALLOWED = ['k9sweb.theme', 'k9sweb.cur'];
/** Notification 을 가로채 만들어진 알림을 기록하고, 탭이 가려진 것처럼 보이게 한다 (onInboxPush 는 가려진 탭에서만 브라우저 알림을 띄운다) */
const SPY = `(()=>{window.__notifs=[];const N=window.Notification;
  window.Notification=class{constructor(t,o){window.__notifs.push({title:t,body:o&&o.body})}static get permission(){return N.permission}static requestPermission(){return N.requestPermission()}};
  Object.defineProperty(document,'hidden',{get:()=>true,configurable:true})})()`;

let h;
try {
  await waitReady();
  try { await fetch(MAILHOG + '/api/v2/messages'); } catch { console.log('MailHog 가 떠 있지 않습니다. e2e_env_up 이 sinks 를 띄웁니다.'); process.exit(2); }
  ensureWorkloads();
  kubectlTry(['-n', WL_NS, 'delete', 'pod', 'crashloop', '--ignore-not-found', '--wait=true']); // 이전 실행의 잔여물
  const pw0 = initialPw();
  rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
  h = await launch({ url: BASE + '/', out: OUT, port: 9410, deterministic: false });
  const { ev, key, sleep: zz, shot, clickSel, setv, txt, pick } = h;
  const waitFor = async (expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (await ev(expr)) return true; await zz(200); } return false; };
  const toast = (s) => waitFor(`document.querySelector('#toast')?.textContent.includes(${JSON.stringify(s)})`, 10000);
  const rows = (name) => `[...document.querySelectorAll('table.rt tbody tr')].find(t=>t.textContent.includes(${JSON.stringify(name)}))`;

  /* 1. 첫 로그인(임시 비밀번호) → 비밀번호 변경 */
  check('Ingress 경유로 로그인 화면이 뜬다', await waitFor(`!!document.querySelector('#lgForm')`, 20000), BASE);
  await ev(`document.querySelector('#lgId').value='admin';document.querySelector('#lgPw').value=${JSON.stringify(pw0)};document.querySelector('#lgForm').requestSubmit()`);
  check('임시 비밀번호로 들어가면 비밀번호 변경 화면만 보인다', await waitFor(`!!document.querySelector('#pwForm')`));
  await shot('f01-forced-pw');
  await setv('#pw0', pw0); await setv('#pw1', ADMIN_PW); await setv('#pw2', ADMIN_PW);
  await ev(`document.querySelector('#pwForm').requestSubmit()`);
  check('비밀번호를 바꾸면 앱 화면으로 들어간다', await waitFor(`!document.querySelector('#pwForm')&&!!document.querySelector('#rail [data-v]')`));
  const pwOld = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-k9s-req': '1', origin: BASE }, body: JSON.stringify({ id: 'admin', pw: pw0 }) });
  check('이전 임시 비밀번호는 더 이상 통하지 않는다', pwOld.status === 401, String(pwOld.status));

  /* 2. 클러스터 등록 (관리자 화면에 붙여 넣기 → context → 연결 테스트 → 저장) */
  await ev(`document.querySelector('#userBtn').click()`); await pick('클러스터 관리'); await zz(300);
  check('클러스터가 없어도 관리자는 들어와 클러스터 관리 화면을 본다 (D6)', await ev(`document.querySelectorAll('.clr').length===0`));
  await clickSel('[data-clx="add"]'); await zz(200);
  await setv('#fName', 'p9-incluster'); await setv('[data-f="kc"]', kubeconfig());
  await ev(`document.querySelector('[data-f="kc"]').dispatchEvent(new Event('change',{bubbles:true}))`); await zz(200);
  check('붙여 넣은 kubeconfig 에서 context 를 읽는다', await ev(`document.querySelectorAll('#fCtx option').length>=1&&!!document.querySelector('#fCtx').value`));
  await clickSel('[data-fx="test"]');
  check('연결 테스트 성공 (클러스터 내부 주소 kubernetes.default.svc + SA 토큰)', await waitFor(`!!document.querySelector('#ftest .note.ok')`, 25000), await txt('#ftest'));
  await shot('f02-cluster-form');
  await clickSel('[data-fx="save"]');
  check('저장하면 클러스터 목록에 나온다', await waitFor(`document.querySelectorAll('.clr').length===1&&document.querySelector('.clr').textContent.includes('p9-incluster')`, 20000));

  /* 알림 사전 설정(관리자 API): 이메일 채널 → MailHog, 브라우저 채널 켬, crash 규칙에 이메일·브라우저. 이후 crashloop 파드를 만든다 */
  const { api, cid } = await adminClient();
  let r = await api('PUT', '/api/notify/channels/email', { on: true, smtp: 'host.docker.internal:1025', sec: 'none', auth: false, from: 'k9s-alerts@k9s.test', fromName: 'k9s web 알림', to: 'oncall@k9s.test', user: false, digest: false, digestHour: 9 });
  check('이메일 채널 저장 (Pod → 호스트 MailHog)', r.status === 200, JSON.stringify(r.json).slice(0, 200));
  r = await api('PUT', '/api/notify/channels/browser', { on: true, high: true });
  check('브라우저 알림 채널 켬', r.status === 200);
  r = await api('PUT', '/api/notify/rules/crash', { on: true, ch: { email: true, browser: true } });
  check('crash 규칙에 이메일·브라우저 채널', r.status === 200 && r.json.rule.ch.email === true && r.json.rule.ch.browser === true, JSON.stringify(r.json).slice(0, 200));
  await h.cmd('Browser.grantPermissions', { origin: BASE, permissions: ['notifications'] });
  await ev(`document.querySelector('#rail [data-admback]')?.click()`); await zz(300);
  await ev(SPY);
  check('Notification.permission 이 granted (CDP Browser.grantPermissions)', (await ev(`Notification.permission`)) === 'granted', String(await ev(`Notification.permission`)));
  const mailsBefore = (await mailSubjects()).filter((s) => s.includes('파드 재시작 반복')).length;

  /* 3. 파드 목록과 YAML */
  await clickSel('#rail [data-v="pods"]');
  check('파드 목록에 e2e-talk 이 Running 으로 보인다 (WS)', await waitFor(`${rows('e2e-talk')}&&${rows('e2e-talk')}.textContent.includes('Running')`, 40000));
  await ev(`${rows('e2e-talk')}.click()`); await zz(300);
  await key('y');
  check('YAML 탭이 서버 상세를 보여 준다', await waitFor(`(document.querySelector('pre.yaml')?.textContent||'').includes('kind: Pod')&&document.querySelector('pre.yaml').textContent.includes('e2e-talk')`, 10000));
  check('YAML 에 managedFields 가 없다', await ev(`!document.querySelector('pre.yaml').textContent.includes('managedFields')`));
  await shot('f03-pod-yaml');

  /* 4. 스케일 → kubectl 확인 → 감사 행 */
  await clickSel('#rail [data-v="deploy"]');
  check('디플로이먼트 목록에 e2e-web', await waitFor(`!!${rows('e2e-web')}`, 20000));
  await ev(`${rows('e2e-web')}.click()`); await zz(300);
  await key('s'); await zz(200); // 하단 단축키 줄의 "s Scale"
  check('스케일 모달이 뜬다', await waitFor(`!!document.querySelector('#scv')`, 5000));
  await setv('#scv', '2'); await clickSel('[data-m="doScale"]');
  check('토스트: 레플리카 1 → 2', await toast('레플리카 1 → 2'));
  check('kubectl 로 확인하면 replicas=2', replicas() === 2);
  await ev(`document.querySelector('#userBtn').click()`); await pick('감사 로그'); await zz(300);
  check('감사 화면에 스케일 행 (deployment/e2e-web · 1 → 2)', await waitFor(`[...document.querySelectorAll('#audT tr.ar')].some(t=>t.textContent.includes('스케일')&&t.textContent.includes('deployment/e2e-web')&&t.textContent.includes('1 → 2'))`, 10000));
  const aud = await api('GET', '/api/audit?cat=res&q=e2e-web');
  const scaleRow = (aud.json.items || []).find((x) => x.act === 'scale' && x.tgt === 'deployment/e2e-web');
  check('서버 감사 API 에도 admin 의 scale ok 행이 있다', scaleRow && scaleRow.u === 'admin' && scaleRow.res === 'ok' && scaleRow.ns === WL_NS, JSON.stringify(scaleRow));
  await shot('f04-audit');
  await ev(`document.querySelector('#rail [data-admback]')?.click()`); await zz(300);

  /* 5. 로그 */
  await clickSel('#rail [data-v="pods"]');
  check('파드 목록이 다시 보인다', await waitFor(`!!${rows('e2e-talk')}`, 15000));
  await ev(`${rows('e2e-talk')}.click()`); await zz(300);
  await key('l');
  check('로그: 서버 스트림이 줄을 채운다', await waitFor(`document.querySelectorAll('#logv div').length>=2&&document.querySelector('#logv').textContent.includes('tick')`, 20000));
  const lastTick = () => ev(`(()=>{const d=[...document.querySelectorAll('#logv div')].reverse().map(x=>/tick (\\d+)/.exec(x.textContent)).find(Boolean);return d?+d[1]:-1})()`);
  const t0 = await lastTick();
  check('로그: 새 줄이 계속 도착한다 (마지막 tick 번호가 늘어난다)', t0 >= 0 && await waitFor(`(()=>{const d=[...document.querySelectorAll('#logv div')].reverse().map(x=>/tick (\\d+)/.exec(x.textContent)).find(Boolean);return d&&+d[1]>${t0}})()`, 12000), String(t0));
  await shot('f05-logs');

  /* 6. 셸 echo (Ingress 경유 WS) */
  await clickSel('[data-tab="shell"]');
  check('셸: 연결되어 입력칸이 켜진다', await waitFor(`document.querySelector('#shin')&&!document.querySelector('#shin').disabled`, 20000));
  await ev(`(()=>{const i=document.querySelector('#shin');i.value='echo p9-$((6*7))';i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()`);
  check('셸: echo 결과 p9-42 가 터미널에 나온다', await waitFor(`/^(\\$ )?p9-42$/m.test([...document.querySelectorAll('#term > div')].map(d=>d.textContent).join('\\n'))`, 15000));
  await shot('f06-shell');
  await ev(`(()=>{const i=document.querySelector('#shin');i.value='exit';i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()`);
  await waitFor(`!document.querySelector('#shin')`, 15000);

  /* 7. crashloop 알림: 벨 → 알림함 → MailHog → 브라우저 알림(AC-N6). 서버 유예(60초)가 끝난 뒤에 crashloop 파드를 만든다 */
  await waitGrace();
  createCrashloop();
  check('crashloop 알림이 벨 배지를 만든다 (WS 푸시)', await waitFor(`!!document.querySelector('#bellBtn .nbd')`, 240000));
  await shot('f07-badge');
  await clickSel('#bellBtn'); await zz(300);
  check('드롭다운에 알림 목록 (클러스터 이름 포함)', await ev(`document.querySelectorAll('#npop .ni').length>=1&&document.querySelector('#npop').textContent.includes('p9-incluster')`));
  await clickSel('[data-npx=inbox]'); await zz(500);
  check('알림함에 「파드 재시작 반복」 항목', await waitFor(`[...document.querySelectorAll('#nbl [data-nid]')].some(e=>e.textContent.includes('파드 재시작 반복'))`, 30000));
  let crashId;
  for (let i = 0; i < 300 && !crashId; i++) { crashId = (await api('GET', '/api/inbox')).json.items.find((n) => n.rule === 'crash' && n.tgt === 'pod/crashloop' && n.ns === WL_NS)?.id; if (!crashId) await sleep(500); }
  await ev(`document.querySelector('#nbl [data-nid="${crashId}"]')?.click()`); await zz(400);
  check('상세에 클러스터와 「이메일」 발송처가 보인다', await waitFor(`(document.querySelector('#nbd')?.textContent||'').includes('p9-incluster')&&document.querySelector('#nbd').textContent.includes('이메일')`, 8000), await txt('#nbd'));
  await shot('f08-inbox');
  const inbox = await api('GET', '/api/inbox');
  const crash = inbox.json.items.find((n) => n.rule === 'crash' && n.tgt === 'pod/crashloop');
  check('서버 알림함에도 crash 알림 (높음·발생 중, 클러스터 id)', crash && crash.sev === 'high' && crash.cl === cid, JSON.stringify(crash)?.slice(0, 200));
  let sent = false;
  for (let i = 0; i < 40 && !sent; i++) { sent = (await mailSubjects()).filter((s) => s.includes('파드 재시작 반복')).length > mailsBefore; if (!sent) await sleep(500); }
  check('MailHog 에 crash 알림 메일이 도착한다', sent);
  const notifs = JSON.parse(await ev(`JSON.stringify(window.__notifs)`));
  check('AC-N6: 새 높음 알림이 브라우저 Notification 을 띄운다 (제목 [높음] 파드 재시작 반복)', Array.isArray(notifs) && notifs.some((n) => n.title.startsWith('[높음] 파드 재시작 반복') && /^pod\/crashloop\s/.test(n.body)), JSON.stringify(notifs));
  check('AC-N6: 같은 알림으로 브라우저 알림이 중복되지 않는다 (이 파드 = 1건, 픽스처 네임스페이스의 다른 crashloop 파드는 따로 센다)', Array.isArray(notifs) && notifs.filter((n) => /^pod\/crashloop\s/.test(n.body)).length === 1, JSON.stringify(notifs?.map((n) => n.body)));

  /* AC-F2: 전체 흐름 뒤 localStorage 에는 허용 목록의 k9sweb.* 키만 있다 */
  const keys = JSON.parse(await ev(`JSON.stringify(Object.keys(localStorage))`));
  check('AC-F2: localStorage 키가 허용 목록(k9sweb.theme·k9sweb.cur)만이다', keys.length > 0 && keys.every((k) => LS_ALLOWED.includes(k)), JSON.stringify(keys));
  const cur = await ev(`localStorage.getItem('k9sweb.cur')`);
  check('AC-F2: 저장된 값은 클러스터 id 뿐이다 (비밀·토큰 없음)', cur === JSON.stringify(cid) && !(await ev(`JSON.stringify(Object.entries(localStorage))`)).includes(ADMIN_PW), String(cur));
  check('AC-F2: sessionStorage 는 비어 있다', (await ev(`sessionStorage.length`)) === 0);

  // 로그인 전 첫 방문의 /api/me 401 은 앱이 세션 유무를 알아보는 정상 호출이라 브라우저가 콘솔에 남긴다 (그 외에는 하나도 없어야 한다)
  const probe401 = h.errs.filter((e) => /status of 401.*\/api\/me$/.test(e));
  const other = h.errs.filter((e) => !probe401.includes(e));
  check('콘솔 오류 0건 (로그인 전 /api/me 401 프로브 1건 제외, 예외·console.error·CSP·네트워크 전부)', other.length === 0 && probe401.length <= 1, `프로브 ${probe401.length}건; ` + other.join(' | ').slice(0, 2000));
} catch (e) {
  console.error('FAIL (예외)', e);
  check("예외 없이 끝까지 실행", false, String(e?.message ?? e)); process.exitCode = 1;
} finally { h?.close(); }
const ok = done();
process.exit(ok && !process.exitCode ? 0 : 1);
