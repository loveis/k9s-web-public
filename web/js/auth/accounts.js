// 로그인한 사용자와 클러스터 선택, 권한 판정 (계정·클러스터 목록은 서버가 소유한다)
import {$,ageS,esc} from '../core/util.js';
import {CL} from '../data/store.js';
import {api} from '../data/api.js';
import {sim} from '../data/sim.js';
import {prefs} from '../data/prefs.js';
import {watchCluster} from '../data/ws.js';
import {S} from '../core/state.js';
import {closeDrawer} from '../views/drawer.js';
import {toast} from '../views/modals.js';
import {refreshAll} from '../core/nav.js';
import {renderBell} from '../notify/inbox.js';
export let ACC=null;
export const set_ACC=v=>ACC=v;

export let AUTH=null;
export const set_AUTH=v=>AUTH=v;

S.cluster='';

S.adm={tab:'clusters'};

/* 권한: 관리자는 모든 클러스터 읽기·쓰기, 일반 사용자는 할당받은 클러스터만 (view | edit) */
export const isAdm=(u=ACC)=>u?.role==='admin';

export const perm=(c,u=ACC)=>!u||!c?'':isAdm(u)?'edit':(u.g[c.id]||'');

/** YAML 편집 가능한 종류: 일반 사용자는 pods·deploy·cm, 실제 서버의 관리자는 events 를 뺀 전부 (프로토타입 fixture 는 디자인 그대로) */
export const yamlEditable=k=>['pods','deploy','cm'].includes(k)||(!sim.fixture&&isAdm()&&!!k&&!['events','pulses','xray','admin'].includes(k));

export const myCl=()=>CL.filter(c=>perm(c));

export const curCl=()=>CL.find(c=>c.id===S.cluster)||myCl()[0]||CL[0];

export const roWhy=(c=curCl())=>c.ro?'클러스터 읽기 전용':perm(c)!=='edit'?'보기 권한만':'';

export const PERM=[['','없음'],['view','읽기 전용'],['edit','읽기·쓰기']];

export const permChip=p=>p==='edit'?'<span class="chip ok">읽기·쓰기</span>':p==='view'?'<span class="chip warn">읽기 전용</span>':'<span class="chip wait">없음</span>';

export const roleChip=u=>isAdm(u)?'<span class="chip run">관리자</span>':'<span class="chip">일반 사용자</span>';

export function pickCl(){
  const L=myCl();if(L.some(c=>c.id===S.cluster))return;
  const c=L.find(x=>x.def&&x.status!=='fail')||L.find(x=>x.status!=='fail')||L[0];if(c)selectCluster(c.id);
}

/** 보고 있는 클러스터를 바꾼다. 실제 서버에서는 그 클러스터의 리소스를 WS 로 구독한다. */
export function selectCluster(id){
  S.cluster=id;prefs.set('cur',id);
  if(!sim.fixture)watchCluster(id);
}

export const MUT=new Set(['delete','scale','restart','edit','apply','trigger','suspend','cordon']);

/** U2: 실제 서버에서는 셸·포트포워드·Secret 값 보기도 쓰기 권한이 필요하다 (프로토타입 fixture 는 디자인 그대로) */
export const mut=a=>MUT.has(a)||(!sim.fixture&&(a==='shell'||a==='pf'||a==='decode'));

/** 보호된 네임스페이스(서버가 /api/me 로 알려 준 목록)에서는 이 작업들을 서버가 403 protected_namespace 로 막는다 (읽기는 허용) */
export const PROT_MSG='보호된 네임스페이스라 변경할 수 없습니다';
const PROT_ACTS=new Set(['delete','edit','apply','decode','shell','pf']);
export const protWhy=(a,ns)=>!sim.fixture&&ns&&PROT_ACTS.has(a)&&ACC?.pns?.includes(ns)?PROT_MSG:'';

export const ENVS=[['prod','운영'],['stg','스테이징'],['dev','개발'],['local','로컬']];

export const envChip=e=>`<span class="chip ${{prod:'bad',stg:'warn',dev:'run',local:'wait'}[e]}">${e.toUpperCase()}</span>`;

export const fmtT=t=>t?new Date(t).toLocaleString('ko-KR',{dateStyle:'medium',timeStyle:'short'}):'-';

export const ago=t=>t?ageS((Date.now()-t)/60000)+' 전':'-';


/* 상단 클러스터 선택 */
export let clSig='';

export function renderCl(force){
  const c=curCl();
  if(!c){$('#ctxSel').innerHTML='';$('#ctxDot').className='dot';$('#envChip').innerHTML='';renderBell();$('#userBtn').innerHTML=ACC?esc(ACC.id[0].toUpperCase())+(ACC.tmp?'<i title="임시 비밀번호"></i>':''):'';return} // 임시 비밀번호 상태에서는 클러스터 목록을 아직 받지 못한다
  const sig=JSON.stringify(myCl().map(x=>[x.id,x.name,x.status]))+S.cluster+ACC?.id;
  if(force||sig!==clSig){clSig=sig;$('#ctxSel').innerHTML=myCl().map(x=>`<option value="${x.id}" ${x.id===c.id?'selected':''}>${esc(x.name)}${x.status==='fail'?' (연결 실패)':''}</option>`).join('')}
  $('#ctxSel').value=c.id;
  $('#ctxDot').className='dot '+({ok:'ok',fail:'bad',chk:'run'}[c.status]||'');
  $('#envChip').innerHTML=envChip(c.env)+(c.ro?`<span class="chip warn" title="삭제·편집·스케일을 막아 둔 클러스터">읽기 전용</span>`:perm(c)==='view'?`<span class="chip warn" title="이 클러스터는 조회만 할 수 있게 할당받았습니다">보기 권한</span>`:'');
  renderBell();
  $('#userBtn').innerHTML=ACC?esc(ACC.id[0].toUpperCase())+(ACC.tmp?'<i title="임시 비밀번호"></i>':''):'';
}

export async function switchCluster(id){
  const c=CL.find(x=>x.id===id);if(!c)return;
  if(!perm(c)){toast('이 클러스터에 접근 권한이 없습니다');return renderCl(true)}
  if(c.status==='fail'){toast(`${c.name} 에 연결할 수 없습니다 — 관리자 설정 › 클러스터에서 확인하세요`);return renderCl(true)}
  const r=await api.clusters.switch(c.id);
  if(r.status!==200){toast(r.json.message||'클러스터를 전환하지 못했습니다');return renderCl(true)}
  selectCluster(c.id);if(S.dr)closeDrawer();
  toast(`클러스터 전환: ${c.name}${roWhy(c)?' · '+roWhy(c):''}${sim.fixture?' (프로토타입 — 데이터는 같음)':''}`);refreshAll();
}
