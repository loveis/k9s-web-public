// 알림함(벨·드롭다운·화면)과 알림 생성
import {$,ageS,esc,ic} from '../core/util.js';
import {AUD,CL,INB,INB_MAX,NT,nSentTo,quietNow,saveInb,saveUsers} from '../data/store.js';
import {NCH} from './defaults.js';
import {sim} from '../data/sim.js';
import {RES} from '../views/res.js';
import {S} from '../core/state.js';
import {toast} from '../views/modals.js';
import {jumpTo} from '../core/nav.js';
import {ACC,ago,envChip,fmtT,isAdm,perm,switchCluster} from '../auth/accounts.js';
import {goAdmin,renderAdmin,renderAdminRail} from '../admin/admin.js';
import {audCat,audLbl,audit} from '../admin/audit.js';
import {CH,NCAT,NSEV,NTO,condHtml,ruleForm,scoped} from './settings.js';
import {api} from '../data/api.js';
import {loadNotify,readAll,readOne,resolveOne,toggleMute,unreadOne} from './remote.js';
import {tgModel} from '/shared/tg-tpl.js';
export const NP={open:false,f:'all'};

S.nb={f:'all',st:'',sev:'',q:'',sel:null,tab:'list'};

/* 이 사용자가 이 알림을 받나 — 규칙의 받는 사람 + 클러스터 권한 + 개인 끄기 */
export function nVisible(n,u=ACC){
  if(!u)return false;if(!sim.fixture)return true; // 실제 서버는 보이는 알림만 내려 준다
  const r=NT.rules.find(x=>x.id===n.rule);if(!r)return false;
  const mt=(u.mute||{})[r.id];if(mt&&n.t>=mt&&n.sev!=='high'&&NT.pol.self)return false;
  if(r.to==='admin')return isAdm(u);if(r.to==='actor')return n.u===u.id;
  const c=CL.find(x=>x.id===n.cl);if(!c)return isAdm(u);
  return r.to==='edit'?perm(c,u)==='edit':!!perm(c,u);
}

export const myInb=()=>INB.filter(n=>nVisible(n));

export const isUnread=n=>!n.rd.includes(ACC?.id);

export const unreadN=()=>ACC?myInb().filter(isUnread).length:0;

/* 새 알림 넣기 — 공통 정책의 「묶기」 시간 안에 같은 규칙·같은 대상이면 횟수만 올린다 */
export function nPush(rid,o={}){
  if(!sim.fixture)return; // 실제 알림은 서버가 만든다 (P6)
  const r=NT.rules.find(x=>x.id===rid);if(!r||!r.on)return;
  if(scoped(r)&&o.cl&&r.scope!=='all'&&!r.scope.includes(o.cl))return;
  const g=NT.pol.grp*60000,ex=g&&INB.find(n=>n.rule===rid&&n.tgt===(o.tgt||'')&&n.cl===(o.cl||'')&&n.u===(o.u||'')&&n.st==='firing'&&Date.now()-n.t<g);
  let n=ex;
  if(ex){ex.cnt++;ex.t=Date.now();ex.body=o.body||ex.body}
  else{n={id:'n'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),t:Date.now(),f:Date.now(),rule:rid,sev:r.sev,cl:o.cl||'',tgt:o.tgt||'',ns:o.ns||'',title:r.name,body:o.body||r.ex,u:o.u||'',st:'firing',rt:null,cnt:1,rd:[],ch:nSentTo(r)};INB.unshift(n);if(INB.length>INB_MAX)INB.length=INB_MAX}
  saveInb();
  if(!ex&&nVisible(n)){
    const b=$('#bellBtn');if(b){b.classList.remove('ring');void b.offsetWidth;b.classList.add('ring')}
    if(document.hidden&&n.ch.includes('browser')&&typeof Notification!=='undefined'&&Notification.permission==='granted')new Notification(`[${NSEV[n.sev][0]}] ${n.title}`,{body:n.body});
  }
  nRefresh();
}

export function nResolve(rid,tgt,cl){if(!sim.fixture)return;INB.filter(n=>n.rule===rid&&n.tgt===tgt&&n.cl===cl&&n.st==='firing').forEach(n=>{n.st='resolved';n.rt=Date.now();if(NT.pol.resolve)n.rd=[]});saveInb();nRefresh()}

