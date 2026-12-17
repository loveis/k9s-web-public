// 시나리오 `xray` — XRay 리소스 관계 트리 (디자인 프로토타입과 web 에 같은 순서로 실행해 스크린샷을 비교한다)
export default async function run(h) {
  const { ev, key, ctrl, shot, sleep, clickSel, setv, txt, menuT, menu, rclick, pick, chg, log, logout_ } = h;
  const login = h.login;
  await login();
  await shot('01-pulses');
  await ev(`document.querySelector('[data-v=xray]').click()`);await shot('x1-deploy');
  for(let i=0;i<5;i++)await key('j');
  await key('Enter');await shot('x2-enter');
  await key('+');await shot('x3-expand-all');
  await key('-');await ev(`document.querySelector('[data-xprob]').click()`);await shot('x4-problems');
  await ev(`document.querySelector('[data-xprob]').click()`);await ev(`document.querySelector('[data-xroot=svc]').click()`);await shot('x5-svc');
  await ev(`document.querySelector('[data-xroot=cronjobs]').click()`);await key('+');await shot('x6-cron');
  await ev(`document.querySelector('[data-v=sts]').click()`);await key('j');await key('X');await shot('x7-from-sts');
  await key('j');await key('j');await key('d');await key('j');await shot('x8-drawer-follow');
  await key('Escape');await ev(`document.querySelector('[data-v=xray]').click()`);await ev(`document.querySelector('[data-xroot=deploy]').click()`);
  await ev(`const f=document.querySelector('#flt');f.value='otel';f.dispatchEvent(new Event('input',{bubbles:true}))`);await shot('x9-filter');
  await key(':');await ev(`const i=document.querySelector('#palin');i.value='xray d';i.dispatchEvent(new Event('input',{bubbles:true}))`);await shot('x10-palette');
  await key('Escape');await key('?');await shot('x11-help');await key('Escape');
  await sleep(2500);
}
