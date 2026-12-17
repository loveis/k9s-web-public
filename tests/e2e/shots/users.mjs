// 시나리오 `users` — 사용자·권한 관리와 권한별 화면 (디자인 프로토타입과 web 에 같은 순서로 실행해 스크린샷을 비교한다)
export default async function run(h) {
  const { ev, key, ctrl, shot, sleep, clickSel, setv, txt, menuT, menu, rclick, pick, chg, log, logout_ } = h;
  const login = h.login;
  await login();
  await clickSel('#userBtn');log('ADMIN-MENU',await menuT());await pick('사용자 관리');await shot('u01-users');
  log('USER-ROWS',await ev(`document.querySelectorAll('.utb tbody tr').length`));
  // 매트릭스에서 바로 권한 변경: kim.dev → local-kind 읽기 전용
  await chg('[data-gr="kim.dev|c3"]','view');log('KIM-C3',await ev(`USERS.find(u=>u.id==='kim.dev').g.c3`));
  // 사용자 추가 — 검증 오류 후 정상 추가
  await clickSel('[data-ux=add]');await clickSel('[data-ux=save]');log('ADD-ERR',await txt('#ueId')+' / '+await txt('#ueName'));
  await setv('#uId','kim.dev');await setv('#uName','중복');await clickSel('[data-ux=save]');log('DUP-ERR',await txt('#ueId'));
  await setv('#uId','jung.view');await setv('#uName','정조회');await setv('#uEmail','jung@acme.local');
  await clickSel('[data-ug="c1|view"]');await clickSel('[data-ug="c2|edit"]');await shot('u02-user-form');
  const tmpPw=await txt('#uPw');log('TMP-PW-LEN',tmpPw.length);
  await clickSel('[data-urole=admin]');await shot('u03-user-form-admin');await clickSel('[data-urole=user]');
  log('GRANTS-KEPT',await ev(`document.querySelectorAll('.seg.sm button.on').length`));
  await clickSel('[data-ux=save]');log('USERS-AFTER-ADD',await ev(`document.querySelectorAll('.utb tbody tr').length`));
  // 자기 자신 메뉴는 위험 항목이 꺼짐
  await clickSel('[data-um=admin]');log('SELF-MENU',await menuT());await key('Escape');await ev(`document.body.click()`);
  // 비밀번호 초기화 · 사용 중지
  await clickSel('[data-um="kim.dev"]');await pick('비밀번호 초기화');await shot('u04-reset');
  const kimPw=await txt('#uPw');await clickSel('[data-ux=reset]');log('KIM-TMP',await ev(`USERS.find(u=>u.id==='kim.dev').tmp`));
  await clickSel('[data-um="lee.ops"]');await pick('사용 중지');
  // 클러스터 c1 을 읽기 전용으로 → 경고 표시
  await clickSel('[data-adm=clusters]');await clickSel('[data-clm=c2]');await pick('읽기 전용 켜기');await clickSel('[data-adm=users]');
  log('RO-WARN',await ev(`document.querySelectorAll('.utb .uro').length`));await shot('u05-users-ro');
  // 일반 사용자로 로그인: jung.view (c1 보기, c2 쓰기)
  await logout_();
  await login('lee.ops','ops12345!');log('DISABLED-LOGIN',await txt('.lgerr'));
  await login('jung.view',tmpPw);log('JUNG-IN',await ev(`!document.querySelector('#login').firstChild`));
  log('JUNG-CLUSTERS',await ev(`[...document.querySelectorAll('#ctxSel option')].map(o=>o.textContent).join(',')`));
  await clickSel('#userBtn');log('USER-MENU',await menuT());await key('Escape');await ev(`document.body.click()`);
  await chg('#ctxSel','c2');log('C2-CHIP(edit+clusterRO)',await txt('#envChip'));
  await clickSel('[data-v=pods]');await sleep(200);await ctrl('d');log('C2-DELETE-BLOCKED',await ev(`!document.querySelector('#ovl .mdl')`));
  await chg('#ctxSel','c1');log('C1-CHIP(view)',await txt('#envChip'));
  await ctrl('d');log('C1-DELETE-BLOCKED',await ev(`!document.querySelector('#ovl .mdl')`)+' toast='+await txt('#toast'));
  await rclick('#tw tbody tr');log('C1-CTX',await menuT());await shot('u06-viewer-ctx');await key('Escape');await ev(`document.body.click()`);
  await key(':');log('PAL-ADMIN',await ev(`palItems.filter(x=>x.v==='admin').map(x=>x.t).join('|')`));await key('Escape');
  await ev(`goAdmin('users')`);log('GUARD-TAB',await ev(`S.adm.tab`));await shot('u07-account');
  // 클러스터가 없는 사용자는 로그인 불가
  await logout_();
  await ev(`(()=>{const u=USERS.find(x=>x.id==='park.qa');u.g={};saveUsers()})()`);
  await login('park.qa','Tmp-qa8241!');log('NO-CLUSTER',await txt('.lgerr'));
  await login('kim.dev',kimPw);log('KIM-RESET-LOGIN',await ev(`!document.querySelector('#login').firstChild`)+' '+await txt('#ctxSel option'));
  await logout_();await shot('u08-login');
  await login();await clickSel('#themeBtn');await clickSel('#userBtn');await pick('사용자 관리');await shot('u09-users-dark');await key(':');log('PAL-ADMIN(admin)',await ev(`palItems.filter(x=>x.v==='admin').map(x=>x.t).join('|')`));await key('Escape');
  await sleep(2500);
}
