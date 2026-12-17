// 관리자 화면: 클러스터 관리·비밀번호 변경·내 계정
import {$,IC,esc,ic} from '../core/util.js';
import {CL,NT,USERS} from '../data/store.js';
import {api} from '../data/api.js';
import {sim} from '../data/sim.js';
import {stChip} from '../core/calc.js';
import {S} from '../core/state.js';
import {renderRail} from '../views/render.js';
import {closeModal,modal,modalKey,toast} from '../views/modals.js';
import {go} from '../core/nav.js';
import {menuRender} from '../views/ctxmenu.js';
import {forcedPw,loadLists} from '../auth/login.js';
import {beginLive} from '../data/live.js';
import {ACC,AUTH,ENVS,ago,curCl,envChip,fmtT,isAdm,myCl,perm,permChip,pickCl,renderCl,roWhy,roleChip,selectCluster,switchCluster} from '../auth/accounts.js';
import {admUsers} from './users.js';
import {admAudit,audShow,goAudit} from './audit.js';
import {CH,PD,admNotify,set_CH,set_PD} from '../notify/settings.js';
import {admInbox,renderNb,unreadN} from '../notify/inbox.js';
/* ───────── 관리자 화면 ───────── */
export function goAdmin(tab){if(forcedPw())tab='password';if(!isAdm()&&['clusters','users','audit','notify'].includes(tab))tab='account';set_CH(null);set_PD(null);if(S.view!=='admin')S.admBack=S.view;S.adm.tab=tab;PW={cur:'',n1:'',n2:'',err:''};go('admin')}

export function renderAdminRail(){
  const c=curCl()||{env:'dev',name:'-'},it=([k,t,i,n])=>
    `<div class="ri ${S.adm.tab===k?'on':''}" data-adm="${k}"><span class="gi g-cl">${ic(i,'s')}</span><span>${t}</span>${n==='!'?'<i class="bd" title="임시 비밀번호"></i>':n!==''?`<em>${n}</em>`:''}</div>`;
  $('#rail').innerHTML=`<div class="ri" data-admback><span class="gi g-cl"><svg class="s" viewBox="0 0 24 24" style="transform:rotate(180deg)">${IC.arrow}</svg></span><span>클러스터 화면으로</span><b class="al">esc</b></div>
  ${isAdm()&&!forcedPw()?`<div class="rg">관리자 설정</div>${[['clusters','클러스터 관리','server',CL.length],['users','사용자 관리','users',USERS.length],['audit','감사 로그','audit',''],['notify','알림 설정','bell',NT.rules.filter(r=>r.on).length]].map(it).join('')}`:''}
  <div class="rg">내 계정</div>
  ${(forcedPw()?[['password','비밀번호 변경','key','!']]:[['inbox','알림함','inbox',unreadN()||''],['password','비밀번호 변경','key',ACC.tmp?'!':''],['account','계정 정보 · 내 권한','user','']]).map(it).join('')}
  <div class="rg">지금 접속</div>
  <div class="rnote" style="display:grid;gap:6px"><span>${envChip(c.env)} <b class="m" style="color:var(--ink)">${esc(c.name)}</b></span><span>${esc(ACC.id)} · ${roWhy(c)||'읽기·쓰기'}</span><span>${AUTH?.keep?'로그인 유지':'브라우저 닫으면 종료'}</span></div>`;
}

export function renderAdmin(){
  if(!isAdm()&&['clusters','users','audit','notify'].includes(S.adm.tab))S.adm.tab='account';
  const T={clusters:admClusters,users:admUsers,audit:admAudit,notify:admNotify,inbox:admInbox,password:admPassword,account:admAccount}[S.adm.tab]||admAccount;
  const [ttl,icn,desc,right,kpi,body]=T();
  $('#main').innerHTML=`<div class="mh"><div class="ttl"><div class="ic g-cl">${ic(icn)}</div><div><h1>${ttl}</h1><p>${desc}</p></div><div class="sp"></div>${right||''}</div></div>
    ${kpi?`<div class="kpis">${kpi}</div>`:'<div></div>'}<div class="adm">${body}</div>`;
  if(S.adm.tab==='password')renderPwRules();
  if(S.adm.tab==='audit')audShow();
  if(S.adm.tab==='inbox')renderNb();
}

