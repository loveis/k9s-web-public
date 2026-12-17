// 이메일 알림 템플릿 미리보기
import {$,H,ageS,esc,ic} from '../core/util.js';
import {CL,INB,NT,PODS,USERS} from '../data/store.js';
import {sim} from '../data/sim.js';
import {S} from '../core/state.js';
import {fmtT} from '../auth/accounts.js';
import {modal,toast,toggleTheme} from '../views/modals.js';
import {go} from '../core/nav.js';
import {LG,doLogin,forcedPw,logout,userMenu} from '../auth/login.js';
import {F,PW,SAMPLE_KC,clDeleteGo,clForm,clMenu,clSave,clTest,clValidate,doPw,goAdmin,renderAdmin,renderAdminRail,renderClForm,set_PW,testCluster} from '../admin/admin.js';
import {usersClick} from '../admin/users.js';
import {audit,auditClick} from '../admin/audit.js';
import {CH,NSEV,NTO,notifyClick} from './settings.js';
import {inboxClick,nJumpable} from './inbox.js';
import {api} from '../data/api.js';
import {emDigest as emDig,emHtml as sHtml,emModel as sModel,emText as sText} from '/shared/email-tpl.js';
import {chBody,emMsg} from './pure.js';
/* ───────── 이메일 알림 템플릿 미리보기 (즉시 · 해결됨 · 하루 요약, HTML / 텍스트) ───────── */
export let EPV={kind:'instant',n:null,fmt:'html'};

export const SEVC={high:'bad',mid:'warn',low:'wait'};

export const emCfg=()=>S.view==='admin'&&S.adm.tab==='notify'&&CH?CH.email:NT.ch.email;

export function emailPv(kind,nid){EPV={kind,n:nid?INB.find(x=>x.id===nid):null,fmt:'html'};renderEpv()}

export function emSample(){
  const n=EPV.n;let s;
  if(n)s={...n};
  else if(sim.fixture){const cr=PODS.find(p=>p.status==='CrashLoopBackOff');
    s={sev:'high',title:'파드 재시작 반복',rule:'crash',cl:'c2',ns:'acme-dev',tgt:'pod/'+(cr?.name||'agent-runtime-gvm6rh64p9-bmmgq'),body:`pod/${cr?.name||'agent-runtime-gvm6rh64p9-bmmgq'} CrashLoopBackOff · 10분 안에 5번 재시작`,f:Date.now()-21*60000,t:Date.now(),cnt:5,st:'firing'}}
  else{const cr=PODS.find(p=>p.status==='CrashLoopBackOff'),nm='pod/'+(cr?.name||'sample-pod');
    s={sev:'high',title:'파드 재시작 반복',rule:'crash',cl:(CL.find(c=>c.id===S.cluster)||CL[0])?.id||'',ns:cr?.ns||'default',tgt:nm,body:`${nm} CrashLoopBackOff · 10분 안에 5번 재시작`,f:Date.now()-21*60000,t:Date.now(),cnt:5,st:'firing'}}
  if(EPV.kind==='resolved'&&s.st!=='resolved'){s.st='resolved';s.rt=Date.now()}
  return s;
}

/** 서버가 보내는 것과 같은 shared/email-tpl.js 로 메일 모델을 만든다 (초안 설정을 그대로 반영) */
export const emModel=()=>sim.fixture?lgModel():realModel();

function realModel(){
  const E=emCfg(),k=EPV.kind,o=location.origin,rule=n=>NT.rules.find(x=>x.id===n.rule)||null,cl=n=>CL.find(x=>x.id===n.cl)||null;
  const base={kind:k,cfg:E,userEmails:USERS.filter(u=>u.on&&u.email).map(u=>u.email),now:Date.now()};
  if(k==='digest'){
    const items=emDig(INB.map(n=>({sev:n.sev,t:n.t,title:n.title,body:n.body,cnt:n.cnt,state:n.st,cluster:cl(n)?.name||'',clusterEnv:cl(n)?.env||''})),base.now);
    return sModel({...base,items,ctx:{pol:NT.pol,host:location.hostname||'k9s.acme.local',base:o}});
  }
  const n=emSample(),r=rule(n);
  return sModel({...base,msg:emMsg(n,cl(n),r,o),ctx:{pol:NT.pol,toLabel:r?NTO[r.to]:'',host:location.hostname||'k9s.acme.local',base:o}});
}

export const emHtml=m=>sim.fixture?lgHtml(m):sHtml(m);

