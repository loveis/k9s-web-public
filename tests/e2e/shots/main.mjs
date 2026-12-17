// 시나리오 `main` — 화면 기본: 개요·파드·로그·셸·팔레트·스케일·삭제·도움말·노드·이벤트·필터 (디자인 프로토타입과 web 에 같은 순서로 실행해 스크린샷을 비교한다)
export default async function run(h) {
  const { ev, key, ctrl, shot, sleep, clickSel, setv, txt, menuT, menu, rclick, pick, chg, log, logout_ } = h;
  const login = (pw = 'admin1234') => h.login('admin', pw);
  await login();
  await shot('01-pulses');
  await ev(`document.querySelector('[data-v=pods]').click()`);await shot('02-pods');
  for(let i=0;i<14;i++)await key('j');
  await key('Enter');await shot('03-pod-describe');
  await key('l');await sleep(800);await shot('04-pod-logs');
  await ev(`document.querySelector('[data-lt=prev]')?.click()`);await shot('05-prev-logs');
  await key('Escape');await key('g');await key('s');await sleep(200);
  await ev(`(async()=>{const i=document.querySelector('#shin');for(const c of ['ls','env']){i.value=c;i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await new Promise(r=>setTimeout(r,50))}})()`);
  await shot('06-shell');
  await key('Escape');await ev(`document.activeElement.blur()`);await key('Escape');
  await key(':');await ev(`const i=document.querySelector('#palin');i.value='dep';i.dispatchEvent(new Event('input',{bubbles:true}))`);await shot('07-palette');
  await key('Enter');await shot('08-deploy');
  await key('s');await key('ArrowUp');await shot('09-scale');
  await key('Escape');await key('Enter');await shot('10-drill-pods');
  await key('Escape');await key('y');await shot('11-yaml');
  await key('Escape');await ctrl('d');await shot('12-delete');
  await key('Escape');await key('?');await shot('13-help');
  await key('Escape');await ev(`document.querySelector('[data-v=nodes]').click()`);await shot('14-nodes');
  await ev(`document.querySelector('[data-v=events]').click()`);await shot('15-events');
  await key('3');await ev(`document.querySelector('[data-v=pods]').click()`);
  await ev(`const f=document.querySelector('#flt');f.value='agent';f.dispatchEvent(new Event('input',{bubbles:true}))`);await shot('16-filter-ns');
  await sleep(2500);
}