/* 클러스터 목록 */
export function admClusters(){
  const n=st=>CL.filter(c=>c.status===st).length;
  const kpi=[['등록',CL.length,''],['연결됨',n('ok'),'ok'],['연결 실패',n('fail'),'bad'],['확인 안 함',n('unk'),''],['읽기 전용',CL.filter(c=>c.ro).length,'warn']].map(([l,v,c])=>`<div class="kpi ${c}"><b>${v}</b><span>${l}</span></div>`).join('');
  return ['클러스터 관리','server','k9s web 이 접속할 클러스터를 등록합니다. 접속 정보는 서버에 암호화해서 보관합니다'+(sim.fixture?' (설계안).':'.'),
    `<button class="btn p" data-clx="add">${ic('plus','s')}클러스터 추가</button>`,kpi,CL.map(clRow).join('')+
    `<div class="note run" style="max-width:1100px">${ic('shield','s')}<div><b>운영 클러스터는 「읽기 전용」을 권장합니다</b><span>읽기 전용이면 이 화면 밖에서 삭제·편집·스케일·재시작·cordon 이 모두 막히고, 메뉴에도 흐리게 보입니다.</span></div></div>`];
}

export function clRow(c){
  const cur=c.id===S.cluster,stc={ok:['연결됨','ok'],fail:['연결 실패','bad'],unk:['확인 안 함','wait'],chk:['확인 중…','run']}[c.status]||['확인 안 함','wait'];
  return `<div class="clr ${cur?'cur':''}"><span class="eb ${c.env}"></span>
    <div class="cbd"><div class="t"><b>${esc(c.name)}</b>${envChip(c.env)}${c.def?'<span class="chip">기본</span>':''}${cur?'<span class="chip run">지금 사용 중</span>':''}${c.ro?'<span class="chip warn">읽기 전용</span>':''}</div>
      <div class="u m">${esc(c.server||'-')}</div>
      <div class="mt"><span>${c.auth==='token'?'API 서버 + 토큰':'kubeconfig'}${c.ctx?` · context <span class="m">${esc(c.ctx)}</span>`:''}</span><span>K8s ${c.ver||'-'}</span><span>노드 ${c.nodes??'-'}</span><span>기본 ns <span class="m">${esc(c.ns||'default')}</span></span><span>마지막 확인 ${ago(c.checked)}</span><span>접근 사용자 ${USERS.filter(u=>u.on&&perm(c,u)).length}명</span></div>
      ${c.desc?`<div class="ds">${esc(c.desc)}</div>`:''}${c.status==='fail'&&c.err?`<div class="cerr">${ic('bell','s')}<span class="m">${esc(c.err)}</span></div>`:''}</div>
    <div class="ca">${c.status==='chk'?`<span class="chip run"><span class="dot run" style="width:7px;height:7px;margin-right:5px"></span>확인 중…</span>`:stChip(stc[0],stc[1])}
      <button class="btn s" data-clt="${c.id}" ${c.status==='chk'?'disabled':''}>${ic('refresh','s')}연결 테스트</button><button class="btn s" data-cle="${c.id}">${ic('edit','s')}편집</button>
      <button class="kb" style="opacity:1" data-clm="${c.id}" title="더보기">${ic('more','s')}</button></div></div>`;
}

export async function testCluster(id){
  const c=CL.find(x=>x.id===id);c.status='chk';renderAdmin();
  const t0=performance.now(),r=await api.clusters.recheck(id);
  await loadLists();
  const n=CL.find(x=>x.id===id)||c,j=r.json,ms=j.ms??Math.round(performance.now()-t0);
  if(r.status!==200){n.status='fail';n.err=j.message||'연결을 확인하지 못했습니다'}
  if(S.view==='admin')renderAdmin();renderCl(true);
  toast(r.status===200&&j.ok!==false&&n.status==='ok'?`${n.name} 연결됨 · ${n.ver} · ${ms}ms`:`${n.name} 연결 실패`);
}