export const emText=m=>sim.fixture?lgText(m):sText(m);

/* 프로토타입(fixture) 전용: 디자인 원본의 메일 모델·HTML·텍스트. 실제 서버 모드는 shared/email-tpl.js 를 쓴다 */
function lgDigest(){
  const L=INB.filter(n=>n.sev!=='high'&&Date.now()-n.t<24*H).slice(0,10);
  return L.length?L:INB.filter(n=>n.sev!=='high').slice(0,6);
}

function lgModel(){
  const E=emCfg(),k=EPV.kind,from=`${E.fromName||'k9s web 알림'} <${E.from||'k9s-alerts@example.com'}>`;
  const to=(E.to||'').split(',').map(x=>x.trim()).filter(Boolean),rcpt=(E.user?USERS.filter(u=>u.on&&u.email).map(u=>u.email):[]).concat(to);
  const toTxt=rcpt.length?rcpt[0]+(rcpt.length>1?` 외 ${rcpt.length-1}명`:''):'(받는 사람 없음)';
  if(k==='digest'){const L=lgDigest(),c=s=>L.filter(n=>n.sev===s).length,d=new Date().toLocaleDateString('ko-KR',{month:'long',day:'numeric'});
    return {from,toTxt,subj:`[k9s] 하루 요약 — ${d} · 보통 ${c('mid')}건 · 낮음 ${c('low')}건`,L};}
  const n=emSample(),c=CL.find(x=>x.id===n.cl),res=n.st==='resolved';
  return {from,toTxt,n,c,res,subj:`[k9s] ${res?'[해결됨]':`[${NSEV[n.sev][0]}]`} ${n.title}${c?' — '+c.name:''}`};
}

function lgHtml(m){
  const foot=r=>`<div class="ft">이 메일은 ${r?`「${esc(r.name)}」 규칙에 따라 <b>${NTO[r.to]}</b>에게`:'하루 요약 설정에 따라'} 보냈습니다.${!NT.pol.quiet?'':NT.pol.qhigh?` 조용한 시간(${NT.pol.qf}–${NT.pol.qt})에는 높음만 보내고 나머지는 아침에 모아 보냅니다.`:` 조용한 시간(${NT.pol.qf}–${NT.pol.qt})에는 메일을 보내지 않고 모아 둡니다.`}<br>
    ${NT.pol.self?'<u>이 알림 그만 받기</u> · ':''}<u>알림함 열기</u> · k9s web · ${esc(location.hostname||'k9s.acme.local')}</div>`;
  if(EPV.kind==='digest')return `<div class="emb"><div class="band run"></div><div class="in"><div class="lg"><i>k9</i>k9s web</div>
    <h2>지난 24시간 알림 요약</h2><p style="margin:0;color:#475467">높음 알림은 그때그때 따로 보냈고, 여기에는 보통 · 낮음만 모았습니다.</p>
    ${[...new Set(m.L.map(n=>n.cl))].map(cid=>{const c=CL.find(x=>x.id===cid);return `<h4>${c?esc(c.name)+' · '+c.env.toUpperCase():'클러스터 밖'}</h4>${m.L.filter(n=>n.cl===cid).map(n=>`<div class="dg"><i class="band ${SEVC[n.sev]}"></i><div><b>${esc(n.title)}</b>${n.cnt>1?` <span class="pill wait">×${n.cnt}</span>`:''}${n.st==='resolved'?' <span class="pill ok">해결됨</span>':''}<br><span style="font:12px Consolas,monospace;color:#475467">${esc(n.body)}</span></div><span class="dt">${new Date(n.t).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false})}</span></div>`).join('')}`}).join('')}
    <p style="margin:18px 0 0"><span class="cta">알림함 열기</span></p></div>${foot(null)}</div>`;
  const {n,c,res}=m,r=NT.rules.find(x=>x.id===n.rule);
  return `<div class="emb"><div class="band ${res?'ok':SEVC[n.sev]}"></div><div class="in"><div class="lg"><i>k9</i>k9s web</div>
    <p style="margin:14px 0 0"><span class="pill ${res?'ok':SEVC[n.sev]}">${res?'해결됨':NSEV[n.sev][0]}</span>${n.cnt>1?` <span class="pill wait">${n.cnt}번 묶임</span>`:''}</p>
    <h2>${res?'해결됨 — ':''}${esc(n.title)}</h2>
    <pre>${esc(n.body)}</pre>
    <table>${c?`<tr><td>클러스터</td><td><b>${esc(c.name)}</b> · ${c.env.toUpperCase()}</td></tr>`:''}${n.ns?`<tr><td>네임스페이스</td><td>${esc(n.ns)}</td></tr>`:''}${n.tgt?`<tr><td>대상</td><td style="font-family:Consolas,monospace">${esc(n.tgt)}</td></tr>`:''}
      <tr><td>처음 발생</td><td>${fmtT(n.f)}</td></tr>${n.cnt>1?`<tr><td>마지막</td><td>${fmtT(n.t)} · ${n.cnt}번</td></tr>`:''}${res?`<tr><td>해결</td><td>${fmtT(n.rt)} · ${ageS((n.rt-n.f)/60000)} 걸림</td></tr>`:''}
      <tr><td>조건</td><td>${esc(r.cond.replace(/\{(\w+)\}/g,(x,k)=>r.p[k]))}</td></tr></table>
    <span class="cta">k9s web 에서 열기</span>${!res&&nJumpable(n)?`<span class="sub2">kubectl describe ${esc(n.tgt.replace('/',' '))}${n.ns?' -n '+esc(n.ns):''}</span>`:''}</div>${foot(r)}</div>`;
}

