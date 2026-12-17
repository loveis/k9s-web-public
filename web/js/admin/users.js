// 관리자 화면: 사용자·권한 관리
import {$,esc,ic} from '../core/util.js';
import {CL,USERS} from '../data/store.js';
import {api} from '../data/api.js';
import {sim} from '../data/sim.js';
import {closeModal,modal,toast} from '../views/modals.js';
import {copyText,menuRender} from '../views/ctxmenu.js';
import {ACC,PERM,ago,envChip,isAdm,perm,renderCl,roleChip} from '../auth/accounts.js';
import {renderAdmin,renderAdminRail} from './admin.js';
import {goAudit} from './audit.js';
import {loadLists} from '../auth/login.js';
/* ───────── 사용자 관리 (관리자 전용) ───────── */
export const rc=t=>t[crypto.getRandomValues(new Uint32Array(1))[0]%t.length];

export function genPw(){const A='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';let p='';for(let i=0;i<9;i++)p+=rc(A);return p.slice(0,4)+rc('!@#$%^*')+p.slice(4)+rc('23456789')}

export function admUsers(){
  const n=f=>USERS.filter(f).length;
  const kpi=[['전체',USERS.length,''],['관리자',n(isAdm),'run'],['일반 사용자',n(u=>!isAdm(u)),''],['사용 중지',n(u=>!u.on),''],['임시 비밀번호',n(u=>u.tmp),'bad']].map(([l,v,c])=>`<div class="kpi ${c}"><b>${v}</b><span>${l}</span></div>`).join('');
  return ['사용자 관리','users','계정을 만들고 사용자마다 접속할 클러스터와 권한(읽기 전용 · 읽기·쓰기)을 정합니다.',
    `<button class="btn p" data-ux="add">${ic('plus','s')}사용자 추가</button>`,kpi,
    `<div class="utw"><table class="utb"><thead><tr><th>사용자</th><th>역할</th>${CL.map(c=>`<th>${envChip(c.env)} <span class="m">${esc(c.name)}</span>${c.ro?'<small>클러스터가 읽기 전용</small>':''}</th>`).join('')}<th>상태</th><th>마지막 로그인</th><th></th></tr></thead>
    <tbody>${USERS.map(uRow).join('')}</tbody></table></div>
    <div class="note run" style="max-width:1240px">${ic('shield','s')}<div><b>실제 권한은 「사용자 권한」과 「클러스터 설정」 중 더 좁은 쪽입니다</b><span>읽기·쓰기를 줘도 클러스터가 읽기 전용이면 읽기만 됩니다(<i class="uro" style="display:inline-block">!</i> 표시). 「없음」인 클러스터는 그 사용자의 상단 목록에 나오지 않습니다. ${sim.fixture?'실제 구현에서는 읽기 전용 → view, 읽기·쓰기 → edit ClusterRole 로 사용자 대신 API 를 부릅니다 (설계안).':'서버는 클러스터에 등록된 kubeconfig 로 호출하고, 사용자별 읽기·쓰기 권한은 앱이 직접 확인합니다(읽기 전용이면 변경·셸·Secret 값 보기·포트포워드 명령이 거부됩니다).'}</span></div></div>`];
}