export function clMenu(id,t){
  const c=CL.find(x=>x.id===id),r=t.getBoundingClientRect();
  menuRender(`<span class="xk g-cl">${ic('server','s')}</span><div><b>${esc(c.name)}</b><small>${c.env.toUpperCase()} · ${c.auth}</small></div>`,[
    {g:'사용',lbl:'이 클러스터로 전환',ic:'arrow',fn:()=>{switchCluster(c.id);S.view==='admin'&&renderAdmin()},dis:c.status==='fail'?'연결 실패':c.id===S.cluster?'지금 사용 중':''},
    {g:'사용',lbl:'기본 클러스터로 지정',ic:'server',fn:()=>clQuick(c,{def:true},`기본 클러스터: ${c.name}`),dis:c.def?'이미 기본':''},
    {g:'사용',lbl:c.ro?'읽기 전용 끄기':'읽기 전용 켜기',ic:'shield',fn:()=>clQuick(c,{ro:!c.ro},`${c.name} 읽기 전용 ${!c.ro?'켬':'끔'}`)},
    {g:'관리',lbl:'편집',ic:'edit',fn:()=>clForm(c)},
    {g:'관리',lbl:'이 클러스터의 감사 로그',ic:'audit',fn:()=>goAudit({cl:c.name})},
    {g:'관리',lbl:'복제해서 새로 만들기',ic:'copy',fn:()=>clForm({...c,id:null,name:c.name+'-copy',def:false})},
    {g:'위험',lbl:'삭제',ic:'trash',dg:1,fn:()=>clDelete(c),dis:CL.length===1?'마지막 클러스터':''}],r.right,r.bottom+4,true);
}

/** 목록의 빠른 설정(기본 클러스터·읽기 전용)을 서버에 저장하고 목록을 다시 받는다 */
export async function clQuick(c,patch,msg){
  const r=await api.clusters.patch(c.id,patch);
  if(r.status!==200)return toast(r.json.message||'저장하지 못했습니다');
  await loadLists();renderAdmin();renderCl(true);toast(msg);
}

export async function clDeleteGo(c){
  const r=await api.clusters.remove(c.id,c.name);if(r.status!==200)return toast(r.json.message||'지우지 못했습니다');
  await loadLists();
  if(!CL.some(x=>x.id===S.cluster)){const d=CL.find(x=>x.def)||CL[0];if(d)selectCluster(d.id)}
  closeModal();renderAdmin();renderAdminRail();renderCl(true);toast(`${c.name} 등록을 지웠습니다`);
}

export function clDelete(c){
  modal(`<div class="mdl"><div class="mt"><div class="ic bad">${ic('trash')}</div><div><h3>클러스터 등록 삭제</h3><p><b>${esc(c.name)}</b> 접속 정보를 지웁니다. 클러스터 자체는 그대로입니다.</p></div></div>
    <div class="mb">${c.id===S.cluster?`<div class="note warn" style="margin-top:0">${ic('bell','s')}<div><b>지금 사용 중인 클러스터입니다</b><span>지우면 기본 클러스터로 바뀝니다.</span></div></div>`:''}
    <div class="row" style="margin-top:12px"><b>확인</b><input class="fi m" id="delName" placeholder="${esc(c.name)} 입력" spellcheck="false"></div></div>
    <div class="mf"><span class="hint">이름을 똑같이 입력해야 지울 수 있습니다</span><button class="btn" data-m="close">취소</button><button class="btn d" data-fx="del" data-id="${c.id}">삭제</button></div></div>`,{form:1});
  setTimeout(()=>$('#delName')?.focus(),0);
}

/* 클러스터 추가·편집 폼 */
export let F={};

