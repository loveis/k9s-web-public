// 시나리오 `audit` — 감사 로그 (디자인 프로토타입과 web 에 같은 순서로 실행해 스크린샷을 비교한다)
export default async function run(h) {
  const { ev, key, ctrl, shot, sleep, clickSel, setv, txt, menuT, menu, rclick, pick, chg, log, logout_ } = h;
  const login = h.login;
  const top=(k=6)=>ev(`[...document.querySelectorAll('#audT tr.ar')].slice(0,${k}).map(r=>[...r.children].slice(1,7).map(c=>c.textContent.trim().replace(/\\s+/g,' ')).join(' · ')).join('\\n  ')`);
  await login('admin','틀린비번');await login();
  await clickSel('[data-v=pods]');await sleep(200);await ctrl('d');await key('Enter');await sleep(200);
  await clickSel('[data-v=deploy]');await sleep(200);await key('s');await ev(`document.querySelector('#scv').value=5`);await key('Enter');
  await clickSel('[data-v=pods]');await sleep(200);await ev(`S.sel=curRows().findIndex(r=>r.status==='Running')`);await key('s');await sleep(300);
  await ev(`(()=>{const i=document.querySelector('#shin');i.value='cat /etc/hostname';i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()`);
  await ev(`document.activeElement.blur()`);await key('Escape');await key('Escape');
  await clickSel('[data-v=secrets]');await sleep(200);await key('x');await key('Escape');
  await clickSel('#userBtn');log('MENU',await menuT());await pick('감사 로그');await sleep(200);
  log('KPI',await ev(`[...document.querySelectorAll('.kpi')].map(k=>k.textContent).join(' | ')`));
  log('TOP',await top(6));await shot('g01-audit');
  await clickSel('[data-aucat=res]');log('CAT-RES',await ev(`[...document.querySelectorAll('#audT tr.ar td:nth-child(3)')].every(t=>t.textContent.includes('리소스 변경'))`)+' n='+await ev(`document.querySelectorAll('#audT tr.ar').length`));
  await chg('#audU','kim.dev');log('USER-KIM',await ev(`[...document.querySelectorAll('#audT tr.ar td:nth-child(2)')].every(t=>t.textContent.includes('kim.dev'))`));
  await clickSel('[data-aucat=""]');await chg('#audU','');await setv('#audQ','hostname');log('SEARCH',await top(3));
  await setv('#audQ','');await clickSel('[data-aubad]');log('BAD-ONLY',await ev(`[...document.querySelectorAll('#audT tr.ar')].every(r=>r.classList.contains('bad'))`)+' n='+await ev(`document.querySelectorAll('#audT tr.ar').length`));
  await clickSel('#audT tr.ar');await shot('g02-audit-detail');log('DETAIL',await ev(`!!document.querySelector('#audT tr.ad pre')`));
  await clickSel('[data-aubad]');await clickSel('[data-auper="1h"]');log('PER-1H',await ev(`document.querySelectorAll('#audT tr.ar').length`));
  await clickSel('[data-aux=csv]');
  // 보기 권한 사용자 거부 기록
  await logout_();await login('kim.dev','dev12345!');await clickSel('[data-v=pods]');await sleep(200);await ctrl('d');await logout_();
  await login();await clickSel('#userBtn');await pick('사용자 관리');await clickSel('[data-um="kim.dev"]');await pick('감사 로그');await sleep(200);
  log('KIM-FILTER',await ev(`S.aud.u`));log('KIM-TOP',await top(4));
  await ev(`goAdmin('users')`);await chg('[data-gr="kim.dev|c3"]','edit');await goAudit_();
  async function goAudit_(){await ev(`goAudit({})`);await sleep(150)}
  log('GRANT-LOGGED',await top(1));
  await ev(`goAdmin('users')`);await clickSel('[data-ux=add]');await setv('#uId','audit.test');await setv('#uName','감사');await clickSel('[data-ug="c2|view"]');await clickSel('[data-ux=save]');
  await goAudit_();log('USERADD-LOGGED',await top(1));
  await clickSel('[data-adm=clusters]');await clickSel('[data-clm=c2]');await pick('읽기 전용 켜기');await goAudit_();log('CLRO-LOGGED',await top(1));
  await clickSel('#themeBtn');await clickSel('[data-aucat=admin]');await shot('g03-audit-dark');
  log('PERSISTED',await ev(`AUD.length>0`));
  await sleep(2200);await logout_();await sleep(2200);await login('kim.dev','dev12345!');await ev(`goAdmin('audit')`);log('NONADMIN-GUARD',await ev(`S.adm.tab`));
  await sleep(2500);
}