function lgText(m){
  const line='----------------------------------------';
  if(EPV.kind==='digest')return `지난 24시간 알림 요약 (보통 · 낮음)\n${line}\n${m.L.map(n=>`[${NSEV[n.sev][0]}] ${n.title}${n.cnt>1?` x${n.cnt}`:''}${n.st==='resolved'?' (해결됨)':''}\n  ${CL.find(c=>c.id===n.cl)?.name||'-'} · ${n.body}\n  ${fmtT(n.t)}`).join('\n\n')}\n${line}\n알림함: https://k9s.acme.local/#inbox`;
  const {n,c,res}=m;
  return `${res?'[해결됨]':`[${NSEV[n.sev][0]}]`} ${n.title}\n${line}\n${n.body}\n\n클러스터    ${c?c.name:'-'}\n네임스페이스 ${n.ns||'-'}\n대상        ${n.tgt||'-'}\n처음 발생   ${fmtT(n.f)}${n.cnt>1?`\n마지막      ${fmtT(n.t)} (${n.cnt}번)`:''}${res?`\n해결        ${fmtT(n.rt)}`:''}\n${line}\n열기: https://k9s.acme.local/#inbox/${n.id||'sample'}`;
}

/** 테스트 메일: 채널 화면에서 고치는 중이면 그 초안으로, 아니면 저장된 설정으로 서버가 실제로 보낸다 */
async function emTestSend(){
  const dirty=S.view==='admin'&&S.adm.tab==='notify'&&CH&&JSON.stringify(CH.email)!==JSON.stringify(NT.ch.email);
  toast('테스트 메일을 보내는 중…');
  const r=await api.notify.test('email',dirty?chBody('email',CH.email):{});
  toast(r.status===200?`테스트 메일을 보냈습니다 — ${emModel().toTxt}`:`테스트 메일 실패 — ${r.json.message||r.json.error}`);
}

export function renderEpv(){
  const m=emModel(),E=emCfg();
  modal(`<div class="mdl xw"><div class="mt"><div class="ic run">${ic('file')}</div><div><h3>이메일 템플릿 미리보기</h3><p>${EPV.n?'이 알림으로 실제 보낸 메일입니다.':'보낼 메일이 어떻게 보이는지 확인합니다. 보내는 이름 · 주소는 지금 채널 설정을 씁니다.'}</p></div></div>
  <div class="mb"><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
    ${EPV.n?'':`<div class="seg">${[['instant','즉시 알림 (높음)'],['resolved','해결됨'],['digest','하루 요약']].map(([k,l])=>`<button class="${EPV.kind===k?'on':''}" data-epk="${k}">${l}</button>`).join('')}</div>`}
    <span class="sp" style="flex:1"></span><div class="seg"><button class="${EPV.fmt==='html'?'on':''}" data-epf="html">HTML</button><button class="${EPV.fmt==='text'?'on':''}" data-epf="text">텍스트</button></div></div>
    <div class="eml"><div class="emh"><b>보낸 사람</b><span class="m">${esc(m.from)}</span><b>받는 사람</b><span>${esc(m.toTxt)}</span><b>제목</b><span class="sj">${esc(m.subj)}</span></div>
    ${EPV.fmt==='html'?`<div class="emw">${emHtml(m)}</div>`:`<pre class="emt">${esc(emText(m))}</pre>`}</div>
    <div class="fh">HTML 과 텍스트를 함께 보내(multipart/alternative) 텍스트만 보는 메일 앱에서도 읽힙니다.${E.digest?` 보통 · 낮음은 매일 ${String(E.digestHour??9).padStart(2,'0')}:00 하루 요약으로 묶어 보냅니다.`:''}</div></div>
  <div class="mf"><span class="sp"></span><button class="btn" data-m="close">닫기</button>${EPV.n?'':`<button class="btn p" data-epx="test" ${NT.ch.email.on?'':'disabled title="이메일 채널을 먼저 켜고 저장하세요"'}>${ic('bell','s')}이 템플릿으로 테스트 메일</button>`}</div></div>`,{form:1});
}