export const SAMPLE_KC=`apiVersion: v1
kind: Config
clusters:
- name: acme-stg
  cluster:
    server: https://172.16.30.10:6443
    certificate-authority-data: LS0tLS1CRUdJTi…
contexts:
- name: acme-stg-admin
  context:
    cluster: acme-stg
    user: stg-admin
    namespace: acme-stg
- name: acme-stg-viewer
  context:
    cluster: acme-stg
    user: stg-viewer
current-context: acme-stg-admin
users:
- name: stg-admin
  user:
    token: eyJhbGciOiJSUzI1NiIs…`;

export function kcParse(t){
  const L=(t||'').split('\n'),i=L.findIndex(l=>/^contexts:/.test(l)),ctxs=[];
  if(i>=0)for(let j=i+1;j<L.length&&/^[\s-]/.test(L[j]);j++){const m=L[j].match(/^\s*-?\s*name:\s*(\S+)/);if(m)ctxs.push(m[1])}
  return {ctxs,server:(t.match(/server:\s*(\S+)/)||[])[1]||'',cur:(t.match(/^current-context:\s*(\S+)/m)||[])[1]||''};
}

export function clForm(c){
  F=c?{auth:'kubeconfig',...c,test:null}:{id:null,name:'',env:'dev',desc:'',auth:'kubeconfig',kc:'',ctx:'',server:'',token:'',ca:'',skipTls:false,ns:'default',ro:false,def:false,test:null};
  if(F.auth==='kubeconfig'&&F.id&&!F.kc)F.kc=`# 저장된 kubeconfig 는 보안상 다시 보여주지 않습니다.\n# 바꾸려면 새 내용을 붙여 넣으세요.\ncontexts:\n- name: ${F.ctx||'default'}\n`;
  renderClForm();
}

