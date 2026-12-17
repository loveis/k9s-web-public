// 시나리오 `email` — 이메일 알림 템플릿 (디자인 프로토타입과 web 에 같은 순서로 실행해 스크린샷을 비교한다)
export default async function run(h) {
  const { ev, key, ctrl, shot, sleep, clickSel, setv, txt, menuT, menu, rclick, pick, chg, log, logout_ } = h;
  const login = h.login;
  const subj=()=>ev(`document.querySelector('.emh .sj')?.textContent`);
  await login();await ev(`goAdmin('notify')`);await clickSel('[data-nttab=channels]');
  log('FIELDS',await ev(`['smtp','login','pass','from','fromName','to'].map(f=>f+':'+!!document.querySelector('[data-cf="email|'+f+'"]')).join(' ')`));
  await clickSel('[data-nchon=email]');await setv('[data-cf="email|from"]','not-an-email');await clickSel('[data-ncx="save|email"]');
  log('ERRS',await txt('#cfe-email-login')+' / '+await txt('#cfe-email-pass')+' / '+await txt('#cfe-email-from'));
  await clickSel('[data-emsec=ssl]');log('SSL-PORT',await ev(`CH.email.smtp`));
  await clickSel('[data-emsec=none]');log('NONE-WARN',await ev(`!!document.querySelector('.nc .note.warn')`)+' '+await ev(`CH.email.smtp`));await clickSel('[data-emsec=starttls]');
  await clickSel('[data-cft="email|auth"]');log('AUTH-OFF-HIDDEN',await ev(`!document.querySelector('[data-cf="email|login"]')`));await clickSel('[data-cft="email|auth"]');
  await setv('[data-cf="email|login"]','alerts@acme.local');await setv('[data-cf="email|pass"]','app-pass-1234');await setv('[data-cf="email|from"]','k9s-alerts@acme.local');await setv('[data-cf="email|to"]','oncall@acme.local');
  await clickSel('[data-ncx="save|email"]');log('SAVED',await ev(`NT.ch.email.on+' '+NT.ch.email.sec+' '+NT.ch.email.login`));
  await ev(`document.querySelectorAll('.nc')[4].scrollIntoView()`);await shot('e01-email-card');
  await clickSel('[data-ncx="test|email"]');await sleep(1100);log('TEST',await txt('#toast'));
  await clickSel('[data-empv=instant]');log('INSTANT',await subj());await shot('e02-instant');
  await clickSel('[data-epk=resolved]');log('RESOLVED',await subj());
  await clickSel('[data-epk=digest]');log('DIGEST',await subj()+' rows='+await ev(`document.querySelectorAll('.emb .dg').length`));await shot('e03-digest');
  await clickSel('[data-epf=text]');log('TEXT',await ev(`document.querySelector('.emt').textContent.split('\\n')[0]`));await shot('e04-text');
  await clickSel('[data-epx=test]');log('TPL-TEST',await txt('#toast'));await key('Escape');
  // 알림함: 이메일로 간 알림 → 보낸 메일 보기
  await ev(`nPush('lfail',{tgt:'user/mallory',body:'mallory 로그인 5번 실패 → 30초 잠금 (10.20.9.77)'})`);
  const nid=await ev(`INB.find(n=>n.tgt==='user/mallory').id`);log('SENT-TO',await ev(`INB.find(n=>n.tgt==='user/mallory').ch.join(',')`));
  await ev(`goInbox('${nid}')`);await sleep(200);log('BTN',await ev(`[...document.querySelectorAll('#nbd [data-empv]')].map(b=>b.textContent).join()`));
  await clickSel('#nbd [data-empv]');log('FROM-INBOX',await subj()+' | '+await ev(`document.querySelector('.emh').textContent.includes('k9s web 알림')`));await shot('e05-from-inbox');await key('Escape');
  await clickSel('#themeBtn');await ev(`goAdmin('notify')`);await clickSel('[data-nttab=channels]');await clickSel('[data-empv=instant]');await shot('e06-dark');
  await sleep(2500);
}