export function uRow(u){
  const me=u.id===ACC.id;
  return `<tr class="${u.on?'':'off'}" data-urow="${u.id}"><td><div class="uw"><span class="av ${u.role}">${esc(u.id[0].toUpperCase())}</span><div><b>${esc(u.name)}${me?'<span class="chip run">나</span>':''}</b><small class="m">${esc(u.id)}</small></div></div></td>
    <td>${roleChip(u)}</td>
    ${CL.map(c=>`<td><div class="ug">${isAdm(u)?'<span class="chip run">전체 · 읽기·쓰기</span>':`<select class="fi ps ${u.g[c.id]||'none'}" data-gr="${u.id}|${c.id}" title="${esc(u.id)} → ${esc(c.name)}">${PERM.map(([v,l])=>`<option value="${v}" ${(u.g[c.id]||'')===v?'selected':''}>${l}</option>`).join('')}</select>`}${c.ro&&perm(c,u)==='edit'?'<i class="uro" title="클러스터가 읽기 전용이라 지금은 읽기만 됩니다">!</i>':''}</div></td>`).join('')}
    <td>${!u.on?'<span class="chip wait">사용 중지</span>':u.tmp?'<span class="chip warn">임시 비밀번호</span>':'<span class="chip ok">사용 중</span>'}</td>
    <td>${u.last?ago(u.last):'<span style="color:var(--mut)">로그인 안 함</span>'}</td>
    <td class="ua"><button class="btn s" data-ue="${u.id}">${ic('edit','s')}편집</button><button class="kb" style="opacity:1" data-um="${u.id}" title="더보기">${ic('more','s')}</button></td></tr>`;
}

/** 서버 호출이 실패하면 메시지를 토스트로 보이고 false 를 돌려준다 */
const failed=(r,fb)=>{if(r.status<300)return false;toast(r.json.message||fb);return true};

export async function setGrant(uid,cid,v){
  const u=USERS.find(x=>x.id===uid),c=CL.find(x=>x.id===cid);if(!u||!c)return;
  const r=await api.users.grant(uid,cid,v||'none');if(failed(r,'권한을 바꾸지 못했습니다'))return renderAdmin();
  await loadLists();renderAdmin();
  toast(`${u.id} → ${c.name}: ${PERM.find(p=>p[0]===v)[1]}${v==='edit'&&c.ro?' (클러스터가 읽기 전용이라 지금은 읽기만)':''}`);
}

/** 역할·사용 여부처럼 한 가지만 바꾸는 PATCH */
async function uPatch(u,patch,msg){
  const r=await api.users.patch(u.id,patch);if(failed(r,'저장하지 못했습니다'))return;
  await loadLists();renderAdmin();toast(msg);
}

export function uMenu(id,t){
  const u=USERS.find(x=>x.id===id),r=t.getBoundingClientRect(),me=u.id===ACC.id?'나 자신':'';
  menuRender(`<span class="av ${u.role}">${esc(u.id[0].toUpperCase())}</span><div><b>${esc(u.id)}</b><small>${esc(u.name)} · ${isAdm(u)?'관리자':'일반 사용자'}</small></div>`,[
    {g:'관리',lbl:'편집 · 클러스터 권한',ic:'edit',fn:()=>uForm(u)},
    {g:'관리',lbl:'이 사용자의 감사 로그',ic:'audit',fn:()=>goAudit({u:u.id})},
    {g:'관리',lbl:'비밀번호 초기화',ic:'key',fn:()=>uReset(u),dis:me&&'비밀번호 변경 화면에서'},
    {g:'관리',lbl:isAdm(u)?'일반 사용자로 바꾸기':'관리자로 바꾸기',ic:'shield',dis:me,fn:()=>{const role=isAdm(u)?'user':'admin';uPatch(u,{role},`${u.id} 역할: ${role==='admin'?'관리자':'일반 사용자'}`)}},
    {g:'관리',lbl:u.on?'사용 중지':'다시 사용',ic:'out',dis:me,fn:()=>{const on=!u.on;uPatch(u,{on},`${u.id} ${on?'다시 사용합니다':'사용을 중지했습니다 — 로그인할 수 없습니다'}`)}},
    {g:'위험',lbl:'삭제',ic:'trash',dg:1,dis:me,fn:()=>uDelete(u)}],r.right,r.bottom+4,true);
}

/* 사용자 추가·편집 폼 */
export let UF={};

export function uForm(u){UF=u?{...u,g:{...u.g},isNew:false}:{id:'',name:'',email:'',role:'user',g:{},on:true,isNew:true,pw:sim.fixture?genPw():''};renderUForm()}

