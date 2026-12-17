// 시나리오 `notify` — 알림 규칙·채널·공통 정책 (디자인 프로토타입과 web 에 같은 순서로 실행해 스크린샷을 비교한다)
export default async function run(h) {
  const { ev, key, ctrl, shot, sleep, clickSel, setv, txt, menuT, menu, rclick, pick, chg, log, logout_ } = h;
  const login = h.login;
  const rows=()=>ev(`document.querySelectorAll('.ntb tbody tr').length`);
  const nt=js=>ev(`(()=>{return ${js}})()`);
  await login();
  await clickSel('#userBtn');log('MENU',await menuT());await pick('알림 설정');await sleep(200);
  log('KPI',await ev(`[...document.querySelectorAll('.kpi')].map(k=>k.textContent).join(' | ')`));log('ROWS',await rows());await shot('n01-rules');
  await clickSel('[data-ntr=cpu]');log('CPU-ON',await nt(`NT.rules.find(r=>r.id==='cpu').on`));
  await clickSel('[data-ntcat=sec]');log('SEC-ROWS',await rows());await clickSel('[data-ntcat=""]');
  await clickSel('[data-nte=crash]');await setv('[data-rp=n]','0');await clickSel('[data-rx=save]');log('PARAM-ERR',await txt('#rfErr'));
  await setv('[data-rp=n]','5');await clickSel('[data-rsev=mid]');await clickSel('[data-rscope=pick]');
  log('SCOPE-DEFAULT',await ev(`RF.scope.join(',')`));await clickSel('[data-rcl=c1]');await clickSel('[data-rx=save]');log('EMPTY-SCOPE-BLOCKED',await ev(`!!document.querySelector('#ovl .mdl')`)+' '+await txt('#toast'));
  await clickSel('[data-rcl=c2]');await clickSel('[data-rch=slack]');await clickSel('[data-rch=slack]');
  log('BROWSER-LOCKED',await ev(`!document.querySelector('[data-rch=browser]')`));await shot('n02-rule-form');
  await clickSel('[data-rx=save]');log('CRASH',await nt(`JSON.stringify((({p,sev,scope,ch})=>({p,sev,scope,ch}))(NT.rules.find(r=>r.id==='crash')))`));
  log('CRASH-ROW',await ev(`[...document.querySelectorAll('.ntb tbody tr')][0].textContent.replace(/\\s+/g,' ').trim()`));
  // 채널
  await clickSel('[data-nttab=channels]');await shot('n03-channels');
  await setv('[data-cf="slack|url"]','http://wrong');log('SLACK-DIRTY',await ev(`!document.querySelector('[data-ncx="save|slack"]').disabled`));
  await clickSel('[data-ncx="save|slack"]');log('SLACK-ERR',await txt('#cfe-slack-url'));
  await setv('[data-cf="slack|url"]','https://hooks.slack.com/services/T0ACME/B07K9S/9fK2mQx7Lr');log('SLACK-CLEAN',await ev(`document.querySelector('[data-ncx="save|slack"]').disabled`));
  await clickSel('[data-nchon=webhook]');await clickSel('[data-ncx="save|webhook"]');log('WH-ERR',await txt('#cfe-webhook-url'));
  await setv('[data-cf="webhook|url"]','https://alert-gw.acme.local/k9s');await clickSel('[data-ncx="save|webhook"]');log('WH-SAVED',await nt(`NT.ch.webhook.on+' '+NT.ch.webhook.url`));
  await clickSel('[data-nchon=email]');await setv('[data-cf="email|to"]','oncall@acme.local, nope');await clickSel('[data-ncx="save|email"]');log('EMAIL-ERR',await txt('#cfe-email-to'));
  await clickSel('[data-ncx="test|slack"]');await sleep(1100);log('SLACK-TEST',await txt('#toast'));
  await clickSel('[data-nttab=rules]');log('WH-ICONS-ON',await ev(`document.querySelectorAll('.nchs span.na').length`));
  // 공통 정책
  await clickSel('[data-nttab=policy]');await setv('[data-pp=grp]','0');log('TL-GRP0',await ev(`document.querySelector('#ntTl').textContent.includes('4건 따로')`));
  await setv('[data-pp=re]','90');log('TL-RE90',await ev(`[...document.querySelectorAll('#ntTl .kv')][2].textContent.trim().replace(/\\s+/g,' ')`));
  await setv('[data-pp=grp]','500');await clickSel('[data-polx=save]');log('POL-ERR',await txt('#ppErr'));
  await setv('[data-pp=grp]','15');await clickSel('[data-ppt=qhigh]');log('TL-QUIET',await ev(`[...document.querySelectorAll('#ntTl .kv')][2].textContent.trim().replace(/\\s+/g,' ')`));
  await shot('n04-policy');await clickSel('[data-polx=save]');log('POL',await nt(`JSON.stringify(NT.pol)`));
  await clickSel('[data-nttest]');log('TEST-ALL',await txt('#toast'));
  await ev(`goAudit({cat:'admin'})`);log('AUDIT',await ev(`[...document.querySelectorAll('#audT tr.ar')].slice(0,6).map(r=>r.children[3].textContent+' '+r.children[4].textContent+' '+r.children[7].textContent).join(' / ')`));
  await clickSel('#themeBtn');await ev(`goAdmin('notify')`);await clickSel('[data-nttab=channels]');await shot('n05-channels-dark');await clickSel('[data-nttab=rules]');await clickSel('[data-nte=lfail]');await shot('n06-rule-dark');await key('Escape');
  await logout_();await login('kim.dev','dev12345!');await ev(`goAdmin('notify')`);log('NONADMIN',await ev(`S.adm.tab`));
  await sleep(2500);
}