export function nRefresh(){renderBell();if(NP.open)renderNp();if(S.view==='admin'){if(S.adm.tab==='inbox')renderNb();renderAdminRail()}}

/* 감사 기록에서 보안 · 운영 · 내 작업 알림을 만든다 */
export function nFromAudit(e){
  if(!sim.fixture)return;
  const c=CL.find(x=>x.name===e.cl),cat=audCat(e.act);
  if(e.act==='locked')nPush('lfail',{tgt:'user/'+e.u,body:`${e.u} 로그인 5번 실패 → 30초 잠금 (${e.ip})`});
  if(cat==='res'&&e.res==='ok'&&c?.env==='prod')nPush('prodw',{cl:c.id,tgt:e.tgt,ns:e.ns,body:`${e.u} 가 ${c.name} 에서 ${e.tgt} ${audLbl(e.act)}${e.msg?' ('+e.msg+')':''}`});
  if((e.act==='decode'||e.act==='exec')&&c?.env==='prod')nPush('secret',{cl:c.id,tgt:e.tgt,ns:e.ns,body:e.act==='decode'?`${e.u} 가 ${e.tgt} 값을 열어 봄`:`${e.u} 가 운영 파드 ${e.tgt} 에서 셸 실행: ${e.msg}`});
  if(['user-grant','user-role','cluster-ro'].includes(e.act))nPush('perm',{tgt:(e.act==='cluster-ro'?'cluster/':'user/')+e.tgt,body:`${e.u} 가 ${e.tgt} ${audLbl(e.act)} — ${e.msg}`});
  if(e.res==='deny'&&cat==='res'){const r=NT.rules.find(x=>x.id==='deny'),k=AUD.filter(x=>x.u===e.u&&x.res==='deny'&&Date.now()-x.t<r.p.min*60000).length;
    if(k>r.p.n)nPush('deny',{tgt:'user/'+e.u,body:`${e.u} ${r.p.min}분 안에 ${k}번 거부 (${e.msg})`})}
  if(['restart','scale','trigger'].includes(e.act)&&e.res==='ok'){const u=e.u;setTimeout(()=>nPush('mine',{u,cl:c?.id,tgt:e.tgt,ns:e.ns,body:`${e.tgt} ${audLbl(e.act)} 완료${e.msg?' · '+e.msg:''}`}),4000)}
}

/* 상단 벨 */
export function renderBell(){
  const b=$('#bellBtn');if(!b)return;const n=unreadN();
  b.innerHTML=ic('bell')+(n?`<i class="nbd">${n>99?'99+':n}</i>`:'');b.title=n?`안 읽은 알림 ${n}개`:'알림';b.classList.toggle('on',NP.open);
}

export const dayLbl=t=>{const d=new Date(t),n=new Date(),y=new Date(Date.now()-864e5);return d.toDateString()===n.toDateString()?'오늘':d.toDateString()===y.toDateString()?'어제':d.toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'short'})};

export function niHtml(n,attr,sel){
  const c=CL.find(x=>x.id===n.cl);
  return `<div class="ni ${isUnread(n)?'un':''} ${sel?'on':''} ${n.st==='resolved'?'res':''}" ${attr}="${n.id}"><span class="sd ${NSEV[n.sev][1]}"></span><div class="nm">
    <div class="t"><b>${esc(n.title)}</b>${n.cnt>1?`<span class="chip">×${n.cnt}</span>`:''}${n.st==='resolved'?'<span class="chip ok">해결됨</span>':''}<small>${ago(n.t)}</small></div>
    <div class="b">${esc(n.body)}</div>
    <div class="mt">${c?`${envChip(c.env)}<span class="m">${esc(c.name)}</span>`:''}<span>${NCAT[NT.rules.find(r=>r.id===n.rule)?.cat]||''}</span></div></div></div>`;
}

export function withDays(L,f){let d='';return L.map(n=>{const k=dayLbl(n.t),h=k!==d?`<div class="nday">${k}</div>`:'';d=k;return h+f(n)}).join('')}

export function openNp(){NP.open=true;renderNp();renderBell()}

export function closeNp(){NP.open=false;$('#npw').innerHTML='';renderBell()}