export function renderUForm(){
  const me=!UF.isNew&&UF.id===ACC.id,cnt=Object.keys(UF.g).filter(k=>CL.some(c=>c.id===k)).length;
  modal(`<div class="mdl wide"><div class="mt"><div class="ic run">${ic('user')}</div><div><h3>${UF.isNew?'사용자 추가':'사용자 편집'}</h3><p>${UF.isNew?'계정을 만들고 접속할 클러스터와 권한을 정합니다.':`<b class="m">${esc(UF.id)}</b> 의 정보와 클러스터 권한을 바꿉니다.`}</p></div></div>
  <div class="mb form">
    <div class="fsec">계정</div>
    <div class="row"><b>아이디 *</b><div>${UF.isNew?`<input class="fi m" data-uf="id" id="uId" value="${esc(UF.id)}" placeholder="예: hong.gd" spellcheck="false" autocomplete="off"><div class="fe" id="ueId"></div>`:`<span class="m">${esc(UF.id)}</span>`}</div></div>
    <div class="row"><b>이름 *</b><div><input class="fi" data-uf="name" id="uName" value="${esc(UF.name)}" placeholder="홍길동"><div class="fe" id="ueName"></div></div></div>
    <div class="row"><b>이메일</b><div><input class="fi" data-uf="email" id="uEmail" value="${esc(UF.email||'')}" placeholder="선택 — 비밀번호 초기화 안내에 씀" spellcheck="false"><div class="fe" id="ueEmail"></div></div></div>
    <div class="row"><b>역할</b><div><div class="seg"><button class="${UF.role==='user'?'on':''}" data-urole="user">일반 사용자</button><button class="${UF.role==='admin'?'on':''}" data-urole="admin">관리자</button></div>${me?'<div class="fh">자기 자신의 역할은 바꿀 수 없습니다.</div>':''}</div></div>
    <div class="fsec">클러스터 권한</div>
    ${UF.role==='admin'?`<div class="note run" style="margin-top:0">${ic('shield','s')}<div><b>관리자는 모든 클러스터에 읽기·쓰기 권한이 있습니다</b><span>클러스터 관리·사용자 관리 화면에도 들어갈 수 있습니다. 클러스터 자체가 읽기 전용이면 관리자도 읽기만 됩니다.</span></div></div>`
    :`<div class="upl">${CL.map(c=>`<div class="upr"><div><b class="m">${esc(c.name)}</b>${envChip(c.env)}${c.ro?'<span class="chip warn">클러스터 읽기 전용</span>':''}<small>${esc(c.desc||c.server||'')}</small></div><div class="seg sm">${PERM.map(([v,l])=>`<button class="${(UF.g[c.id]||'')===v?'on':''}" data-ug="${c.id}|${v}">${l}</button>`).join('')}</div></div>`).join('')}</div>
      <div class="fh">${cnt?`클러스터 ${cnt}개를 쓸 수 있습니다.`:'<span style="color:var(--bad)">클러스터를 하나도 주지 않으면 이 사용자는 로그인할 수 없습니다.</span>'}</div>`}
    ${UF.isNew&&sim.fixture?`<div class="fsec">임시 비밀번호</div><div class="row"><b>비밀번호</b><div><div class="tpw"><span class="m" id="uPw">${esc(UF.pw)}</span><button class="btn s" data-ux="regen">${ic('refresh','s')}다시 만들기</button><button class="btn s" data-ux="copy">${ic('copy','s')}복사</button></div>
      <div class="fh">사용자에게 따로 전해 주세요. 첫 로그인 때 비밀번호를 바꾸라고 안내합니다.</div></div></div>`:''}
    <div class="opt ${UF.on?'on':''}" data-uon style="margin-top:12px;${me?'opacity:.5':''}"><span class="ck">${UF.on?'✓':''}</span><div><b>계정 사용</b><span>${me?'자기 자신은 중지할 수 없습니다.':'끄면 권한은 그대로 두고 로그인만 막습니다.'}</span></div></div>
  </div>
  <div class="mf"><span class="sp"></span><button class="btn" data-m="close">취소</button><button class="btn p" data-ux="save">${UF.isNew?'추가':'저장'}</button></div></div>`,{form:1});
  if(UF.isNew)setTimeout(()=>$('#uId')?.focus(),0);
}

