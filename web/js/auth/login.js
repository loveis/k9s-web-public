// 로그인 화면과 사용자 메뉴
import {$,esc,ic} from '../core/util.js';
import {CL,NT,USERS,replaceClusters,replaceUsers} from '../data/store.js';
import {api} from '../data/api.js';
import {sim} from '../data/sim.js';
import {prefs} from '../data/prefs.js';
import {stop as stopLive} from '../data/ws.js';
import {beginLive} from '../data/live.js';
import {S} from '../core/state.js';
import {closeDrawer} from '../views/drawer.js';
import {closeModal,help,toast,toggleTheme} from '../views/modals.js';
import {refreshAll} from '../core/nav.js';
import {closeCtx,menuRender} from '../views/ctxmenu.js';
import {ACC,fmtT,isAdm,myCl,perm,pickCl,selectCluster,set_ACC,set_AUTH} from './accounts.js';
import {goAdmin} from '../admin/admin.js';
import {goAudit} from '../admin/audit.js';
import {closeNp,goInbox,unreadN} from '../notify/inbox.js';
/* ───────── 로그인 ───────── */
export let LG={fail:0,until:0,err:'',id:'',keep:false};

export function renderLogin(){
  const lock=LG.until>Date.now(),left=Math.ceil((LG.until-Date.now())/1000),dark=document.documentElement.dataset.theme==='dark';
  const pr=[['api-gateway-swndm…','Running','ok','31%'],['agent-runtime-gvm6…','CrashLoopBackOff','bad','0%'],['opensearch-0','Running','ok','45%'],['risk-engine-gd42…','Pending','warn','—']];
  $('#login').innerHTML=`<div class="lgw">
  <section class="lgs">
    <div class="brand"><span class="mk">k9</span>k9s<i>web</i></div>
    <div class="lgsc">
      <h2>쿠버네티스 클러스터를<br>브라우저에서 관리합니다</h2>
      <p>터미널의 K9s 를 웹으로 옮겼습니다. 키보드로도, 마우스로도 같은 일을 할 수 있습니다.</p>
      <ul class="lgf"><li><span>${ic('cube','s')}</span>실시간 리소스 표 · 로그 · 셸</li><li><span>${ic('tree','s')}</span>XRay 로 리소스 관계를 한눈에</li><li><span>${ic('server','s')}</span>여러 클러스터를 한곳에서, 운영은 읽기 전용으로</li></ul>
      <div class="lgp"><div class="h"><span class="dot run"></span><b>:pods</b> acme-prod-cluster</div>${pr.map(([n,st,c,p])=>`<div class="r ${c==='bad'?'b':''}"><span>${n}</span><span><span class="chip ${c}">${st}</span></span><span>${p}</span></div>`).join('')}</div>
    </div>
    <small>${sim.fixture?'k9s-web design v1 · 프로토타입 — 실제 서버와 연결되지 않습니다':'k9s web'}</small>
  </section>
  <section class="lgm"><button class="thm lgt" id="themeBtn2" title="테마 전환">${ic(dark?'sun':'moon')}</button>
    <form class="lgc" id="lgForm" novalidate>
      <h1>로그인</h1><p class="sub">관리자에게 받은 계정으로 들어갑니다.</p>
      ${LG.err?`<div class="lgerr">${ic('bell','s')}<span>${LG.err}</span></div>`:''}
      <label class="fl"><span>아이디</span><input class="fi ${LG.err&&!LG.id?'err':''}" id="lgId" autocomplete="username" value="${esc(LG.id)}" ${lock?'disabled':''} spellcheck="false"></label>
      <label class="fl"><span>비밀번호</span><div class="ipw"><input class="fi" id="lgPw" type="password" autocomplete="current-password" ${lock?'disabled':''}><button type="button" class="eye" data-eye="lgPw" title="비밀번호 보기">${ic('eye','s')}</button></div><div class="caps" id="caps"></div></label>
      <div class="lgrow"><label class="cb ${LG.keep?'on':''}" data-keep><span class="ck">${LG.keep?'✓':''}</span>로그인 상태 유지</label><a class="lnk" data-forgot>비밀번호를 잊었나요?</a></div>
      <button class="btn p full" type="submit" ${lock?'disabled':''}>${lock?`${left}초 후 다시 시도할 수 있습니다`:'로그인'}</button>
      ${sim.demoAccounts?`<div class="lgh">${ic('key','s')}<span>프로토타입 계정 (누르면 채워짐) — ${sim.demoAccounts.map(([id,pw,r])=>{const u=USERS.find(x=>x.id===id);return u?`${r} <button type="button" class="dm" data-demo="${id}">${id} / ${u.pw===pw?pw:'(바꾼 비밀번호)'}</button>`:''}).join(' ')}</span></div>`:''}
    </form>
  </section></div>`;
  if(lock)setTimeout(()=>{if($('#login').firstChild){if(LG.until<=Date.now())LG.err='';renderLogin()}},1000);
  else setTimeout(()=>(LG.id?$('#lgPw'):$('#lgId'))?.focus(),0);
}