export function renderClForm(){
  const kc=kcParse(F.kc),isKc=!sim.fixture||F.auth==='kubeconfig';
  if(isKc&&kc.ctxs.length&&!kc.ctxs.includes(F.ctx))F.ctx=kc.cur&&kc.ctxs.includes(kc.cur)?kc.cur:kc.ctxs[0];
  const t=F.test;
  modal(`<div class="mdl wide"><div class="mt"><div class="ic run">${ic('server')}</div><div><h3>${F.id?'클러스터 편집':'클러스터 추가'}</h3><p>접속 정보를 넣고 「연결 테스트」로 확인한 뒤 저장합니다.</p></div></div>
  <div class="mb form">
    <div class="fsec">기본 정보</div>
    <div class="row"><b>표시 이름 *</b><div><input class="fi" data-f="name" id="fName" value="${esc(F.name)}" placeholder="예: acme-stg-cluster" spellcheck="false"><div class="fe" id="feName"></div></div></div>
    <div class="row"><b>환경</b><div class="seg">${ENVS.map(([e,l])=>`<button class="${F.env===e?'on':''}" data-fenv="${e}">${l}<em>${e}</em></button>`).join('')}</div></div>
    <div class="row"><b>설명</b><input class="fi" data-f="desc" value="${esc(F.desc||'')}" placeholder="누가, 무엇에 쓰는 클러스터인지"></div>
    <div class="fsec">연결</div>
    ${sim.fixture?`<div class="row"><b>연결 방식</b><div class="seg"><button class="${isKc?'on':''}" data-fauth="kubeconfig">kubeconfig</button><button class="${!isKc?'on':''}" data-fauth="token">API 서버 + 토큰</button></div></div>`:''}
    ${isKc?`<div class="row atop"><b>kubeconfig *</b><div><textarea class="kc" data-f="kc" spellcheck="false" placeholder="apiVersion: v1&#10;kind: Config&#10;clusters: …">${esc(F.kc)}</textarea>
        <div class="fh"><button class="btn s" data-fpick>${ic('file','s')}파일에서 불러오기</button><button class="btn s" data-fsample>예시 넣기</button><span>~/.kube/config 내용을 붙여 넣어도 됩니다</span></div><input type="file" id="kcFile" hidden><div class="fe" id="feKc"></div></div></div>
      <div class="row"><b>context</b><div><select class="fi" data-f="ctx" id="fCtx">${kcOpts(kc)}</select><div class="fh" id="kcInfo">${kcInfo(kc)}</div></div></div>`
    :`<div class="row"><b>API 서버 *</b><div><input class="fi m" data-f="server" value="${esc(F.server)}" placeholder="https://10.0.0.1:6443" spellcheck="false"><div class="fe" id="feServer"></div></div></div>
      <div class="row"><b>Bearer 토큰 *</b><div><div class="ipw"><input class="fi m" type="password" id="fTok" data-f="token" value="${esc(F.token||'')}" placeholder="${F.id?'저장된 토큰 유지 — 바꿀 때만 입력':'ServiceAccount 토큰'}"><button type="button" class="eye" data-eye="fTok">${ic('eye','s')}</button></div><div class="fe" id="feToken"></div></div></div>
      <div class="row atop"><b>CA 인증서</b><div><textarea class="kc sm" data-f="ca" spellcheck="false" placeholder="-----BEGIN CERTIFICATE----- (선택)">${esc(F.ca||'')}</textarea></div></div>
      <div class="opt ${F.skipTls?'on':''}" data-ftog="skipTls"><span class="ck">${F.skipTls?'✓':''}</span><div><b>TLS 인증서 검증 건너뛰기</b><span>테스트 환경에서만 쓰세요. 중간자 공격에 노출됩니다.</span></div></div>`}
    ${sim.fixture?`<div class="row" style="margin-top:10px"><b>기본 네임스페이스</b><input class="fi m" data-f="ns" value="${esc(F.ns||'default')}" spellcheck="false"></div>`:''}
    <div class="fsec">안전</div>
    <div class="opt ${F.ro?'on':''}" data-ftog="ro"><span class="ck">${F.ro?'✓':''}</span><div><b>읽기 전용</b><span>삭제·편집·스케일·재시작·cordon 을 막습니다.</span></div></div>
    <div class="opt ${F.def?'on':''}" data-ftog="def"><span class="ck">${F.def?'✓':''}</span><div><b>기본 클러스터</b><span>로그인하면 이 클러스터로 시작합니다.</span></div></div>
    ${F.env==='prod'&&!F.ro?`<div class="note warn">${ic('shield','s')}<div><b>운영 클러스터인데 읽기 전용이 꺼져 있습니다</b><span>실수로 지우는 일을 막으려면 켜 두는 것을 권장합니다.</span></div></div>`:''}
    <div id="ftest">${!t?'':t.st==='chk'?`<div class="note run">${ic('refresh','s')}<div><b>연결 확인 중…</b><span class="m">GET ${esc(isKc?kc.server||'(kubeconfig)':F.server)}/version</span></div></div>`
      :t.ok?`<div class="note ok">${ic('shield','s')}<div><b>연결됨 · ${t.ver} · 노드 ${t.nodes}개 · ${t.ms}ms</b><span>${t.role?`권한: ${t.role}`:'서버에서 /version 과 노드 목록을 확인했습니다'}</span></div></div>`
      :`<div class="note bad">${ic('bell','s')}<div><b>연결 실패</b><span class="m">${esc(t.err)}</span></div></div>`}</div>
  </div>
  <div class="mf"><button class="btn" data-fx="test" ${t?.st==='chk'?'disabled':''}>${ic('refresh','s')}연결 테스트</button><span class="sp"></span><button class="btn" data-m="close">취소</button><button class="btn p" data-fx="save">${F.id?'저장':'추가'}</button></div></div>`,{form:1});
}

export const kcOpts=kc=>kc.ctxs.length?kc.ctxs.map(x=>`<option ${x===F.ctx?'selected':''}>${esc(x)}</option>`).join(''):'<option value="">kubeconfig 를 넣으면 고를 수 있습니다</option>';