export function renderNp(){
  const all=myInb(),L=(NP.f==='un'?all.filter(isUnread):all).slice(0,12),un=all.filter(isUnread).length,b=$('#bellBtn').getBoundingClientRect();
  $('#npw').innerHTML=`<div class="npop" id="npop" style="top:${b.bottom+8}px;right:${Math.max(8,innerWidth-b.right-60)}px"><div class="nph"><b>알림</b>
    <div class="seg sm"><button class="${NP.f==='all'?'on':''}" data-npf="all">전체</button><button class="${NP.f==='un'?'on':''}" data-npf="un">안 읽음 <em>${un}</em></button></div><span class="sp"></span><button class="lnkb" data-npx="readall" ${un?'':'disabled'}>모두 읽음</button></div>
    <div class="npl">${L.length?withDays(L,n=>niHtml(n,'data-npi')):`<div class="npe">${NP.f==='un'?'안 읽은 알림이 없습니다.':'받은 알림이 없습니다.'}</div>`}</div>
    <div class="npf"><button class="lnkb" data-npx="inbox">알림함 전체 보기 →</button>${isAdm()?`<button class="lnkb" data-npx="settings">${ic('bell','s')} 알림 설정</button>`:`<button class="lnkb" data-npx="mine">내 알림 받기 설정</button>`}</div></div>`;
}

export function markRead(n){if(isUnread(n)){n.rd.push(ACC.id);saveInb();readOne(n)}}

export const KV={pod:'pods',deployment:'deploy',statefulset:'sts',daemonset:'ds',job:'jobs',cronjob:'cronjobs',svc:'svc',service:'svc',ingress:'ing',configmap:'cm',secret:'secrets',pvc:'pvc',node:'nodes'};

export const nJumpable=n=>{const [k,name]=(n.tgt||'').split('/');return !!(KV[k]&&name)};

export async function nJump(n){
  const [k,name]=n.tgt.split('/'),v=KV[k],c=CL.find(x=>x.id===n.cl);
  if(c&&c.id!==S.cluster){if(!perm(c))return toast('이 클러스터에 접근 권한이 없습니다');if(c.status==='fail')return toast(`${c.name} 에 연결할 수 없습니다`);await switchCluster(c.id);if(S.cluster!==c.id)return}
  if(!sim.fixture)for(let i=0;i<25&&!RES[v].rows().some(r=>r.name===name);i++)await new Promise(r=>setTimeout(r,200)); // 클러스터를 바꾼 직후에는 WS 가 목록을 채울 때까지 기다린다
  if(!RES[v].rows().some(r=>r.name===name))return toast(`${n.tgt} 를 찾을 수 없습니다 — 이미 지워졌거나 이름이 바뀌었습니다`);
  closeNp();jumpTo(v,name,'describe');
}

export function goInbox(id,tab){S.nb={...S.nb,sel:id??S.nb.sel,tab:tab||'list'};goAdmin('inbox');if(tab==='mine'&&!sim.fixture&&!isAdm())loadNotify().then(()=>{if(S.nb.tab==='mine')renderAdmin()})}

/* 알림함 화면 */
export function nbRows(){const a=S.nb,q=a.q.trim().toLowerCase();
  return myInb().filter(n=>(a.f!=='un'||isUnread(n))&&(!a.st||n.st===a.st)&&(!a.sev||n.sev===a.sev)&&(!q||[n.title,n.body,n.tgt,n.ns,CL.find(c=>c.id===n.cl)?.name].join(' ').toLowerCase().includes(q)))}