export function emailClick(t,d){
  if(d.emsec){const p={starttls:'587',ssl:'465',none:'25'};CH.email.sec=d.emsec;if(/:(587|465|25)$/.test(CH.email.smtp||''))CH.email.smtp=CH.email.smtp.replace(/:\d+$/,':'+p[d.emsec]);renderAdmin();return true}
  if(d.empv){emailPv(d.empv,d.empn);return true}
  if(d.epk){EPV.kind=d.epk;renderEpv();return true}
  if(d.epf){EPV.fmt=d.epf;renderEpv();return true}
  if(d.epx==='test'&&!sim.fixture){emTestSend();return true}
  if(d.epx==='test'){const m=emModel();audit('notify-test','이메일',{cl:'',msg:m.subj});toast(`테스트 메일을 보냈습니다 — ${m.toTxt}`);return true}
  return false;
}


/* 관리자 화면 클릭 처리 */
export function adminClick(t,e){
  const d=t.dataset;
  if(t.id==='userBtn'){userMenu(t);return true}
  if(t.id==='themeBtn2'){toggleTheme();return true}
  if(d.keep!==undefined){LG.keep=!LG.keep;t.classList.toggle('on',LG.keep);t.querySelector('.ck').textContent=LG.keep?'✓':'';return true}
  if(d.forgot!==undefined){toast(sim.fixture?'서버에서 k9s-web reset-password 를 실행하면 초기 비밀번호로 돌아갑니다 (설계안)':'다른 사용자는 관리자에게 초기화를 요청하세요. 관리자 계정은 서버에서 RESET_ADMIN_PW=… node server/src/cli/reset-admin.ts 로 임시 비밀번호로 되돌립니다 (README 참고)');return true}
  if(d.eye){const i=$('#'+d.eye);i.type=i.type==='password'?'text':'password';i.focus();return true}
  if(d.adm){if(forcedPw()&&d.adm!=='password')return true;S.adm.tab=d.adm;set_PW({cur:'',n1:'',n2:'',err:''});renderAdmin();renderAdminRail();return true}
  if(d.admback!==undefined){go(S.admBack||'pulses');return true}
  if(d.clx){clForm(null);return true}
  if(d.clt){testCluster(d.clt);return true}
  if(d.cle){clForm(CL.find(c=>c.id===d.cle));return true}
  if(d.clm){clMenu(d.clm,t);return true}
  if(d.fenv){F.env=d.fenv;if(!F.id&&F.env==='prod')F.ro=true;renderClForm();return true}
  if(d.fauth){F.auth=d.fauth;F.test=null;renderClForm();return true}
  if(d.ftog){F[d.ftog]=!F[d.ftog];renderClForm();return true}
  if(d.fpick!==undefined){$('#kcFile').click();return true}
  if(d.fsample!==undefined){F.kc=SAMPLE_KC;F.test=null;renderClForm();return true}
  if(d.fx==='test'){if(!clValidate())return true;F.test={st:'chk'};renderClForm();clTest();return true}
  if(d.fx==='save'){clSave();return true}
  if(d.fx==='del'){const c=CL.find(x=>x.id===d.id);if($('#delName').value!==c.name){$('#delName').classList.add('err');toast('이름이 맞지 않습니다');return true}
    clDeleteGo(c);return true}
  if(usersClick(t,d))return true;
  if(auditClick(t,d))return true;
  if(notifyClick(t,d))return true;
  if(inboxClick(t,d))return true;
  if(d.accx==='pw'){goAdmin('password');return true}
  if(d.accx==='logout'){logout();return true}
  if(d.accx==='reset'){sim.resetData();return true}
  return false;
}

document.addEventListener('submit',e=>{e.preventDefault();if(e.target.id==='lgForm')doLogin();if(e.target.id==='pwForm')doPw()});
