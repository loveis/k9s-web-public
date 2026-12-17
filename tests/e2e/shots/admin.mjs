// 시나리오 `admin` — 로그인·클러스터 관리·비밀번호 변경·내 계정 (디자인 프로토타입과 web 에 같은 순서로 실행해 스크린샷을 비교한다)
export default async function run(h) {
  const { ev, key, ctrl, shot, sleep, clickSel, setv, txt, menuT, menu, rclick, pick, chg, log, logout_ } = h;
  const login = (pw = 'admin1234') => h.login('admin', pw);
  await login();
  await ev(`document.querySelector('[data-accx]')`);
  await logout_();
  await shot('a01-login');
  await ev(`document.querySelector('#lgForm').requestSubmit()`);await sleep(150);console.log('EMPTY:',await txt('.lgerr'));
  await ev(`document.querySelector('#lgId').value='admin';document.querySelector('#lgPw').value='wrong';document.querySelector('#lgForm').requestSubmit()`);await sleep(150);console.log('WRONG:',await txt('.lgerr'));await shot('a02-login-error');
  await login();console.log('LOGGED-IN:',await ev(`!document.querySelector('#login').firstChild`),'DOT:',await ev(`!!document.querySelector('#userBtn i')`));await shot('a03-app');
  await clickSel('#userBtn');console.log('USERMENU:',await menuT());await shot('a04-user-menu');
  await pick('클러스터 관리');await shot('a05-clusters');
  await clickSel('[data-clt="c3"]');await clickSel('[data-clt="c2"]');await sleep(1500);console.log('C3:',await txt('.clr:nth-of-type(3) .ca .chip'));await shot('a06-tested');
  await clickSel('[data-clx]');await clickSel('[data-fx="save"]');console.log('VALID:',await txt('#feName'),'/',await txt('#feKc'));
  await setv('#fName','acme-stg-cluster');await clickSel('[data-fenv="prod"]');await clickSel('[data-fsample]');await clickSel('[data-fx="test"]');await sleep(1400);
  console.log('CTXOPTS:',await ev(`[...document.querySelectorAll('#fCtx option')].map(o=>o.textContent).join(',')`),'RO:',await ev(`document.querySelector('[data-ftog=ro]').classList.contains('on')`));await shot('a07-add-form');
  await clickSel('[data-fx="save"]');await shot('a08-added');console.log('COUNT:',await ev(`document.querySelectorAll('.clr').length`),'SELECT:',await ev(`document.querySelector('#ctxSel').options.length`));
  await clickSel('[data-clm="c1"]');console.log('CLMENU:',await menuT());await shot('a09-cl-menu');await pick('읽기 전용 켜기');
  await clickSel('[data-adm="password"]');await setv('#pw0','nope');await setv('#pw1','Kube!web2026');await setv('#pw2','Kube!web2026');await shot('a10-password');
  console.log('BTN-ENABLED:',await ev(`!document.querySelector('#pwBtn').disabled`));
  await ev(`document.querySelector('#pwForm').requestSubmit()`);console.log('PWERR:',await txt('#pwForm .lgerr'));
  await setv('#pw0','admin1234');await setv('#pw1','Kube!web2026');await setv('#pw2','Kube!web2026');await ev(`document.querySelector('#pwForm').requestSubmit()`);await sleep(150);
  console.log('PW-CHANGED:','(비밀번호 확인은 아래 재로그인으로)','DOT-GONE:',await ev(`!document.querySelector('#userBtn i')`));
  await clickSel('[data-adm="account"]');await shot('a11-account');
  await key('Escape');await clickSel('[data-v=pods]');await rclick('#tw tr[data-i="2"]');console.log('RO-MENU:',await ev(`[...document.querySelectorAll('#cmenu .ci.dis')].map(s=>s.textContent.trim()).join(' | ')`));await shot('a12-readonly');
  await key('Escape');await ctrl('d');await sleep(100);console.log('RO-TOAST:',await txt('#toast'));
  await clickSel('#userBtn');await pick('로그아웃');console.log('LOGIN-SHOWN:',await ev(`!!document.querySelector('#lgForm')`));
  await login('admin1234');console.log('OLD-PW-REJECTED:',await ev(`!!document.querySelector('#lgForm')`));
  await login('Kube!web2026');console.log('NEW-PW-OK:',await ev(`!document.querySelector('#login').firstChild`));
  await clickSel('#userBtn');await pick('로그아웃');await clickSel('#themeBtn2');await shot('a13-login-dark');
  await login('Kube!web2026');await clickSel('#userBtn');await pick('클러스터 관리');await shot('a14-clusters-dark');
  await sleep(2500);
}