export function admInbox(){
  const all=myInb(),a=S.nb,today=all.filter(n=>dayLbl(n.t)==='오늘').length;
  const kpi=[['안 읽음',all.filter(isUnread).length,'run'],['발생 중',all.filter(n=>n.st==='firing').length,'warn'],['높음 · 발생 중',all.filter(n=>n.st==='firing'&&n.sev==='high').length,'bad'],['오늘',today,''],['전체',all.length,'']]
    .map(([l,v,c])=>`<div class="kpi ${c}"><b>${v}</b><span>${l}</span></div>`).join('');
  const tabs=`<div class="seg" style="margin-bottom:14px"><button class="${a.tab==='list'?'on':''}" data-nbtab="list">알림</button><button class="${a.tab==='mine'?'on':''}" data-nbtab="mine">내 알림 받기 설정</button></div>`;
  return ['알림함','inbox',`${esc(ACC.name)} 님이 받은 알림입니다. 할당받은 클러스터와 규칙의 「받는 사람」에 맞는 것만 보입니다.`,
    `<button class="btn" data-nbx="readall">${ic('eye','s')}모두 읽음으로</button>${isAdm()?`<button class="btn" data-npx="settings">${ic('bell','s')}알림 설정</button>`:''}`,kpi,
    tabs+(a.tab==='mine'?nbMine():`<div class="afb">
      <div class="seg"><button class="${a.f==='all'?'on':''}" data-nbf="all">전체</button><button class="${a.f==='un'?'on':''}" data-nbf="un">안 읽음</button></div>
      <div class="seg"><button class="${!a.st?'on':''}" data-nbst="">모든 상태</button><button class="${a.st==='firing'?'on':''}" data-nbst="firing">발생 중</button><button class="${a.st==='resolved'?'on':''}" data-nbst="resolved">해결됨</button></div>
      <div class="seg"><button class="${!a.sev?'on':''}" data-nbsev="">모든 심각도</button>${Object.entries(NSEV).map(([k,[l]])=>`<button class="${a.sev===k?'on':''}" data-nbsev="${k}">${l}</button>`).join('')}</div>
      <label class="flt">${ic('search','s')}<input id="nbQ" placeholder="제목 · 내용 · 대상 · 클러스터" value="${esc(a.q)}" spellcheck="false"></label></div>
      <div class="ibx"><div class="ibl" id="nbl"></div><div class="ibd" id="nbd"></div></div>`)];
}

export function renderNb(){
  if(!$('#nbl'))return;const L=nbRows(),a=S.nb;
  if(a.sel&&!L.some(n=>n.id===a.sel))a.sel=null;
  $('#nbl').innerHTML=L.length?withDays(L.slice(0,150),n=>niHtml(n,'data-nid',n.id===a.sel)):'<div class="npe">조건에 맞는 알림이 없습니다.</div>';
  const n=INB.find(x=>x.id===a.sel);
  $('#nbd').innerHTML=n?nbDetail(n):`<div class="acard npe">왼쪽에서 알림을 고르면 자세한 내용이 보입니다.</div>`;
}

export const tgBubble=(sev,title,body,clName,ns,res)=>{const t=tgModel({sev,state:res?'resolved':'firing',title,body,cluster:clName,ns});return `<div class="tgm"><div class="tgh"><span class="tga">${ic('send','s')}</span><b>${esc(NT.ch.telegram.bot||'k9s web 알림 봇')}</b><small>봇 · ${esc(NT.ch.telegram.chat||'chat')}</small></div>
  <div class="tgb"><b><span class="tgd ${res?'ok':NSEV[sev][1]}"></span>${esc(t.head)}</b>${t.sub?`<br><span>${esc(t.sub)}</span>`:''}<br><code>${esc(t.body)}</code><div class="tgk">${esc(t.linkText)}</div></div></div>`};