export function uValidate(){
  const e={};
  if(UF.isNew){if(!/^[a-z][a-z0-9._-]{2,31}$/.test(UF.id))e.Id='영문 소문자로 시작하는 3~32자 (소문자·숫자·. _ -)';else if(USERS.some(u=>u.id===UF.id))e.Id='이미 있는 아이디입니다.'}
  if(!UF.name.trim())e.Name='이름을 넣으세요.';
  if(UF.email&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(UF.email))e.Email='이메일 형식이 아닙니다.';
  ['Id','Name','Email'].forEach(k=>{const el=$('#ue'+k);if(el)el.textContent=e[k]||'';$('#u'+k)?.classList.toggle('err',!!e[k])});
  return !Object.keys(e).length;
}

export async function uSave(){
  if(!uValidate())return;
  const v={name:UF.name.trim(),email:UF.email||'',role:UF.role,on:UF.on};
  if(UF.isNew){
    const r=await api.users.create({id:UF.id,...v,grants:UF.role==='admin'?{}:UF.g,pw:sim.fixture?UF.pw:undefined});
    if(failed(r,'추가하지 못했습니다'))return;
    if(!UF.on&&!sim.fixture)await api.users.patch(UF.id,{on:false});
    await loadLists();closeModal();renderAdmin();renderAdminRail();renderCl(true);
    if(sim.fixture)toast(`${UF.id} 추가했습니다`);else tempPwModal(r.json.user,r.json.tempPassword,'계정을 만들었습니다');
    return;
  }
  const old=USERS.find(u=>u.id===UF.id);
  const r=await api.users.patch(UF.id,sim.fixture?{...v,g:UF.g}:v);
  if(failed(r,'저장하지 못했습니다'))return;
  if(!sim.fixture&&UF.role!=='admin')for(const c of CL){const a=old.g?.[c.id]||'',b=UF.g[c.id]||'';if(a!==b){const g=await api.users.grant(UF.id,c.id,b||'none');if(failed(g,'권한을 바꾸지 못했습니다'))break}}
  await loadLists();closeModal();renderAdmin();renderAdminRail();renderCl(true);toast(`${UF.id} 저장했습니다`);
}

/** 서버가 만든 임시 비밀번호를 한 번만 보여 준다 (다시 볼 수 없다) */
export function tempPwModal(u,pw,title){
  modal(`<div class="mdl"><div class="mt"><div class="ic warn">${ic('key')}</div><div><h3>${esc(title)}</h3><p><b>${esc(u.name)}</b> (<span class="m">${esc(u.id)}</span>) 의 임시 비밀번호입니다.</p></div></div>
    <div class="mb"><div class="tpw"><span class="m" id="uPw">${esc(pw)}</span><button class="btn s" data-ux="copy">${ic('copy','s')}복사</button></div>
    <div class="fh" style="margin-top:8px">이 창을 닫으면 다시 볼 수 없습니다. 사용자에게 따로 전해 주세요. 첫 로그인 때 비밀번호를 바꿔야 합니다.</div></div>
    <div class="mf"><span class="sp"></span><button class="btn p" data-m="close">확인</button></div></div>`,{form:1});
}

