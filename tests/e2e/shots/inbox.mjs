// 시나리오 `inbox` — 알림함·벨·텔레그램 (디자인 프로토타입과 web 에 같은 순서로 실행해 스크린샷을 비교한다)
export default async function run(h) {
  const { ev, key, ctrl, shot, sleep, clickSel, setv, txt, menuT, menu, rclick, pick, chg, log, logout_ } = h;
  const login = h.login;
  const badge=()=>ev(`document.querySelector('#bellBtn .nbd')?.textContent||'0'`);
  await login();
  log('BADGE',await badge());
  await clickSel('#bellBtn');log('PANEL',await ev(`!!document.querySelector('#npop')`)+' items='+await ev(`document.querySelectorAll('#npop .ni').length`)+' days='+await ev(`[...document.querySelectorAll('#npop .nday')].map(d=>d.textContent).join(',')`));
  await shot('i01-bell');
  await clickSel('[data-npf=un]');log('UNREAD-TAB',await ev(`document.querySelectorAll('#npop .ni').length`));
  await key('Escape');log('ESC-CLOSED',await ev(`!document.querySelector('#npop')`));
  await clickSel('#bellBtn');const first=await ev(`document.querySelector('#npop .ni .t b').textContent`);
  await clickSel('#npop .ni');await sleep(300);log('JUMP',first+' → view='+await ev(`S.view`)+' drawer='+await ev(`S.dr?.row?.name`)+' badge='+await badge());
  await clickSel('#bellBtn');await ev(`document.querySelector('#main').click()`);log('OUTSIDE-CLOSED',await ev(`!document.querySelector('#npop')`));
  // 리소스 동작 → 운영 쓰기 알림, 내 작업 알림
  await key('Escape');await clickSel('[data-v=deploy]');await sleep(200);await key('s');await ev(`document.querySelector('#scv').value=4`);await key('Enter');
  await sleep(4500);log('AFTER-SCALE',await ev(`myInb().slice(0,3).map(n=>n.title+' | '+n.body).join(' // ')`));log('BADGE2',await badge());
  // 알림함 화면
  await clickSel('#bellBtn');await clickSel('[data-npx=inbox]');await sleep(200);
  log('INBOX',await ev(`S.adm.tab`)+' rows='+await ev(`document.querySelectorAll('#nbl .ni').length`));
  await clickSel('#nbl .ni');log('DETAIL',await ev(`document.querySelector('#nbd h3')?.textContent`));await shot('i02-inbox');
  await clickSel('[data-nbsev=high]');log('HIGH-ONLY',await ev(`[...document.querySelectorAll('#nbl .sd')].every(s=>s.classList.contains('bad'))`));
  await clickSel('[data-nbsev=""]');await clickSel('[data-nbst=resolved]');log('RESOLVED',await ev(`document.querySelectorAll('#nbl .ni.res').length+'/'+document.querySelectorAll('#nbl .ni').length`));
  await clickSel('[data-nbst=""]');await setv('#nbQ','postgres');log('SEARCH',await ev(`[...document.querySelectorAll('#nbl .ni .t b')].map(b=>b.textContent).join(',')`));await setv('#nbQ','');
  // 텔레그램 채널
  await ev(`goAdmin('notify')`);await clickSel('[data-nttab=channels]');
  log('CHANNELS',await ev(`[...document.querySelectorAll('.nc h3')].map(h=>h.textContent).join(',')`));
  await setv('[data-cf="telegram|token"]','abc');await clickSel('[data-tgchk]');log('TG-TOKEN-ERR',await txt('#cfe-telegram-token'));
  await setv('[data-cf="telegram|token"]','7012345678:AAH9xQ2mZr5Kp1Lw8Vb3Nc6Td0Fy4Gs7Ju2');await clickSel('[data-tgchk]');await sleep(900);log('TG-BOT',await ev(`CH.telegram.bot`));
  await clickSel('[data-nchon=telegram]');await setv('[data-cf="telegram|chat"]','acme');await clickSel('[data-ncx="save|telegram"]');log('TG-CHAT-ERR',await txt('#cfe-telegram-chat'));
  await setv('[data-cf="telegram|chat"]','-1001234567890');await clickSel('[data-ncx="save|telegram"]');log('TG-SAVED',await ev(`NT.ch.telegram.on+' '+NT.ch.telegram.chat+' '+NT.ch.telegram.bot`));
  await clickSel('[data-ncx="test|telegram"]');await sleep(1100);log('TG-TEST',await txt('#toast'));await shot('i03-telegram');
  await clickSel('[data-nttab=rules]');await clickSel('[data-nte=conn]');log('RULE-TG',await ev(`[...document.querySelectorAll('.opt')].map(o=>o.textContent.trim()).filter(t=>t.includes('Telegram')).join('')`));await key('Escape');
  // 고위험 알림이 텔레그램으로 → 상세에 메시지 미리보기
  await ev(`goAdmin('clusters')`);await clickSel('[data-clt=c3]');await sleep(1500);
  await ev(`goInbox(myInb().find(n=>n.rule==='conn').id)`);await sleep(200);log('CONN',await ev(`document.querySelector('#nbd h3').textContent`)+' sent='+await ev(`[...document.querySelectorAll('#nbd .kv')].find(k=>k.textContent.includes('보낸 곳'))?.textContent`)+' tg='+await ev(`!!document.querySelector('#nbd .tgm')`));
  await shot('i04-inbox-telegram');
  await clickSel('[data-nbx=resolve]');log('RESOLVE',await ev(`INB.find(n=>n.id===S.nb.sel).st`));
  // 일반 사용자
  await logout_();await login('kim.dev','dev12345!');log('KIM-BADGE',await badge());
  log('KIM-NO-SEC',await ev(`myInb().every(n=>NT.rules.find(r=>r.id===n.rule).to!=='admin')`)+' n='+await ev(`myInb().length`));
  await clickSel('#userBtn');log('KIM-MENU',await menuT());await pick('알림함');await clickSel('[data-nbtab=mine]');await shot('i05-mine');
  log('HIGH-LOCKED',await ev(`!document.querySelector('[data-mute=crash]')`));
  const before=await ev(`myInb().length`);await clickSel('[data-mute=pend]');await clickSel('[data-mute=pvc]');log('MUTED',await ev(`Object.keys(ACC.mute).join(',')`));
  await ev(`nPush('pvc',{cl:'c1',tgt:'pvc/test-mute',ns:'acme-prod',body:'mute test'})`);log('MUTED-HIDDEN',await ev(`!myInb().some(n=>n.tgt==='pvc/test-mute')`)+' still-old='+(await ev(`myInb().length`)));
  await clickSel('#themeBtn');await clickSel('#bellBtn');await shot('i06-bell-dark');
  await sleep(2500);
}