export function nbDetail(n){
  const r=NT.rules.find(x=>x.id===n.rule),c=CL.find(x=>x.id===n.cl),mt=(ACC.mute||{})[r.id];
  const canMute=!isAdm()&&NT.pol.self&&n.sev!=='high';
  return `<div class="acard"><div class="nh2" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="chip ${NSEV[n.sev][1]}">${NSEV[n.sev][0]}</span>${n.st==='resolved'?'<span class="chip ok">해결됨</span>':'<span class="chip run">발생 중</span>'}${n.cnt>1?`<span class="chip">${n.cnt}번 묶임</span>`:''}</div>
    <h3 style="margin-top:10px">${esc(n.title)}</h3><p class="m" style="color:var(--ink2)">${esc(n.body)}</p>
    <div class="kv"><b>규칙</b><span>${esc(r.name)}<br><small style="color:var(--mut)">${condHtml(r)}</small></span></div>
    ${c?`<div class="kv"><b>클러스터</b><span>${envChip(c.env)} <span class="m">${esc(c.name)}</span>${n.ns?` · ns <span class="m">${esc(n.ns)}</span>`:''}</span></div>`:''}
    ${n.tgt?`<div class="kv"><b>대상</b><span class="m">${esc(n.tgt)}</span></div>`:''}
    <div class="kv"><b>처음 발생</b><span>${fmtT(n.f)}</span></div>${n.cnt>1?`<div class="kv"><b>마지막</b><span>${fmtT(n.t)} · ${n.cnt}번</span></div>`:''}
    ${n.st==='resolved'?`<div class="kv"><b>해결</b><span>${fmtT(n.rt)} · ${ageS((n.rt-n.f)/60000)} 걸림</span></div>`:''}
    <div class="kv"><b>받는 사람</b><span>${NTO[r.to]}</span></div>
    <div class="kv"><b>보낸 곳</b><span>${n.ch.map(k=>`<span class="chip ${k==='app'?'':'run'}">${NCH.find(x=>x[0]===k)?.[1]||k}</span>`).join(' ')}${n.ch.length===1&&quietNow()?' <small style="color:var(--mut)">조용한 시간</small>':''}</span></div>
    ${n.ch.includes('telegram')?`<div class="fsec">Telegram 으로 보낸 메시지</div>${tgBubble(n.sev,n.title,n.body,c?.name,n.ns,n.st==='resolved')}`:''}
    <div class="nca" style="justify-content:flex-start;flex-wrap:wrap">
      ${nJumpable(n)?`<button class="btn s p" data-nbx="jump">${ic('arrow','s')}리소스로 이동</button>`:''}
      <button class="btn s" data-nbx="unread">${ic('eye','s')}안 읽음으로</button>
      ${isAdm()&&n.st==='firing'?`<button class="btn s" data-nbx="resolve">${ic('shield','s')}해결로 표시</button>`:''}
      ${n.ch.includes('email')?`<button class="btn s" data-empv="${NT.ch.email.digest&&n.sev!=='high'?'digest':n.st==='resolved'?'resolved':'instant'}" ${NT.ch.email.digest&&n.sev!=='high'?'':`data-empn="${n.id}"`}>${ic('file','s')}${NT.ch.email.digest&&n.sev!=='high'?'하루 요약 메일 보기':'보낸 메일 보기'}</button>`:''}
      ${isAdm()?`<button class="btn s" data-nbx="rule">${ic('edit','s')}규칙 편집</button>`:''}
      ${canMute?`<button class="btn s" data-nbx="mute">${ic('out','s')}${mt?'이 알림 다시 받기':'이 알림 그만 받기'}</button>`:''}</div></div>`;
}

/* 내 알림 받기 설정 — 일반 사용자가 낮음·보통 규칙을 끈다 */
export function nbMine(){
  const u=ACC,mine=NT.rules.filter(r=>isAdm(u)||!['admin'].includes(r.to));
  return `<div class="acard" style="max-width:820px"><h3>내 알림 받기 설정</h3><p>${!NT.pol.self&&!isAdm()?'관리자가 개인 설정을 막아 두었습니다. 모든 알림을 그대로 받습니다.':isAdm()?'관리자는 규칙 자체를 켜고 끕니다. 여기서는 내가 받을 알림만 고릅니다.':'낮음 · 보통 알림은 끌 수 있습니다. 높음은 운영 안전 때문에 끌 수 없습니다.'}</p>
    ${Object.entries(NCAT).map(([cat,cl])=>{const L=mine.filter(r=>r.cat===cat);return L.length?`<div class="fsec">${cl}</div>${L.map(r=>{const off=!!(u.mute||{})[r.id],lock=!r.on||r.sev==='high'||(!NT.pol.self&&!isAdm());
      return `<div class="pline"><button class="sw ${!off&&r.on?'on':''}" ${lock?'disabled style="opacity:.45;cursor:not-allowed"':`data-mute="${r.id}"`}></button><b style="font-weight:600">${esc(r.name)}</b><span class="chip ${NSEV[r.sev][1]}">${NSEV[r.sev][0]}</span><small style="color:var(--mut);margin-left:auto">${!r.on?'관리자가 끈 규칙':r.sev==='high'?'끌 수 없음':off?'받지 않음':''}</small></div>`}).join('')}`:''}).join('')}</div>`;
}

