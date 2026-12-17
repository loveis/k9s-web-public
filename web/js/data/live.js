// 실시간 연결의 화면 쪽 처리: 2초 스로틀 렌더, 끊김·복구 표시, 세션 만료, 임시 비밀번호 감지
import {$} from '../core/util.js';
import {CL} from './store.js';
import {api,onApiEvents} from './api.js';
import {sim} from './sim.js';
import {startLive,stop} from './ws.js';
import {S} from '../core/state.js';
import {renderTable} from '../views/render.js';
import {closeModal,modalKey,toast} from '../views/modals.js';
import {closeDrawer} from '../views/drawer.js';
import {closeCtx} from '../views/ctxmenu.js';
import {closeNp} from '../notify/inbox.js';
import {loadInbox,loadNotify,onInboxPush} from '../notify/remote.js';
import {refresh} from '../core/nav.js';
import {ACC,renderCl,set_ACC,set_AUTH} from '../auth/accounts.js';
import {LG,renderLogin,forcedPw} from '../auth/login.js';
import {goAdmin} from '../admin/admin.js';

/** 표를 다시 그린다. 입력 중이거나 모달이 열려 있으면 표만 그려 입력을 방해하지 않는다. */
export function liveRender(){
  if(!S.live||!ACC)return;
  if(!modalKey&&document.activeElement?.id!=='flt')refresh();else renderTable();
}

/** 끊김 표시(#conn). 복구되면 지우고 토스트로 알린다 */
export function connStatus(st){
  const el=$('#conn');if(!el)return;
  if(st==='down'){el.innerHTML='<div class="toast" style="bottom:92px">서버와 연결이 끊겼습니다. 다시 연결하는 중…</div>';return}
  const was=el.innerHTML!=='';el.innerHTML='';
  if(st==='recovered'||was)toast('다시 연결되었습니다');
}

/** 세션이 끝났을 때 (WS 4401 · session-expired · 401) 로그인 화면으로 돌아간다 */
export function sessionExpired(){
  if(!ACC)return;
  stop();set_ACC(null);set_AUTH(null);connStatus('up');
  closeCtx();closeNp();closeModal();if(S.dr)closeDrawer();
  LG.err='세션이 만료되었습니다. 다시 로그인하세요.';renderLogin();
}

async function probe(){
  const r=await api.me();
  if(r.status===401)sessionExpired();
  else if(r.status===200&&r.json.tmp&&ACC&&!ACC.tmp){ACC.tmp=true;goAdmin('password')}
}

/** WS 를 시작한다 (프로토타입에서는 2초 가짜 갱신을 쓰므로 하지 않는다). 임시 비밀번호 상태에서는 시작하지 않는다. */
export function beginLive(){
  if(sim.fixture||forcedPw())return;
  loadNotify();loadInbox();
  startLive({
    onRender:liveRender,onStatus:(st,x)=>{connStatus(st,x);if(st==='recovered')loadInbox()},onInbox:onInboxPush,onExpired:sessionExpired,onProbe:probe,
    onCluster:c=>{const i=CL.findIndex(x=>x.id===c.id);if(i>=0)Object.assign(CL[i],c);renderCl(true)},
    onClusterErr:m=>toast(`클러스터 데이터를 받지 못했습니다 (${m.error})`),
  });
}

/** api.js 가 401·409 를 만났을 때 부를 함수를 등록한다 */
export function wireApiEvents(){
  onApiEvents({expired:sessionExpired,mustChange:()=>{if(ACC&&!ACC.tmp){ACC.tmp=true;goAdmin('password')}}});
}
