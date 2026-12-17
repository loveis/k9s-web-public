// 알림 설정·알림함을 실제 서버 API 와 WS 로 잇는 함수 모음 (fixture 모드는 쓰지 않는다)
import {INB,INB_MAX,NT} from '../data/store.js';
import {api} from '../data/api.js';
import {sim} from '../data/sim.js';
import {ACC,isAdm} from '../auth/accounts.js';
import {NSEV} from './settings.js';
import {nRefresh} from './inbox.js';
import {toast} from '../views/modals.js';
import {mergeItem,normItem} from './pure.js';

/** WS {t:'inbox'} 수신: 벨을 울리고 (탭이 가려져 있고 권한이 있으면) 브라우저 알림을 띄운다 */
export function onInboxPush(raw){
  const {isNew,prevRead}=mergeItem(INB,raw,ACC?.id,INB_MAX),n=INB.find(x=>x.id===String(raw.id));
  if(n&&n.rd.length===0&&(isNew||prevRead)){
    const b=document.querySelector('#bellBtn');if(b){b.classList.remove('ring');void b.offsetWidth;b.classList.add('ring')}
    if(document.hidden&&n.ch.includes('browser')&&typeof Notification!=='undefined'&&Notification.permission==='granted')new Notification(`[${NSEV[n.sev][0]}] ${n.title}`,{body:n.body});
  }
  nRefresh();
}

export async function loadInbox(){
  if(sim.fixture)return;
  const r=await api.inbox.list();if(r.status!==200)return;
  INB.splice(0,INB.length,...r.json.items.map(n=>normItem(n,ACC?.id)));nRefresh();
}

/** 관리자만: 규칙·채널·정책을 서버에서 받아 NT 에 싣는다 */
export async function loadNotify(){
  if(sim.fixture)return false;
  if(!isAdm()){ // 비관리자: 내 알림 받기 설정 화면에 쓸 유효 규칙 목록(관리자가 끈 규칙)과 개인 설정 허용 여부
    const m=await api.myNotify();
    if(m.status===200){NT.rules=m.json.rules;NT.pol={...NT.pol,self:m.json.policy.self}}
    return false;
  }
  const r=await api.notify.get();if(r.status!==200)return false;
  Object.assign(NT,{rules:r.json.rules,ch:r.json.channels,pol:r.json.policy,tz:r.json.timezone});
  return true;
}

export async function readOne(n){
  if(sim.fixture)return;
  api.inbox.read(n.id);
}

export async function unreadOne(n){
  const r=await api.inbox.unread(n.id);
  if(r.status!==200)return toast(r.json.message||'안 읽음으로 바꾸지 못했습니다');
  n.rd=n.rd.filter(x=>x!==ACC.id);nRefresh();
}

export async function readAll(){
  const r=await api.inbox.readAll();
  if(r.status!==200)return toast(r.json.message||'읽음으로 바꾸지 못했습니다');
  INB.forEach(n=>{if(!n.rd.length)n.rd=[ACC.id]});nRefresh();toast('알림을 모두 읽음으로 바꿨습니다');
}

export async function resolveOne(n){
  const r=await api.inbox.resolve(n.id);
  if(r.status!==200)return toast(r.json.message||'해결로 표시하지 못했습니다');
  mergeItem(INB,r.json.n,ACC.id,INB_MAX);nRefresh();toast('해결로 표시했습니다');
}

/** 개인 끄기 토글. 서버가 거부하면(높음·관리자가 막음) 문구를 그대로 보인다 */
export async function toggleMute(rule,title){
  const on=!(ACC.mute||{})[rule],r=await api.mute(rule,on);
  if(r.status!==200)return toast(r.json.message||'설정을 바꾸지 못했습니다');
  ACC.mute=r.json.mute;await loadInbox();
  if(title)toast(on?`「${title}」 알림을 이제 받지 않습니다`:`「${title}」 알림을 다시 받습니다`);
}
