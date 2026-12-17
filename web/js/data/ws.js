// /ws 다중화 연결: 클러스터의 리소스 14종을 구독해 store 에 반영하고, 끊기면 1s→30s 지수 백오프로 다시 잇는다
import {applyDel,applySnap,applyUp,clearCluster,relink} from './store.js';

export const WS_KINDS=['pods','deploy','sts','ds','jobs','cronjobs','svc','ing','cm','secrets','pvc','nodes','ns','events'];
export const BACKOFF_MIN=1000,BACKOFF_MAX=30000,RENDER_MS=2000;

const h={onInbox:()=>{},onRender:()=>{},onStatus:()=>{},onExpired:()=>{},onCluster:()=>{},onClusterErr:()=>{},onProbe:()=>{}};
let sock=null,want=null,delay=BACKOFF_MIN,retryTimer=null,up=false,everUp=false,stopped=true;
export const kindState={};

/** 렌더 스로틀: 증분(up/del)은 2초에 한 번만 화면을 다시 그린다 */
let last=0,tm=null;
export function throttledRender(){
  if(tm)return;
  tm=setTimeout(()=>{tm=null;last=Date.now();relink();h.onRender()},Math.max(0,last+RENDER_MS-Date.now()));
}
let snapTm=null;
const snapRender=()=>{if(snapTm)return;snapTm=setTimeout(()=>{snapTm=null;last=Date.now();relink();h.onRender()},120)};

export const nextDelay=d=>Math.min(BACKOFF_MAX,d*2);
export const isUp=()=>up;

function open(){
  if(stopped||sock)return;
  const proto=location.protocol==='https:'?'wss:':'ws:';
  const s=sock=new WebSocket(`${proto}//${location.host}/ws`);
  let opened=false;
  s.onopen=()=>{opened=true};
  s.onmessage=ev=>{
    let m;try{m=JSON.parse(ev.data)}catch{return}
    if(m.t==='hello'){
      const re=everUp;everUp=true;delay=BACKOFF_MIN;up=true;h.onStatus(re?'recovered':'up',{});
      subscribeAll();return;
    }
    if(m.t==='session-expired'){stop();h.onExpired();return}
    if(m.t==='inbox'){h.onInbox(m.n);return}
    if(m.t==='cluster'){h.onCluster(m.cluster);return}
    if(m.t==='err'){if(m.status===404||m.status===403)h.onClusterErr(m);return}
    if(m.cid!==want)return;
    if(m.t==='snap'){kindState[m.kind]=m.state;applySnap(m.kind,m.rows);snapRender()}
    else if(m.t==='up'){applyUp(m.kind,m.row);throttledRender()}
    else if(m.t==='del'){applyDel(m.kind,m.row);throttledRender()}
    else if(m.t==='state'){kindState[m.kind]=m.state;throttledRender()}
  };
  s.onclose=ev=>{
    if(sock===s)sock=null;
    const wasUp=up;up=false;
    if(stopped)return;
    if(ev.code===4401){stop();h.onExpired();return}
    if(wasUp||!opened)h.onStatus('down',{everUp});
    if(!opened)h.onProbe(); // 업그레이드가 거절되면 브라우저는 이유를 알려 주지 않으므로 /api/me 로 세션 만료·임시 비밀번호를 확인한다
    retryTimer=setTimeout(()=>{retryTimer=null;open()},delay);
    delay=nextDelay(delay);
  };
  s.onerror=()=>{};
}

function subscribeAll(){
  if(!sock||sock.readyState!==1||!want)return;
  for(const kind of WS_KINDS)sock.send(JSON.stringify({op:'sub',cid:want,kind,ns:'all'}));
}

/** 연결을 시작한다 (이미 시작했으면 구독 클러스터만 바꾼다) */
export function startLive(handlers){
  Object.assign(h,handlers);
  stopped=false;
  if(!sock&&!retryTimer)open();
}
export function watchCluster(cid){
  if(want===cid)return;
  if(sock&&sock.readyState===1&&want)for(const kind of WS_KINDS)sock.send(JSON.stringify({op:'unsub',cid:want,kind,ns:'all'}));
  want=cid;clearCluster();for(const k of Object.keys(kindState))delete kindState[k];
  subscribeAll();
}
export function stop(){
  stopped=true;want=null;up=false;everUp=false;delay=BACKOFF_MIN;
  clearTimeout(retryTimer);retryTimer=null;
  if(sock){const s=sock;sock=null;try{s.close()}catch{/* 이미 닫힘 */}}
}