export const kcInfo=kc=>kc.ctxs.length?`context ${kc.ctxs.length}개 찾음${kc.server?` · 서버 <span class="m">${esc(kc.server)}</span>`:''}`:'';

export function kcSync(){const kc=kcParse(F.kc);if(kc.ctxs.length&&!kc.ctxs.includes(F.ctx))F.ctx=kc.cur&&kc.ctxs.includes(kc.cur)?kc.cur:kc.ctxs[0];$('#fCtx').innerHTML=kcOpts(kc);$('#kcInfo').innerHTML=kcInfo(kc);$('#feKc').textContent=''}

export function readKc(inp){const f=inp.files[0];if(!f)return;const r=new FileReader();r.onload=()=>{F.kc=String(r.result);renderClForm()};r.readAsText(f)}

export function clDraft(){const kc=kcParse(F.kc);return {...F,server:F.auth==='kubeconfig'?kc.server||F.server:F.server}}

export function clValidate(){
  const e={};if(!F.name.trim())e.Name='이름을 넣으세요.';else if(CL.some(c=>c.name===F.name.trim()&&c.id!==F.id))e.Name='같은 이름이 이미 있습니다.';
  if(!sim.fixture||F.auth==='kubeconfig'){if(!kcParse(F.kc).ctxs.length)e.Kc='kubeconfig 에서 contexts 를 찾지 못했습니다.'}
  else{if(!/^https:\/\//.test(F.server))e.Server='https:// 로 시작하는 주소를 넣으세요.';if(!F.token&&!F.id)e.Token='토큰을 넣으세요.'}
  ['Name','Kc','Server','Token'].forEach(k=>{const el=$('#fe'+k);if(el)el.textContent=e[k]||''});
  $('#fName')?.classList.toggle('err',!!e.Name);
  return !Object.keys(e).length;
}

/** 폼의 접속 정보로 연결을 확인한다. 저장해 둔 kubeconfig 를 바꾸지 않았다면 저장된 것으로 확인한다. */
export async function clTest(){
  const t0=performance.now(),saved=!!F.id&&F.kc.startsWith('# 저장된 kubeconfig');
  const r=!sim.fixture&&saved?await api.clusters.recheck(F.id):await api.clusters.test(clBody());
  if(!F.test)return;
  const j=r.json;
  F.test=r.status!==200?{ok:false,err:j.message||'연결을 확인하지 못했습니다'}:j.ok?{ok:true,ver:j.version,nodes:j.nodes,ms:j.ms??Math.round(performance.now()-t0),role:j.role}:{ok:false,err:j.err||'연결 실패'};
  if(modalKey?.form)renderClForm();
}

/** 폼 내용을 서버가 받는 모양으로 만든다. 저장된 kubeconfig 를 바꾸지 않았으면 보내지 않는다. */
export function clBody(){
  const kcSaved=!!F.id&&F.kc.startsWith('# 저장된 kubeconfig'),body={name:F.name.trim(),env:F.env,desc:F.desc||'',ro:!!F.ro,def:!!F.def};
  if(!kcSaved){body.kubeconfig=F.kc;body.context=F.ctx}
  if(sim.fixture)body.draft={...clDraft(),test:F.test};
  return body;
}

export async function clSave(){
  if(!clValidate())return;
  const body=clBody(),edit=!!F.id;
  const r=edit?await api.clusters.patch(F.id,body):await api.clusters.create(body);
  if(r.status>=300){
    const m=r.json.message||'저장하지 못했습니다';
    const el=$(r.json.error==='kubeconfig_rejected'?'#feKc':'#feName');if(el)el.textContent=m;else toast(m);
    return;
  }
  await loadLists();pickCl(); // 첫 클러스터(D6)를 등록한 직후에는 보고 있는 클러스터가 없으므로 바로 그 클러스터를 구독한다
  closeModal();renderAdmin();renderRail();renderCl(true);toast(`${r.json.cluster.name} ${edit?'저장':'추가'}했습니다`);
}

/* 비밀번호 변경 */
export let PW={cur:'',n1:'',n2:'',err:''};
export const set_PW=v=>PW=v;

export function pwRules(){const n=PW.n1;return [[n.length>=10,'10자 이상'],[/[A-Za-z]/.test(n)&&/\d/.test(n),'영문과 숫자를 함께'],[/[^A-Za-z0-9]/.test(n),'특수문자 1개 이상'],[!!n&&n!==PW.cur,'지금 비밀번호와 다름'],[!!n&&n===PW.n2,'확인 칸과 같음']]}

export function renderPwRules(){
  const R=pwRules(),n=PW.n1,lv=!n?0:Math.min(4,R.slice(0,3).filter(r=>r[0]).length+(n.length>=14?1:0)||1);
  const el=$('#pwr');if(!el)return;
  el.innerHTML=`<div class="stb l${lv}"><i></i><i></i><i></i><i></i></div><div class="stl">강도: ${['-','약함','보통','좋음','강함'][lv]}</div>
    <div class="rules">${R.map(([ok,t])=>`<div class="rule ${ok?'ok':''}"><i>${ok?'✓':''}</i>${t}</div>`).join('')}</div>`;
  $('#pwBtn').disabled=!(PW.cur&&R.every(r=>r[0]));
}

export function admPassword(){
  const dpw=ACC.tmp,eye=id=>`<button type="button" class="eye" data-eye="${id}">${ic('eye','s')}</button>`;
  return ['비밀번호 변경','key','내 계정의 비밀번호를 바꿉니다.','',null,`
  ${dpw?`<div class="note bad" style="max-width:816px;margin:0 0 16px">${ic('bell','s')}<div><b>${ACC.initPw?'초기 비밀번호(admin1234)':'관리자가 정해 준 임시 비밀번호'}를 쓰고 있습니다</b><span>${forcedPw()?'새 비밀번호를 정하기 전에는 다른 화면을 쓸 수 없습니다.':'다른 사람도 아는 값이라 바로 바꾸는 것이 안전합니다.'}</span></div></div>`:''}
  <div class="acols"><form class="acard" id="pwForm" novalidate><h3>새 비밀번호 정하기</h3><p>바꾸면 다음 로그인부터 새 비밀번호를 씁니다.</p>
    ${PW.err?`<div class="lgerr">${ic('bell','s')}<span>${esc(PW.err)}</span></div>`:''}
    <label class="fl"><span>지금 비밀번호</span><div class="ipw"><input class="fi ${PW.err?'err':''}" type="password" id="pw0" data-pw="cur" autocomplete="current-password" value="${esc(PW.cur)}">${eye('pw0')}</div></label>
    <label class="fl"><span>새 비밀번호</span><div class="ipw"><input class="fi" type="password" id="pw1" data-pw="n1" autocomplete="new-password" value="${esc(PW.n1)}">${eye('pw1')}</div></label>
    <div id="pwr"></div>
    <label class="fl"><span>새 비밀번호 확인</span><div class="ipw"><input class="fi" type="password" id="pw2" data-pw="n2" autocomplete="new-password" value="${esc(PW.n2)}">${eye('pw2')}</div></label>
    <button class="btn p full" id="pwBtn" type="submit" disabled>비밀번호 바꾸기</button></form>
  <div class="acard"><h3>알아 두세요</h3>${sim.fixture?'<p>설계안 — 실제 구현 때 지킬 규칙</p>':''}
    <div class="kv"><b>마지막 변경</b><span>${ACC.pwAt?fmtT(ACC.pwAt):'바꾼 적 없음 (초기값)'}</span></div>
    <div class="kv"><b>보관 방식</b><span>${sim.fixture?'서버에 bcrypt 해시로만 저장':'서버에 argon2id 해시로만 저장'}</span></div>
    <div class="kv"><b>다른 세션</b><span>바꾸면 다른 브라우저의 로그인은 끊음</span></div>
    <div class="kv"><b>잠금</b><span>${sim.fixture?'로그인 5번 실패하면 30초 잠금':'로그인 5번 실패하면 30초 잠금(계속 실패하면 최대 15분까지 늘어남)'}</span></div>
    <div class="kv"><b>잊었을 때</b><span>${sim.fixture?'관리자에게 초기화 요청 · 관리자는 서버에서 <span class="chip mo">k9s-web reset-password</span>':'관리자에게 초기화를 요청하세요 · 관리자 계정은 서버에서 <span class="chip mo">RESET_ADMIN_PW=… node server/src/cli/reset-admin.ts</span> (README「관리자 비밀번호를 잊었을 때」)'}</span></div></div></div>`];
}

export async function doPw(){
  if(!pwRules().every(r=>r[0]))return;
  const r=await api.changePassword(PW.cur,PW.n1);
  if(r.status!==200){PW.err=r.json.error==='weak_password'?'새 비밀번호가 규칙에 맞지 않습니다.':r.json.message||'비밀번호를 바꾸지 못했습니다.';PW.cur='';renderAdmin();return $('#pw0').focus()}
  const was=forcedPw();
  ACC.pwAt=Date.now();ACC.tmp=false;ACC.initPw=false;PW={cur:'',n1:'',n2:'',err:''};
  if(was){await loadLists();pickCl();beginLive();go('pulses');renderCl(true);return toast('비밀번호를 바꿨습니다 — 이제 모든 화면을 쓸 수 있습니다')}
  renderAdmin();renderRail();renderCl(true);toast('비밀번호를 바꿨습니다');
}

/* 계정 정보 */
export function admAccount(){
  return ['계정 정보 · 내 권한','user','지금 로그인한 계정과, 이 계정으로 쓸 수 있는 클러스터입니다.','',null,`<div class="acols"><div class="acard"><h3>${esc(ACC.name)}</h3><p>${esc(ACC.email||'이메일 없음')}</p>
    <div class="kv"><b>아이디</b><span class="m">${esc(ACC.id)}</span></div><div class="kv"><b>역할</b><span>${roleChip(ACC)} ${isAdm()?'모든 클러스터 · 클러스터 관리 · 사용자 관리':'할당받은 클러스터만'}</span></div>
    <div class="kv"><b>이번 로그인</b><span>${fmtT(ACC.last)}</span></div><div class="kv"><b>이전 로그인</b><span>${fmtT(ACC.prev)}</span></div>
    <div class="kv"><b>비밀번호 변경</b><span>${ACC.tmp?'<span class="chip bad">임시 비밀번호</span>':fmtT(ACC.pwAt)}</span></div>
    <div class="kv"><b>세션</b><span>${AUTH?.keep?'로그인 유지 (브라우저를 닫아도 유지)':'브라우저를 닫으면 로그아웃'}</span></div>
    <div style="display:flex;gap:8px;margin-top:14px"><button class="btn" data-accx="pw">${ic('key','s')}비밀번호 변경</button><button class="btn" data-accx="logout">${ic('out','s')}로그아웃</button></div></div>
  <div class="acard"><h3>내 클러스터 권한</h3><p>${isAdm()?'관리자는 등록된 모든 클러스터를 씁니다.':'관리자가 할당한 클러스터만 상단 목록에 보입니다.'}</p>
    ${myCl().map(c=>`<div class="kv"><b class="m" style="font-weight:600">${esc(c.name)}</b><span>${envChip(c.env)} ${c.ro&&perm(c)==='edit'?'<span class="chip warn">읽기 전용</span> <small style="color:var(--mut)">클러스터 설정</small>':permChip(perm(c))}</span></div>`).join('')||'<p>할당된 클러스터가 없습니다.</p>'}
    ${isAdm()&&sim.fixture?`<div style="margin-top:18px;padding-top:14px;border-top:1px solid var(--line)"><p style="margin:0 0 10px">${sim.resetNote}</p>
    <button class="btn d" data-accx="reset">${ic('trash','s')}처음 상태로 되돌리기</button></div>`:''}</div></div>`];
}