export function uReset(u){
  const pw=sim.fixture?genPw():'';
  modal(`<div class="mdl"><div class="mt"><div class="ic warn">${ic('key')}</div><div><h3>비밀번호 초기화</h3><p><b>${esc(u.name)}</b> (<span class="m">${esc(u.id)}</span>) 에게 새 임시 비밀번호를 줍니다.</p></div></div>
    <div class="mb">${sim.fixture?`<div class="tpw"><span class="m" id="uPw">${pw}</span><button class="btn s" data-ux="copy">${ic('copy','s')}복사</button></div>`:''}
    <div class="fh" style="margin-top:8px">${sim.fixture?'':'새 임시 비밀번호는 초기화한 뒤 한 번만 보여 줍니다. '}지금 비밀번호는 바로 못 쓰게 되고, 다음 로그인 때 새 비밀번호로 바꾸라고 안내합니다.</div></div>
    <div class="mf"><span class="sp"></span><button class="btn" data-m="close">취소</button><button class="btn p" data-ux="reset" data-id="${u.id}" data-npw="${pw}">초기화</button></div></div>`,{form:1});
}

export function uDelete(u){
  modal(`<div class="mdl"><div class="mt"><div class="ic bad">${ic('trash')}</div><div><h3>사용자 삭제</h3><p><b>${esc(u.name)}</b> (<span class="m">${esc(u.id)}</span>) 계정과 클러스터 권한을 지웁니다. 되돌릴 수 없습니다.</p></div></div>
    <div class="mb"><div class="note run" style="margin-top:0">${ic('shield','s')}<div><b>잠시 막기만 하려면</b><span>삭제 대신 「사용 중지」를 쓰면 권한은 그대로 두고 로그인만 막습니다.</span></div></div></div>
    <div class="mf"><span class="sp"></span><button class="btn" data-m="close">취소</button><button class="btn d" data-ux="del" data-id="${u.id}">삭제</button></div></div>`,{form:1});
}

export function usersClick(t,d){
  if(d.demo){const p=sim.demoAccounts.find(x=>x[0]===d.demo);$('#lgId').value=d.demo;$('#lgPw').value=p[1];$('#lgPw').focus();return true}
  if(d.ue){uForm(USERS.find(u=>u.id===d.ue));return true}
  if(d.um){uMenu(d.um,t);return true}
  if(d.urole){if(!UF.isNew&&UF.id===ACC.id){toast('자기 자신의 역할은 바꿀 수 없습니다');return true}UF.role=d.urole;renderUForm();return true}
  if(d.ug){const [cid,v]=d.ug.split('|');if(v)UF.g[cid]=v;else delete UF.g[cid];renderUForm();return true}
  if(d.uon!==undefined){if(!UF.isNew&&UF.id===ACC.id){toast('자기 자신은 중지할 수 없습니다');return true}UF.on=!UF.on;renderUForm();return true}
  if(d.ux==='add'){uForm(null);return true}
  if(d.ux==='regen'){UF.pw=genPw();$('#uPw').textContent=UF.pw;return true}
  if(d.ux==='copy'){copyText($('#uPw').textContent,'임시 비밀번호를 복사했습니다');return true}
  if(d.ux==='save'){uSave();return true}
  if(d.ux==='reset'){uResetGo(USERS.find(x=>x.id===d.id),d.npw);return true}
  if(d.ux==='del'){uDelGo(USERS.find(x=>x.id===d.id));return true}
  return false;
}

async function uResetGo(u,npw){
  const r=await api.users.reset(u.id,npw?{pw:npw}:{});if(failed(r,'초기화하지 못했습니다'))return;
  await loadLists();closeModal();renderAdmin();
  if(sim.fixture)toast(`${u.id} 비밀번호를 초기화했습니다`);else tempPwModal(u,r.json.tempPassword,'비밀번호를 초기화했습니다');
}

async function uDelGo(u){
  const r=await api.users.remove(u.id);if(failed(r,'지우지 못했습니다'))return;
  await loadLists();closeModal();renderAdmin();renderAdminRail();toast(`${u.id} 계정을 지웠습니다`);
}
