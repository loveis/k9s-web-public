// 실제 서버 모드 알림 E2E: 관리자가 이메일 채널을 MailHog 에 연결하고, crashloop 픽스처가 벨 배지·알림함·메일을 만드는지 확인한다
// 사전 조건: `bash tests/support/sinks.sh up` (MailHog 1025/8025, webhook sink 18081), docker-desktop 의 k9sweb-fx 픽스처. 끝낼 때 sinks 를 내리지 않는다.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from '../cdp.mjs';
import { startServer } from '../server.mjs';

const ADMIN_PW = 'Adm1n-Notify-Pw-77!';
const MAILHOG = process.env.MAILHOG_API ?? 'http://127.0.0.1:8025';
const WEBHOOK_SINK = `http://127.0.0.1:${process.env.WEBHOOK_SINK_PORT ?? 18081}/k9s`;
const GRACE_MS = 62_000; // 서버는 기동 뒤 60초 동안 새 조건을 조용히 기록만 한다

function client(origin) {
  const jar = {};
  return async (method, path, body) => {
    const r = await fetch(origin + path, { method, headers: { 'content-type': 'application/json', 'x-k9s-req': '1', origin, ...(jar.c ? { cookie: jar.c } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.getSetCookie?.() ?? [];
    if (sc.length) jar.c = sc.map((x) => x.split(';')[0]).join('; ');
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
}

const mails = async () => (await (await fetch(MAILHOG + '/api/v2/messages')).json()).items ?? [];
const subj = (m) => m.Content?.Headers?.Subject?.[0] ?? '';
/** RFC 2047 인코딩된 제목(B·Q)을 풀어 한 줄로 */
const decodeSubj = (s) => s.replace(/\?=\s+=\?/g, '?==?').replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=/gi, (x, e, b) => (e.toUpperCase() === 'B' ? Buffer.from(b, 'base64').toString('utf8') : Buffer.from(b.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8')));

export async function notifyRealMode({ root, out }) {
  try { await fetch(MAILHOG + '/api/v2/messages'); } catch { console.log('MailHog 가 떠 있지 않습니다. 먼저 `bash tests/support/sinks.sh up` 을 실행하세요.'); process.exit(2); }
  const srv = await startServer({ fixture: false, env: { K9SWEB_TEST_MODE: '1' } });
  const t0 = Date.now();
  const dir = join(out, 'notify-real'); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const results = [];
  const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
  let h;
  try {
    /* 사전 준비: 관리자 비밀번호, crash 규칙 끔(유예 시간이 끝난 뒤 화면에서 켠다), 클러스터 등록 */
    const api = client(srv.origin);
    let r = await api('POST', '/api/auth/login', { id: 'admin', pw: srv.initialPw });
    r = await api('POST', '/api/me/password', { cur: srv.initialPw, next: ADMIN_PW });
    if (r.status !== 200) throw new Error('관리자 비밀번호를 바꾸지 못했습니다 ' + JSON.stringify(r.json));
    r = await api('GET', '/api/notify');
    check('GET /api/notify: 규칙 22종과 서버 시간대', r.status === 200 && r.json.rules.length === 22 && !!r.json.timezone, `n=${r.json.rules.length} tz=${r.json.timezone}`);
    r = await api('PUT', '/api/notify/rules/crash', { on: false });
    if (r.status !== 200) throw new Error('crash 규칙을 끄지 못했습니다 ' + JSON.stringify(r.json));
    const kc = execFileSync(process.execPath, [join(root, 'tests/support/mk-kubeconfig.mjs')], { encoding: 'utf8', cwd: root });
    r = await api('POST', '/api/clusters', { name: 'docker-desktop', env: 'dev', desc: 'notify E2E', kubeconfig: kc, ro: false, def: true });
    if (r.status !== 201) throw new Error('클러스터를 등록하지 못했습니다 ' + JSON.stringify(r.json));

    h = await launch({ url: srv.origin + '/', out: dir, port: 9403, deterministic: false });
    const { ev, sleep, shot, clickSel, setv, txt, pick } = h;
    const waitFor = async (expr, ms = 15000) => { for (let t = 0; t < ms; t += 200) { if (await ev(expr)) return true; await sleep(200); } return false; };
    const toastHas = (s) => waitFor(`document.querySelector('#toast')?.textContent.includes(${JSON.stringify(s)})`, 8000);
    const toNotify = async (tab) => { await ev(`document.querySelector('#userBtn').click()`); await pick('알림 설정'); await sleep(250); if (tab) { await clickSel(`[data-nttab=${tab}]`); await sleep(400); } };

    await ev(`document.querySelector('#lgId').value='admin';document.querySelector('#lgPw').value=${JSON.stringify(ADMIN_PW)};document.querySelector('#lgForm').requestSubmit()`);
    check('관리자 로그인', await waitFor(`!document.querySelector('#login').firstChild&&!!document.querySelector('#bellBtn')`, 20000));
    check('벨 배지가 없다 (알림 0건)', await ev(`!document.querySelector('#bellBtn .nbd')`));

    /* 1. 규칙 화면: 서버 규칙, pfd 는 측정 불가 */
    await toNotify();
    check('규칙 표가 서버의 22종을 보인다', await ev(`document.querySelectorAll('.ntb tbody tr').length===22`), await ev(`document.querySelectorAll('.ntb tbody tr').length`));
    check('crash 규칙은 꺼져 있다 (서버 값)', await ev(`!!document.querySelector('[data-ntr=crash]') && !document.querySelector('[data-ntr=crash]').classList.contains('on')`));
    check('pfd 규칙은 「측정 불가」', await ev(`[...document.querySelectorAll('.ntb tbody tr')].some(tr=>tr.textContent.includes('포트포워드 끊김')&&tr.textContent.includes('측정 불가'))`));
    await shot('nr01-rules');

    /* 2. 채널: 서버 검증 오류 → 올바른 값 저장 → 테스트 발송 */
    await clickSel('[data-nttab=channels]'); await sleep(400);
    await clickSel('[data-nchon=email]');
    await setv('[data-cf="email|smtp"]', '127.0.0.1:1025'); await clickSel('[data-emsec=none]');
    if (await ev(`!!document.querySelector('[data-cft="email|auth"].on')`)) await clickSel('[data-cft="email|auth"]');
    await setv('[data-cf="email|from"]', 'not-an-email'); await setv('[data-cf="email|to"]', 'oncall@k9s.test');
    await clickSel('[data-ncx="save|email"]');
    check('서버 검증 오류가 입력 아래에 보인다 (fields.from)', await waitFor(`(document.querySelector('#cfe-email-from')?.textContent||'').includes('이메일 형식')`, 5000), await txt('#cfe-email-from'));
    await setv('[data-cf="email|from"]', 'k9s-alerts@k9s.test');
    await clickSel('[data-ncx="save|email"]');
    check('이메일 채널 저장', await toastHas('이메일 설정을 저장했습니다'), await ev(`[...document.querySelectorAll('.fe')].map(e=>e.textContent).filter(Boolean).join(' / ')+' | '+document.querySelector('#toast')?.textContent`));
    r = await api('GET', '/api/notify');
    check('서버에 이메일 채널이 켜져 저장됨', r.json.channels.email.on === true && r.json.channels.email.smtp === '127.0.0.1:1025' && r.json.channels.email.hasSecret === false);
    const before = (await mails()).length;
    await clickSel('[data-ncx="test|email"]');
    check('테스트 발송 성공 토스트', await toastHas('테스트 알림 전송 성공'), await txt('#toast'));
    await sleep(800);
    const after = await mails();
    check('MailHog 에 테스트 메일이 도착', after.length > before && after.some((m) => decodeSubj(subj(m)).includes('테스트 알림')), `before=${before} after=${after.length}`);
    await shot('nr02-channels');

    /* 3. 웹훅: 켜면 서명 비밀키가 한 번만 보인다 */
    await clickSel('[data-nchon=webhook]'); await setv('[data-cf="webhook|url"]', WEBHOOK_SINK);
    await clickSel('[data-ncx="save|webhook"]');
    check('웹훅 생성 비밀키가 한 번 표시된다', await waitFor(`/^[0-9a-f]{64}$/.test(document.querySelector('#whSecret')?.textContent.trim()||'')`, 8000));
    await clickSel('[data-m="close"]'); await sleep(300);
    check('저장 뒤에는 hasSecret 표시만 있고 값은 없다', await ev(`document.body.textContent.includes('비밀 값 저장됨')&&!document.querySelector('[data-cf="webhook|secret"]').value`));

    /* 4. 공통 정책: 서버 시간대 라벨 */
    await clickSel('[data-nttab=policy]'); await sleep(400);
    check('서버 시간대 라벨이 보인다 (U5)', await ev(`(document.querySelector('#ntTz')?.textContent||'').includes('서버 시간대')`), await txt('#ntTz'));
    await setv('[data-pp=grp]', '15'); await clickSel('[data-polx=save]');
    check('공통 정책 저장', await toastHas('공통 정책을 저장했습니다'));
    r = await api('GET', '/api/notify');
    check('서버 정책에 묶기 15분', r.json.policy.grp === 15);
    await shot('nr03-policy');

    /* 5. 유예 시간이 끝난 뒤 crash 규칙을 이메일 포함으로 켠다 → 다음 평가에서 새 알림 */
    const wait = GRACE_MS - (Date.now() - t0);
    if (wait > 0) { console.log(`(서버 유예 시간 ${Math.ceil(wait / 1000)}초 대기)`); await sleep(wait); }
    await clickSel('[data-nttab=rules]'); await sleep(300);
    await clickSel('[data-nte=crash]'); await sleep(200);
    if (!(await ev(`!!document.querySelector('[data-rf=on].on')`))) await clickSel('[data-rf=on]');
    if (!(await ev(`!!document.querySelector('[data-rch=email].on')`))) await clickSel('[data-rch=email]');
    await clickSel('[data-rx=save]');
    check('crash 규칙 저장 (켬 + 이메일)', await toastHas('규칙을 저장했습니다'));
    r = await api('GET', '/api/notify');
    const crash = r.json.rules.find((x) => x.id === 'crash');
    check('서버 규칙: crash 켜짐·이메일 채널', crash.on === true && crash.ch.email === true);
    const mailsBefore = (await mails()).filter((m) => decodeSubj(subj(m)).includes('파드 재시작 반복')).length;

    /* 6. 벨 배지 (WS 푸시) → 드롭다운 → 알림함 */
    check('crashloop 픽스처가 벨 배지를 만든다 (WS)', await waitFor(`!!document.querySelector('#bellBtn .nbd')`, 90000));
    await shot('nr04-badge');
    await clickSel('#bellBtn'); await sleep(300);
    check('드롭다운에 알림 목록(클러스터 이름 포함)', await ev(`document.querySelectorAll('#npop .ni').length>=1&&document.querySelector('#npop').textContent.includes('docker-desktop')`));
    await shot('nr05-dropdown');
    await clickSel('[data-npx=inbox]'); await sleep(500);
    check('알림함 목록에 crash 항목이 생긴다 (WS 로 갱신)', await waitFor(`[...document.querySelectorAll('#nbl [data-nid]')].some(e=>e.textContent.includes('파드 재시작 반복'))`, 60000));
    await ev(`[...document.querySelectorAll('#nbl [data-nid]')].find(e=>e.textContent.includes('파드 재시작 반복')).click()`); await sleep(400);
    const unBefore = (await api('GET', '/api/inbox')).json.unread;
    check('상세에 규칙·클러스터가 보이고 서버에도 읽음 처리된다', await waitFor(`(document.querySelector('#nbd')?.textContent||'').includes('docker-desktop')`, 5000) && (await api('GET', '/api/inbox')).json.items.find((n) => n.rule === 'crash').rd === true, `unread=${unBefore}`);
    check('상세에 「리소스로 이동」 버튼', await ev(`!!document.querySelector('[data-nbx=jump]')`));
    await shot('nr06-inbox');

    /* 7. 메일: 서버가 실제로 보냈고, 화면의 「보낸 메일 보기」는 shared 템플릿으로 같은 제목을 보인다 */
    let sent = false;
    for (let i = 0; i < 20 && !sent; i++) { sent = (await mails()).filter((m) => decodeSubj(subj(m)).includes('파드 재시작 반복')).length > mailsBefore; if (!sent) await sleep(500); }
    check('MailHog 에 crash 알림 메일이 도착', sent);
    check('상세 「보낸 곳」에 이메일', await ev(`(document.querySelector('#nbd')?.textContent||'').includes('이메일')`));
    await clickSel('[data-empv]'); await sleep(500);
    check('「보낸 메일 보기」 미리보기 제목이 실제 메일과 같은 형식', await ev(`(document.querySelector('.eml .sj')?.textContent||'').startsWith('[k9s] [높음] 파드 재시작 반복 — docker-desktop')`), await txt('.eml .sj'));
    check('미리보기 본문은 shared 템플릿(인라인 스타일)', await ev(`!!document.querySelector('.emw div[style*="border-radius"]')`));
    await shot('nr07-email-preview');
    await clickSel('[data-epf=text]'); await sleep(300);
    check('텍스트 형식 미리보기', await ev(`(document.querySelector('.emt')?.textContent||'').includes('CrashLoopBackOff')`));
    await clickSel('[data-m="close"]'); await sleep(300);

    /* 8. 관리자 해결 표시 / 모두 읽음 */
    await clickSel('[data-nbx=resolve]');
    check('해결로 표시하면 「해결됨」', await waitFor(`(document.querySelector('#nbd')?.textContent||'').includes('해결됨')`, 5000));
    await clickSel('[data-nbx=readall]'); await sleep(500);
    check('모두 읽음 후 배지 없음', await ev(`!document.querySelector('#bellBtn .nbd')`));
    r = await api('GET', '/api/inbox');
    check('서버 알림함에도 읽음 반영 (unread 0)', r.status === 200 && r.json.unread === 0 && r.json.items.some((n) => n.rule === 'crash' && n.st === 'resolved'));

    /* 콘솔 오류: 일부러 만든 400 응답의 네트워크 로그와 WS 로그는 제외 */
    const net = h.errs.filter((e) => /Failed to load resource: the server responded with a status of 4\d\d|WebSocket connection to/.test(e));
    const bad = h.errs.filter((e) => !net.includes(e));
    check('콘솔 오류 0건 (예외·console.error·CSP)', bad.length === 0, bad.join(' | ').slice(0, 2000));
    console.log(`(검증 오류 시나리오의 4xx 네트워크 로그 ${net.length}건은 제외)`);
  } finally {
    h?.close(); srv.stop();
  }
  console.log(`\n${results.filter((x) => x.ok).length} of ${results.length} checks pass`);
  process.exit(results.every((x) => x.ok) ? 0 : 1);
}