/** 서버가 알려 준 /api/me 응답을 화면의 사용자 객체로 바꿔 싣고, 클러스터(관리자는 사용자도) 목록을 받아 온다 */
export async function enterApp(me,fresh){
  set_ACC({id:me.id,name:me.name,email:me.email,role:me.role,tmp:me.tmp,pwAt:me.pwAt,last:me.lastLoginAt,prev:me.prevLoginAt,g:me.grants||{},pns:me.protectedNs||[],on:true,initPw:!!me.initPw,mute:Array.isArray(me.mute)?{}:(me.mute||{})});
  set_AUTH({id:me.id,keep:!!me.keep});
  if(!forcedPw())await loadLists();
  const c=CL.find(x=>x.def),last=prefs.get('cur',null);
  if(!fresh&&CL.some(x=>x.id===last&&x.status!=='fail'&&perm(x)))selectCluster(last);
  else if(c&&c.status!=='fail'&&perm(c))selectCluster(c.id);
  pickCl();if(S.view==='admin'&&!forcedPw())S.view='pulses';
  beginLive();
}

/** 클러스터 목록과 (관리자만) 사용자 목록을 서버에서 다시 받는다 */
export async function loadLists(){
  const c=await api.clusters.list();if(c.status===200)replaceClusters(c.json.clusters);
  if(isAdm()){const u=await api.users.list();if(u.status===200)replaceUsers(u.json.users)}
}

/** 임시 비밀번호로 들어온 사용자는 비밀번호를 바꾸기 전까지 다른 화면을 쓸 수 없다 (실제 서버. 프로토타입은 안내만 한다) */
export const forcedPw=()=>!sim.fixture&&!!ACC?.tmp;

/** 새로고침했을 때 서버 세션이 살아 있으면 곧바로 앱으로 들어간다 */
export async function bootSession(){
  const r=await api.me();
  if(r.status!==200){renderLogin();return}
  await enterApp(r.json,false);
  refreshAll();
  if(forcedPw())goAdmin('password');
}

export async function doLogin(){
  if(LG.until>Date.now())return;
  const id=$('#lgId').value.trim(),pw=$('#lgPw').value;LG.id=id;
  if(!id||!pw){LG.err='아이디와 비밀번호를 모두 입력하세요.';return renderLogin()}
  const r=await api.login(id,pw,LG.keep);
  if(r.status!==200){
    LG.err=r.json.message||'로그인하지 못했습니다. 잠시 뒤 다시 시도하세요.';
    if(r.json.error==='locked'){LG.fail=0;LG.until=Date.now()+(r.json.left||30)*1000}
    return renderLogin();
  }
  const me=await api.me();
  if(me.status!==200){LG.err='로그인 정보를 불러오지 못했습니다.';return renderLogin()}
  await enterApp({...me.json,keep:LG.keep},true);
  LG={fail:0,until:0,err:'',id:'',keep:false};$('#login').innerHTML='';
  refreshAll();
  if(forcedPw())goAdmin('password');
  toast(ACC.tmp?'임시 비밀번호를 쓰고 있습니다 — '+(forcedPw()?'새 비밀번호를 정해야 다른 화면을 쓸 수 있습니다':'오른쪽 위 계정 메뉴에서 바꾸세요'):`환영합니다, ${ACC.name}`);
}

export async function logout(){
  await api.logout();
  stopLive();set_AUTH(null);set_ACC(null);if(S.view==='admin')S.view='pulses';
  closeCtx();closeNp();closeModal();if(S.dr)closeDrawer();renderLogin();
}

export function userMenu(t){
  const r=t.getBoundingClientRect();
  menuRender(`<span class="av ${ACC.role}">${esc(ACC.id[0].toUpperCase())}</span><div><b>${esc(ACC.id)}</b><small>${esc(ACC.name)} · ${isAdm()?'관리자':'일반 사용자'} · 마지막 로그인 ${fmtT(ACC.last)}</small></div>`,[
    ...(isAdm()?[{g:'관리자 설정',lbl:'클러스터 관리',ic:'server',fn:()=>goAdmin('clusters'),sub:`${CL.length}개`},
    {g:'관리자 설정',lbl:'사용자 관리',ic:'users',fn:()=>goAdmin('users'),sub:`${USERS.length}명`},
    {g:'관리자 설정',lbl:'감사 로그',ic:'audit',fn:()=>goAudit({})},
    {g:'관리자 설정',lbl:'알림 설정',ic:'bell',fn:()=>goAdmin('notify'),sub:`규칙 ${NT.rules.filter(r=>r.on).length}개`}]:[]),
    {g:'내 계정',lbl:'알림함',ic:'inbox',fn:()=>goInbox(null),sub:unreadN()?`안 읽음 ${unreadN()}`:''},
    {g:'내 계정',lbl:'비밀번호 변경',ic:'key',fn:()=>goAdmin('password'),sub:ACC.tmp?'임시 비밀번호':''},
    {g:'내 계정',lbl:'계정 정보 · 내 권한',ic:'user',fn:()=>goAdmin('account'),sub:isAdm()?'':`클러스터 ${myCl().length}개`},
    {g:'화면',lbl:document.documentElement.dataset.theme==='dark'?'라이트 테마':'다크 테마',k:'Shift+T',ic:'moon',fn:toggleTheme},
    {g:'화면',lbl:'단축키 보기',k:'?',ic:'term',fn:help},
    {g:'세션',lbl:'로그아웃',ic:'out',fn:logout,dg:1}],r.right,r.bottom+6,true);
}