export function inboxClick(t,d){
  if(t.id==='bellBtn'){NP.open?closeNp():openNp();return true}
  if(d.npf){NP.f=d.npf;renderNp();return true}
  if(d.npi){const n=INB.find(x=>x.id===d.npi);markRead(n);if(nJumpable(n))nJump(n);else{closeNp();goInbox(n.id)}nRefresh();return true}
  if((d.npx==='readall'||d.nbx==='readall')&&!sim.fixture){readAll();return true}
  if(d.npx==='readall'||d.nbx==='readall'){myInb().forEach(markRead);nRefresh();toast('알림을 모두 읽음으로 바꿨습니다');return true}
  if(d.npx==='inbox'){closeNp();goInbox(null);return true}
  if(d.npx==='settings'){closeNp();goAdmin('notify');return true}
  if(d.npx==='mine'){closeNp();goInbox(null,'mine');return true}
  if(d.nid){const n=INB.find(x=>x.id===d.nid);S.nb.sel=n.id;markRead(n);nRefresh();return true}
  if(d.nbtab){S.nb.tab=d.nbtab;renderAdmin();if(d.nbtab==='mine'&&!sim.fixture&&!isAdm())loadNotify().then(()=>{if(S.nb.tab==='mine')renderAdmin()});return true}
  if(d.nbf){S.nb.f=d.nbf;renderNb();renderAdmin();return true}
  if(d.nbst!==undefined){S.nb.st=d.nbst;renderAdmin();return true}
  if(d.nbsev!==undefined){S.nb.sev=d.nbsev;renderAdmin();return true}
  const n=INB.find(x=>x.id===S.nb.sel);
  if(d.nbx==='jump'&&n){nJump(n);return true}
  if(d.nbx==='unread'&&n&&!sim.fixture){unreadOne(n);return true}
  if(d.nbx==='unread'&&n){n.rd=n.rd.filter(x=>x!==ACC.id);saveInb();nRefresh();return true}
  if(d.nbx==='resolve'&&n&&!sim.fixture){resolveOne(n);return true}
  if(d.nbx==='resolve'&&n){n.st='resolved';n.rt=Date.now();saveInb();audit('notify-resolve',n.title,{cl:'',msg:n.tgt});nRefresh();toast('해결로 표시했습니다');return true}
  if(d.nbx==='rule'&&n){goAdmin('notify');ruleForm(n.rule);return true}
  if(d.nbx==='mute'&&n&&!sim.fixture){toggleMute(n.rule,n.title).then(()=>renderAdmin());return true}
  if(d.nbx==='mute'&&n){const m=ACC.mute=ACC.mute||{};if(m[n.rule])delete m[n.rule];else m[n.rule]=Date.now();saveUsers();nRefresh();toast(m[n.rule]?`「${n.title}」 알림을 이제 받지 않습니다`:`「${n.title}」 알림을 다시 받습니다`);return true}
  if(d.mute&&!sim.fixture){toggleMute(d.mute,NT.rules.find(r=>r.id===d.mute)?.name).then(()=>renderAdmin());return true}
  if(d.mute){const m=ACC.mute=ACC.mute||{};if(m[d.mute])delete m[d.mute];else m[d.mute]=Date.now();saveUsers();renderAdmin();return true}
  return false;
}

/* 텔레그램 봇 확인 (getMe) */
export async function tgCheck(){
  if(!sim.fixture){
    const e=$('#cfe-telegram-token');e.textContent='';toast('봇 확인 중… (getMe)');
    const r=await api.notify.getMe(CH.telegram.token||'');
    if(r.status!==200){e.textContent=r.json.fields?.token||r.json.message||'봇을 확인하지 못했습니다.';return toast('봇을 확인하지 못했습니다')}
    CH.telegram.bot=r.json.bot;if(!(CH.telegram.token||'').trim())NT.ch.telegram.bot=r.json.bot;
    if(S.view==='admin'&&S.adm.tab==='notify')renderAdmin();return toast('봇 확인됨 · '+r.json.bot);
  }
  if(!/^\d{6,12}:[A-Za-z0-9_-]{30,40}$/.test(CH.telegram.token||'')){$('#cfe-telegram-token').textContent='BotFather 가 준 「숫자:영문」 형식의 토큰을 넣으세요.';return}
  $('#cfe-telegram-token').textContent='';toast('봇 확인 중… (getMe)');
  setTimeout(()=>{CH.telegram.bot='@acme_k9s_alert_bot';if(S.view==='admin'&&S.adm.tab==='notify')renderAdmin();toast('봇 확인됨 · @acme_k9s_alert_bot')},700);
}
