// 실제 서버 모드 E2E: 임시 서버 + docker-desktop(k9sweb-fx 픽스처)에 붙여 로그인·리소스 목록·클러스터 관리·사용자 관리를 브라우저로 확인한다
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from '../cdp.mjs';
import { startServer } from '../server.mjs';

const ADMIN_PW = 'Adm1n-Real-Pw-77!', OPS_PW = 'Ops-Real-Pw-8842!';
const P3_NS = 'k9sweb-p3-e2e'; // 변경 작업 시험 전용 네임스페이스 (공유 픽스처 k9sweb-fx 는 건드리지 않는다)
const kubectl = (args, input) => execFileSync('kubectl', ['--context', process.env.K9SWEB_KUBE_CONTEXT ?? 'docker-desktop', ...args], { input, encoding: 'utf8' });

/** Node 쪽에서 쿠키를 들고 API 를 부르는 도우미 (브라우저 시나리오의 사전 준비용) */
function client(origin) {
  const jar = {};
  return async (method, path, body) => {
    const r = await fetch(origin + path, { method, headers: { 'content-type': 'application/json', 'x-k9s-req': '1', origin, ...(jar.c ? { cookie: jar.c } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.getSetCookie?.() ?? [];
    if (sc.length) jar.c = sc.map((x) => x.split(';')[0]).join('; ');
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
}

export async function realMode({ root, out }) {
  const srv = await startServer({ fixture: false });
  const dir = join(out, 'real'); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const results = [];
  const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
  let h, cur = srv;
  try {
    /* 사전 준비: 초기 관리자 비밀번호 교체 → 클러스터 등록 → 사용자 2명 */
    const api = client(srv.origin);
    let r = await api('POST', '/api/auth/login', { id: 'admin', pw: srv.initialPw });
    check('초기 관리자는 임시 비밀번호(tmp) 상태', r.status === 200 && r.json.tmp === true);
    r = await api('POST', '/api/me/password', { cur: srv.initialPw, next: ADMIN_PW });
    if (r.status !== 200) throw new Error('관리자 비밀번호를 바꾸지 못했습니다 ' + JSON.stringify(r.json));
    const kc = execFileSync(process.execPath, [join(root, 'tests/support/mk-kubeconfig.mjs')], { encoding: 'utf8', cwd: root, env: { ...process.env, K9SWEB_E2E_WRITE: '1' } }); // 변경 작업 시험용 쓰기 SA
    try { kubectl(['delete', 'ns', P3_NS, '--ignore-not-found=true', '--wait=true', '--timeout=90s']); } catch { /* 없으면 통과 */ }
    kubectl(['apply', '-f', '-'], JSON.stringify({ apiVersion: 'v1', kind: 'List', items: [
      { apiVersion: 'v1', kind: 'Namespace', metadata: { name: P3_NS } },
      { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'e2e-web', namespace: P3_NS }, spec: { replicas: 1, selector: { matchLabels: { a: 'e2e' } }, template: { metadata: { labels: { a: 'e2e' } }, spec: { containers: [{ name: 'c', image: 'registry.k8s.io/pause:3.10' }] } } } },
      // 로그·셸·포트포워드(P4) 시험용: 1초마다 한 줄을 쓰고 sh 가 있는 파드
      { apiVersion: 'v1', kind: 'Pod', metadata: { name: 'e2e-talk', namespace: P3_NS }, spec: { terminationGracePeriodSeconds: 1, containers: [{ name: 'main', image: 'k9s-web:dev', imagePullPolicy: 'Never', command: ['sh', '-c', 'i=0; while true; do echo "tick $i"; i=$((i+1)); sleep 1; done'] }] } },
    ] }));
    kubectl(['-n', P3_NS, 'wait', '--for=condition=Ready', 'pod/e2e-talk', '--timeout=120s']);
    const replicas = () => JSON.parse(kubectl(['-n', P3_NS, 'get', 'deploy', 'e2e-web', '-o', 'json'])).spec.replicas;
    r = await api('POST', '/api/clusters', { name: 'docker-desktop', env: 'dev', desc: 'E2E', kubeconfig: kc, ro: false, def: true });
    if (r.status !== 201) throw new Error('클러스터를 등록하지 못했습니다 ' + JSON.stringify(r.json));
    const cid = r.json.cluster.id;
    const ops = await api('POST', '/api/users', { id: 'ops.view', name: '운영자', role: 'user', grants: { [cid]: 'view' } });
    const ng = await api('POST', '/api/users', { id: 'nogrant', name: '권한없음', role: 'user' });
    if (ops.status !== 201 || ng.status !== 201) throw new Error('사용자를 만들지 못했습니다');

    const adm2 = await api('POST', '/api/users', { id: 'admin2', name: '관리자2', role: 'admin' });
    if (adm2.status !== 201) throw new Error('admin2 를 만들지 못했습니다');
    h = await launch({ url: srv.origin + '/', out: dir, port: Number(process.env.K9S_CDP_PORT ?? 9400) + 2, deterministic: false });
    const { ev, key, sleep, shot, clickSel, setv, txt, pick } = h;
    const waitFor = async (expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (await ev(expr)) return true; await sleep(200); } return false; };
    const submit = (id, pw) => ev(`document.querySelector('#lgId').value=${JSON.stringify(id)};document.querySelector('#lgPw').value=${JSON.stringify(pw)};document.querySelector('#lgForm').requestSubmit()`);

    /* 1. 로그인 */
    check('로그인 화면이 뜬다', await waitFor(`!!document.querySelector('#lgForm')`));
    check('프로토타입 데모 계정·문구가 없다', await ev(`!document.querySelector('.lgh')&&!document.body.textContent.includes('프로토타입')`));
    await shot('r01-login');
    await submit('admin', ''); await sleep(200);
    check('빈 입력 안내', (await txt('.lgerr')) === '아이디와 비밀번호를 모두 입력하세요.');
    await submit('admin', 'wrong'); await waitFor(`!!document.querySelector('.lgerr')`); await sleep(200);
    check('틀린 비밀번호 문구(남은 시도 4번)', (await txt('.lgerr')) === '아이디 또는 비밀번호가 맞지 않습니다. (남은 시도 4번)', await txt('.lgerr'));
    await submit('nogrant', ng.json.tempPassword); await sleep(500);
    check('할당된 클러스터 없음 문구', (await txt('.lgerr')) === '이 계정에 할당된 클러스터가 없습니다. 관리자에게 요청하세요.', await txt('.lgerr'));
    await shot('r02-no-cluster');

    /* 2. 임시 비밀번호 사용자: 비밀번호를 바꾸기 전에는 다른 화면을 쓸 수 없다 */
    await submit('ops.view', ops.json.tempPassword);
    check('임시 비밀번호로 들어가면 비밀번호 변경 화면만 보인다', await waitFor(`!!document.querySelector('#pwForm')`));
    check('레일에 비밀번호 변경 하나뿐', await ev(`document.querySelectorAll('#rail [data-adm]').length===1`));
    await ev(`document.querySelector('#rail [data-admback]')?.click()`); await sleep(200);
    check('클러스터 화면으로 나갈 수 없다', await ev(`!!document.querySelector('#pwForm')`));
    await shot('r03-forced-pw');
    await setv('#pw0', ops.json.tempPassword); await setv('#pw1', OPS_PW); await setv('#pw2', OPS_PW);
    await ev(`document.querySelector('#pwForm').requestSubmit()`);
    check('비밀번호를 바꾸면 앱 화면으로 들어간다', await waitFor(`!document.querySelector('#pwForm')&&!!document.querySelector('#rail [data-v]')`));
    check('보기 권한 사용자는 클러스터 관리 메뉴가 없다', await ev(`(document.querySelector('#userBtn').click(),![...document.querySelectorAll('#cmenu .ci')].some(c=>c.textContent.includes('클러스터 관리')))`));
    await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
    /* 2-1. 보기 권한 사용자(P4): 로그는 볼 수 있고, 셸·포트포워드는 읽기 전용 안내를 본다 */
    await clickSel('#rail [data-v="pods"]');
    check('보기 사용자: e2e-talk 파드가 목록에 있다', await waitFor(`[...document.querySelectorAll('table.rt tbody tr')].some(t=>t.textContent.includes('e2e-talk'))`, 30000));
    await ev(`[...document.querySelectorAll('table.rt tbody tr')].find(t=>t.textContent.includes('e2e-talk')).click()`); await sleep(200);
    await key('l');
    check('보기 사용자도 로그 스트림을 본다', await waitFor(`document.querySelectorAll('#logv div').length>=2&&document.querySelector('#logv').textContent.includes('tick')`, 15000));
    await clickSel('[data-tab="shell"]'); await sleep(200);
    check('보기 사용자는 셸 탭에서 읽기 전용 안내를 본다', await ev(`document.querySelector('#dbody').textContent.includes('보기 권한만 있습니다')&&!document.querySelector('#shin')`));
    await clickSel('[data-act="pf"]'); await sleep(200);
    check('보기 사용자는 포트포워드 모달 대신 안내 토스트를 본다', await ev(`!document.querySelector('#pfl')&&document.querySelector('#toast').textContent.includes('보기 권한만')`));
    await key('Escape');
    await h.logout_();

    /* 3. 관리자 로그인과 리소스 목록 (IP 별 로그인 속도 제한에 걸리면 토큰이 찰 때까지 기다렸다 다시 시도한다) */
    for (let i = 0; i < 4; i++) {
      if (!(await ev(`!!document.querySelector('#lgForm')`))) break;
      await submit('admin', ADMIN_PW);
      if (await waitFor(`!document.querySelector('#login').firstChild`, 6000)) break;
      await sleep(13000);
    }
    check('관리자 로그인 후 앱이 뜬다', await waitFor(`!document.querySelector('#login').firstChild&&!!document.querySelector('#rail [data-v]')`));
    await clickSel('#rail [data-v="pods"]');
    check('파드 목록이 WS 로 채워진다 (k9sweb-fx)', await waitFor(`document.querySelectorAll('table.rt tbody tr').length>0&&document.body.textContent.includes('crashloop')`, 30000));
    check('상태 열에 CrashLoopBackOff·ImagePullBackOff', await ev(`document.body.textContent.includes('CrashLoopBackOff')&&document.body.textContent.includes('ImagePullBackOff')`));
    await shot('r04-pods');
    await clickSel('#rail [data-v="deploy"]');
    check('디플로이먼트 목록에 scalable', await waitFor(`document.body.textContent.includes('scalable')`, 10000));
    await ev(`document.querySelector('table.rt tbody tr')?.click()`);
    await shot('r05-deploy');

    /* 3-1. 변경 작업(P3): 스케일 → 서버 감사 → 감사 화면(필터·상세) */
    check('e2e-web 디플로이먼트가 목록에 있다', await waitFor(`[...document.querySelectorAll('table.rt tbody tr')].some(t=>t.textContent.includes('e2e-web'))`, 20000));
    await ev(`[...document.querySelectorAll('table.rt tbody tr')].find(t=>t.textContent.includes('e2e-web')).click()`); await sleep(300);
    await key('y');
    check('YAML 탭은 서버 상세(가려진 YAML)를 보여 준다', await waitFor(`(document.querySelector('pre.yaml')?.textContent||'').includes('kind: Deployment')`, 10000));
    check('YAML 에 managedFields 가 없다', await ev(`!document.querySelector('pre.yaml').textContent.includes('managedFields')`));
    await clickSel('[data-tab="events"]'); await sleep(500);
    check('이벤트 탭은 서버 응답으로 그려진다', await ev(`!!document.querySelector('#dbody .tb2')||!!document.querySelector('#dbody .none')`));
    await clickSel('[data-act="scale"]'); await sleep(200);
    check('스케일 모달이 뜬다', await ev(`!!document.querySelector('#scv')`));
    await setv('#scv', '2'); await clickSel('[data-m="doScale"]');
    check('토스트: 레플리카 1 → 2', await waitFor(`document.querySelector('#toast').textContent.includes('레플리카 1 → 2')`, 10000));
    check('kubectl 로 확인하면 replicas=2', replicas() === 2);
    await shot('r05b-scaled');
    await ev(`document.querySelector('#userBtn').click()`); await pick('감사 로그'); await sleep(300);
    check('감사 화면에 스케일 행이 서버에서 온다', await waitFor(`[...document.querySelectorAll('#audT tr.ar')].some(t=>t.textContent.includes('스케일')&&t.textContent.includes('deployment/e2e-web')&&t.textContent.includes('1 → 2'))`, 10000));
    check('KPI 에 리소스 변경 1건 이상', await ev(`+document.querySelector('.kpi.run b').textContent>=1`));
    await ev(`[...document.querySelectorAll('#audT tr.ar')].find(t=>t.textContent.includes('스케일')).click()`);
    check('행을 열면 서버 상세(요청 ID)가 보인다', await waitFor(`(document.querySelector('#audT .ad pre')?.textContent||'').includes('"requestID"')&&!document.querySelector('#audT .ad pre').textContent.includes('"…"')`, 8000));
    await shot('r05c-audit-row');
    await ev(`document.querySelector('[data-aucat="res"]').click()`); await sleep(600);
    check('분류 필터(리소스 변경)는 서버가 적용한다', await ev(`[...document.querySelectorAll('#audT tr.ar')].every(t=>t.textContent.includes('리소스 변경'))&&document.querySelectorAll('#audT tr.ar').length>=1`));
    await setv('#audQ', 'e2e-web'); await sleep(900);
    check('검색(q)도 서버가 처리한다', await ev(`document.querySelectorAll('#audT tr.ar').length>=1&&[...document.querySelectorAll('#audT tr.ar')].every(t=>t.textContent.includes('e2e-web'))`));
    check('CSV 내보내기가 서버 스트림이다', await ev(`fetch('/api/audit.csv?cat=res').then(r=>r.text()).then(t=>t.includes('스케일')&&t.includes('e2e-web'))`));
    await ev(`document.querySelector('#rail [data-admback]')?.click()`); await sleep(300);
    /* 3b. XRay·Pulses 는 서버 집계를 받아 그린다 (문제 가지 자동 펼침, 콘솔 오류는 마지막 검사에 포함) */
    await clickSel('#rail [data-v="xray"]');
    check('XRay: crashloop 문제 가지가 펼쳐져 있다', await waitFor(`!!document.querySelector('#xt .xr.bad')&&document.querySelector('#xt').textContent.includes('crashloop')`, 20000));
    check('XRay: 트리에 파드·컨테이너 노드가 있다', await ev(`document.querySelectorAll('#xt .xr .xl').length>=3&&[...document.querySelectorAll('#xt .xl')].some(x=>x.textContent==='Pod')`));
    await shot('r05b-xray');
    await clickSel('#rail [data-v="pulses"]');
    check('Pulses: 개요가 서버 집계로 그려진다', await waitFor(`document.querySelector('#main .ov')&&document.querySelector('#main').textContent.includes('crashloop')&&!document.querySelector('#main').textContent.includes('NaN')`, 20000));
    await shot('r05c-pulses');

    /* 3c. 로그·셸·포트포워드 (P4) */
    await clickSel('#rail [data-v="pods"]');
    check('e2e-talk 파드가 Running 으로 보인다', await waitFor(`[...document.querySelectorAll('table.rt tbody tr')].some(t=>t.textContent.includes('e2e-talk')&&t.textContent.includes('Running'))`, 30000));
    await ev(`[...document.querySelectorAll('table.rt tbody tr')].find(t=>t.textContent.includes('e2e-talk')).click()`); await sleep(200);
    await key('l');
    check('로그: 서버 스트림이 줄을 채우고 streaming 표시', await waitFor(`document.querySelectorAll('#logv div').length>=2&&document.querySelector('#lfoot').textContent.includes('streaming')`, 15000));
    const n0 = await ev(`document.querySelectorAll('#logv div').length`);
    check('로그: 새 줄이 계속 도착한다', await waitFor(`document.querySelectorAll('#logv div').length>${n0}`, 8000));
    await setv('#lflt', 'tick 1'); await sleep(200);
    check('로그: 필터가 줄을 거른다', await ev(`[...document.querySelectorAll('#logv div')].every(d=>d.textContent.includes('tick 1'))`));
    await setv('#lflt', ''); await sleep(200);
    await shot('r05d-logs');
    await clickSel('[data-tab="shell"]');
    check('셸: 연결되어 입력칸이 켜진다', await waitFor(`document.querySelector('#shin')&&!document.querySelector('#shin').disabled`, 15000));
    const sh = (c) => ev(`(async()=>{const i=document.querySelector('#shin');i.value=${JSON.stringify(c)};i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()`);
    await sh('echo token=Zx9Secret ok'); await sleep(700); await sh('echo hello-$((6*7))');
    check('셸: echo 왕복 결과가 터미널에 나온다', await waitFor(`(document.querySelector('#term').textContent.match(/hello-42/g)||[]).length>=1&&/^(\$ )?hello-42$/m.test([...document.querySelectorAll('#term > div')].map(d=>d.textContent).join('\\n'))`, 15000));
    await shot('r05e-shell');
    await sh('exit');
    check('셸: exit 하면 Describe 탭으로 돌아간다', await waitFor(`!document.querySelector('#shin')&&document.querySelector('.dtabs .on').textContent.includes('Describe')`, 15000));
    const acc = await api('GET', '/api/audit?cat=access&q=e2e-talk');
    const exec = (acc.json.items || []).filter((x) => x.act === 'exec').reverse();
    check('감사: exec 3행(open·cmd·close)과 비밀 가림', exec.length === 3 && exec[1].msg === 'echo token=*** ok' && !JSON.stringify(exec).includes('Zx9Secret'), JSON.stringify(exec.map((x) => x.msg)));
    await key('F');
    check('포트포워드: 모달이 kubectl 명령을 보여 준다', await waitFor(`!!document.querySelector('#pfc')&&document.querySelector('#pfc').textContent==='kubectl port-forward -n ${P3_NS} pod/e2e-talk 8080:80 --context docker-desktop'`, 8000), await txt('#pfc'));
    await setv('#pfl', '9090'); await ev(`document.querySelector('#pfl').dispatchEvent(new Event('input',{bubbles:true}))`);
    check('포트포워드: 로컬 포트를 바꾸면 명령이 바뀐다', await ev(`document.querySelector('#pfc').textContent.includes(' 9090:80 ')`));
    await shot('r05f-pf-modal');
    await clickSel('[data-m="doPf"]');
    check('포트포워드: 복사하면 레일 PORT-FORWARDS 에 남는다', await waitFor(`document.querySelector('#rail').textContent.includes('localhost:9090')&&!document.querySelector('#pfc')`, 8000));
    const pfa = await api('GET', '/api/audit?cat=access&q=port-forward');
    const pf = (pfa.json.items || []).filter((x) => x.act === 'port-forward' && x.tgt === 'pod/e2e-talk').reverse();
    check('감사: 모달 열기 + 복사 2행', pf.length === 2 && pf[1].msg.includes('명령 복사') && pf[0].msg === 'localhost:8080 → 80', JSON.stringify(pf.map((x) => x.msg)));
    await key('Escape');

    /* 4. 클러스터 관리: 등록·연결 테스트·삭제 */
    await ev(`document.querySelector('#userBtn').click()`); await pick('클러스터 관리'); await sleep(300);
    check('클러스터 목록에 docker-desktop', await ev(`document.querySelectorAll('.clr').length===1&&document.querySelector('.clr').textContent.includes('docker-desktop')`));
    await shot('r06-clusters');
    await clickSel('[data-clx="add"]'); await sleep(200);
    await setv('#fName', 'dd-ui'); await setv('[data-f="kc"]', kc);
    await ev(`document.querySelector('[data-f="kc"]').dispatchEvent(new Event('change',{bubbles:true}))`); await sleep(200);
    check('붙여 넣은 kubeconfig 에서 context 를 읽는다', await ev(`document.querySelectorAll('#fCtx option').length>=1&&!!document.querySelector('#fCtx').value`));
    await clickSel('[data-fx="test"]');
    check('연결 테스트 성공(버전·노드 표시)', await waitFor(`!!document.querySelector('#ftest .note.ok')`, 20000), await txt('#ftest'));
    await shot('r07-cluster-form');
    await clickSel('[data-fx="save"]');
    check('저장하면 목록이 2개', await waitFor(`document.querySelectorAll('.clr').length===2`, 20000));
    const ddId = await ev(`[...document.querySelectorAll('.clr')].find(c=>c.textContent.includes('dd-ui')).querySelector('[data-clm]').dataset.clm`);
    await ev(`document.querySelector('[data-clm="${ddId}"]').click()`); await sleep(200);
    await pick('삭제'); await sleep(200);
    await setv('#delName', 'wrong'); await clickSel('[data-fx="del"]'); await sleep(200);
    check('이름이 다르면 삭제되지 않는다', await ev(`document.querySelectorAll('.clr').length===2`));
    await setv('#delName', 'dd-ui'); await clickSel('[data-fx="del"]');
    check('이름을 맞추면 삭제된다', await waitFor(`document.querySelectorAll('.clr').length===1`, 10000));

    /* 5. 사용자 관리: 추가(임시 비밀번호 1회 표시)·초기화·중지 */
    await ev(`document.querySelector('#userBtn').click()`); await pick('사용자 관리'); await sleep(300);
    check('사용자 목록에 ops.view·nogrant', await ev(`['ops.view','nogrant'].every(i=>!!document.querySelector('[data-urow="'+i+'"]'))`));
    await shot('r08-users');
    await clickSel('[data-ux="add"]'); await sleep(200);
    check('추가 폼에는 미리 만든 비밀번호가 없다', await ev(`!document.querySelector('#uPw')`));
    await setv('#uId', 'new.user'); await setv('#uName', '새 사용자');
    await clickSel('[data-ux="save"]');
    check('저장 뒤 임시 비밀번호가 한 번 표시된다', await waitFor(`(document.querySelector('#uPw')?.textContent||'').length>=10`, 10000));
    await shot('r09-temp-pw');
    await clickSel('[data-m="close"]'); await sleep(200);
    await ev(`document.querySelector('[data-um="new.user"]').click()`); await sleep(200);
    await pick('비밀번호 초기화'); await sleep(200);
    await clickSel('[data-ux="reset"]');
    check('초기화하면 새 임시 비밀번호가 표시된다', await waitFor(`(document.querySelector('#uPw')?.textContent||'').length>=10`, 10000));
    await clickSel('[data-m="close"]'); await sleep(200);
    await ev(`document.querySelector('[data-um="new.user"]').click()`); await sleep(200);
    await pick('사용 중지'); await sleep(600);
    check('사용 중지하면 행이 흐려진다', await ev(`document.querySelector('[data-urow="new.user"]').classList.contains('off')`));

    /* 6. 서버가 내려갔다 올라오면 끊김 표시 후 다시 연결되고 데이터를 다시 받는다 (재시도 간격 1초→30초 지수) */
    await ev(`document.querySelector('#rail [data-admback]')?.click()`); await sleep(200);
    await clickSel('#rail [data-v="pods"]'); await sleep(300);
    check('연결이 정상일 때는 끊김 표시가 없다', await ev(`document.querySelector('#conn').innerHTML===''`));
    await srv.kill();
    check('서버가 내려가면 끊김 표시가 뜬다', await waitFor(`document.querySelector('#conn').textContent.includes('연결이 끊겼습니다')`, 15000));
    await shot('r10-disconnected');
    cur = await startServer({ reuse: srv.reuse });
    check('서버가 올라오면 끊김 표시가 사라진다', await waitFor(`document.querySelector('#conn').innerHTML===''`, 45000));
    check('복구 안내 토스트', await waitFor(`document.querySelector('#toast').textContent.includes('다시 연결되었습니다')`, 5000));
    check('복구 뒤 파드 목록을 다시 받는다', await waitFor(`document.body.textContent.includes('crashloop')`, 20000));

    /* 7. 세션이 끝나면 로그인 화면으로 돌아가고 만료 안내를 보인다 (다른 관리자가 이 계정을 중지) */
    const api2 = client(cur.origin);
    r = await api2('POST', '/api/auth/login', { id: 'admin2', pw: adm2.json.tempPassword });
    r = await api2('POST', '/api/me/password', { cur: adm2.json.tempPassword, next: ADMIN_PW });
    r = await api2('PATCH', '/api/users/admin', { on: false });
    check('다른 관리자가 계정을 중지했다', r.status === 200, JSON.stringify(r.json));
    check('로그인 화면으로 돌아가 만료 안내를 보인다', await waitFor(`!!document.querySelector('#lgForm')`, 15000) && (await txt('.lgerr')) === '세션이 만료되었습니다. 다시 로그인하세요.', await txt('.lgerr'));
    await shot('r11-expired');

    /* 콘솔 오류: 일부러 만든 401/403/4xx 응답의 네트워크 로그는 따로 센다 */
    const net = h.errs.filter((e) => /Failed to load resource: the server responded with a status of 4\d\d|WebSocket connection to|ERR_CONNECTION_REFUSED|Failed to load resource: net::ERR/.test(e));
    const bad = h.errs.filter((e) => !net.includes(e));
    check('콘솔 오류 0건 (예외·console.error·CSP)', bad.length === 0, bad.join(' | ').slice(0, 2500));
    console.log(`(부정 경로·서버 중단 시나리오가 만든 4xx/연결 거절 네트워크 로그 ${net.length}건은 제외)`);
  } finally {
    h?.close(); cur.stop();
    try { kubectl(['delete', 'ns', P3_NS, '--ignore-not-found=true', '--wait=false']); } catch { /* 정리 실패는 무시 */ }
  }
  console.log(`\n${results.filter((x) => x.ok).length} of ${results.length} checks pass`);
  process.exit(results.every((x) => x.ok) ? 0 : 1);
}
