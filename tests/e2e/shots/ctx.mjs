// 시나리오 `ctx` — 행·상세 패널 컨텍스트 메뉴 (디자인 프로토타입과 web 에 같은 순서로 실행해 스크린샷을 비교한다)
export default async function run(h) {
  const { ev, key, ctrl, shot, sleep, clickSel, setv, txt, menuT, menu, rclick, pick, chg, log, logout_ } = h;
  const login = h.login;
  await login();
  await ev(`document.querySelector('[data-v=pods]').click()`);
  await rclick('#tw tr[data-i="20"]');console.log('POD:',await menu());await shot('c1-pod-menu');
  await ev(`[...document.querySelectorAll('#cmenu .ci')].find(c=>c.textContent.includes('로그')).click()`);await sleep(400);await shot('c2-logs-from-menu');
  await key('Escape');await ev(`document.querySelector('[data-v=deploy]').click()`);
  await ev(`document.querySelector('#tw tr[data-i="2"] .kb').click()`);console.log('DEPLOY:',await menu());await shot('c3-deploy-kebab');
  await key('s');await shot('c4-scale-by-menu-key');await key('Escape');
  await key('j');await key('m');console.log('M-KEY:',await menu());await key('ArrowDown');await key('ArrowDown');await shot('c5-m-key');await key('Escape');
  await ev(`document.querySelector('[data-v=nodes]').click()`);await rclick('#tw tr[data-i="1"]');console.log('NODE:',await menu());await key('c');await sleep(200);
  console.log('CORDONED:',await ev(`document.querySelector('#tw tr[data-i="1"]').textContent.includes('SchedulingDisabled')`));
  await ev(`document.querySelector('[data-v=xray]').click()`);await rclick('#xt .xr[data-xi="1"]');console.log('XRAY-RS:',await menu());await key('Escape');
  await rclick('#xt .xr[data-xi="0"]');console.log('XRAY-DEPLOY:',await menu());await shot('c6-xray-menu');await key('Escape');
  await key('Enter');await sleep(200);await ev(`document.querySelector('[data-ctxdr]').click()`);console.log('DRAWER:',await menu());await shot('c7-drawer-more');
  await ev(`document.querySelector('.ri[data-v=cm]').click()`);console.log('CLOSED-ON-OUTSIDE:',await ev(`!document.querySelector('#cmenu')`));
  await ev(`document.querySelector('#themeBtn').click()`);await ev(`document.querySelector('[data-v=pods]').click()`);await rclick('#tw tr[data-i="21"]');await shot('c8-dark-menu');
  await sleep(2500);
}
