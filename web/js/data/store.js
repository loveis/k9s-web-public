// 화면이 읽는 전역 배열(NODES·PODS·…)과 서버 정규화 행 → 디자인 행 모양 변환. 배열은 항상 제자리에서 바꿔 참조가 유지된다.
import {T0} from '../core/util.js';
import {NCH,defaultNotify} from '../notify/defaults.js';

export const NODES=[],NSL=[],NS_AGE={},W=[],PODS=[],JOBS=[],CRONS=[],SVCS=[],INGS=[],CMS=[],SECS=[],PVCS=[],EVENTS=[];
export const USERS=[],CL=[],AUD=[],INB=[];
export const NT=defaultNotify();

const set=(arr,items)=>{arr.splice(0,arr.length,...items)};
/** 밀리초 시각 → 디자인 시간축(분, 페이지 로드 기준 상대값) */
const min=ms=>(ms-T0)/60000;
const minAgo=ms=>ms?(Date.now()-ms)/60000:null;

/* ───── fixture 모드: 디자인 데이터 객체를 그대로 싣는다 ───── */
export function loadDesign(d){
  for(const k of ['NODES','NSL','W','PODS','JOBS','CRONS','SVCS','INGS','CMS','SECS','PVCS','EVENTS'])set({NODES,NSL,W,PODS,JOBS,CRONS,SVCS,INGS,CMS,SECS,PVCS,EVENTS}[k],d[k]);
  for(const k of Object.keys(NS_AGE))delete NS_AGE[k];
  Object.assign(NS_AGE,d.NS_AGE);
}

/** NT·AUD·INB 도 제자리 교체 (fixture 의 시드 또는 서버 값) */
export function loadExtras(x){
  if(x.NT){for(const k of Object.keys(NT))delete NT[k];Object.assign(NT,x.NT)}
  if(x.AUD)set(AUD,x.AUD);
  if(x.INB)set(INB,x.INB);
}
export const replaceUsers=l=>set(USERS,l);
export const replaceClusters=l=>set(CL,l);

/* ───── 실제 서버: 정규화 행 → 디자인 행 ───── */
const ARR={pods:PODS,deploy:W,sts:W,ds:W,jobs:JOBS,cronjobs:CRONS,svc:SVCS,ing:INGS,cm:CMS,secrets:SECS,pvc:PVCS,nodes:NODES,events:EVENTS};
const KIND={deploy:'deploy',sts:'sts',ds:'ds'};

const MAP={
  pods:r=>({kind:'pod',ns:r.ns,name:r.name,node:r.node||'<none>',restarts:r.restarts,status:r.status,born:min(r.born),ip:r.ip||'<none>',cpu:r.cpu,mem:r.mem,
    ctn:r.ctn.map(c=>({name:c.name,image:c.image,ports:(c.ports||[]).map(p=>p.port),ready:c.ready,state:c.state})),ready:r.ready,labels:r.labels,
    cr:r.ctn.reduce((a,c)=>a+(c.req?.cpu||0),0),mr:r.ctn.reduce((a,c)=>a+(c.req?.mem||0),0),
    lastTerm:r.lastTerm?{reason:r.lastTerm.reason,code:r.lastTerm.exitCode,at:minAgo(r.lastTerm.at)??0}:null,_own:r.w}),
  deploy:r=>wl(r),sts:r=>wl(r),ds:r=>wl(r),
  jobs:r=>{
    const status=r.cond?.type==='Complete'?'Complete':r.cond?.type==='Failed'?'Failed':'Running';
    const j={kind:'job',ns:r.ns,name:r.name,status,born:min(r.born),durS:r.start?Math.round(((r.done||Date.now())-r.start)/1000):0,image:'',ports:[],
      _cron:(r.ownerRefs||[]).find(o=>o.kind==='CronJob')?.name||''};
    return j;
  },
  cronjobs:r=>({ns:r.ns,name:r.name,sched:r.schedule,suspend:r.suspend,last:minAgo(r.lastSchedule),born:min(r.born),image:''}),
  svc:r=>({ns:r.ns,name:r.name,type:r.type,cip:r.cip,eip:r.eip||'<none>',born:min(r.born),selector:r.selector||{},
    ports:r.ports.map(p=>`${p.port}${p.nodePort?':'+p.nodePort:''}/${p.protocol}`).join(',')}),
  ing:r=>({ns:r.ns,name:r.name,cls:r.class,hosts:r.hosts.join(','),addr:r.addr,born:min(r.born),tls:r.tls.length>0,ports:r.tls.length?'80, 443':'80'}),
  cm:r=>({ns:r.ns,name:r.name,data:r.keys.length,born:min(r.born)}),
  secrets:r=>({ns:r.ns,name:r.name,type:r.type,data:r.keys.length,born:min(r.born),keys:r.keys}),
  pvc:r=>({ns:r.ns,name:r.name,st:r.phase,vol:r.vol,cap:r.cap,acc:(r.modes||[]).map(m=>({ReadWriteOnce:'RWO',ReadOnlyMany:'ROX',ReadWriteMany:'RWX',ReadWriteOncePod:'RWOP'}[m]||m)).join(','),sc:r.sc,born:min(r.born)}),
  nodes:r=>({name:r.name,roles:r.roles,ip:r.ip,cpuCap:r.cap.cpu||0,memCap:r.cap.mem||0,born:min(r.born),unsched:r.unsched,ready:r.ready.status==='True',ver:r.ver,
    zone:r.labels?.['topology.kubernetes.io/zone']||''}),
  events:r=>({type:r.type,reason:r.reason,kind:r.inv.kind,ns:r.ns,name:r.inv.name,msg:r.message,count:r.count,last:min(r.last)}),
};
function wl(r){
  return {kind:r.kind,ns:r.ns,name:r.name,rep:r.rep,image:(r.images||[])[0]||'',ports:[],cr:0,mr:0,sidecar:(r.images||[]).length>1,born:min(r.born),hash:'',gen:r.gen,labels:r.labels};
}

const idx={};
let dirty=false;
const m=kind=>idx[kind]||(idx[kind]=new Map());

function upsert(kind,row){
  if(kind==='ns'){if(!NSL.includes(row.name)){NSL.push(row.name);NSL.sort((a,b)=>a==='default'?-1:b==='default'?1:a.localeCompare(b))}NS_AGE[row.name]=-min(row.born);dirty=true;m('ns').set(row.uid,row.name);return}
  const arr=ARR[kind];if(!arr)return;
  const n=MAP[kind](row),mp=m(kind),o=mp.get(row.uid);
  if(o)Object.assign(o,n);else{n._uid=row.uid;mp.set(row.uid,n);arr.push(n)}
  dirty=true;
}
function remove(kind,uid){
  const mp=m(kind),o=mp.get(uid);if(o===undefined)return;
  mp.delete(uid);dirty=true;
  if(kind==='ns'){const i=NSL.indexOf(o);if(i>=0)NSL.splice(i,1);delete NS_AGE[o];return}
  const arr=ARR[kind],i=arr.indexOf(o);if(i>=0)arr.splice(i,1);
}

/** 한 종류의 전체 스냅숏: 없어진 행은 지우고 나머지는 갱신한다 */
export function applySnap(kind,rows){
  const keep=new Set(rows.map(r=>r.uid));
  for(const uid of [...m(kind).keys()])if(!keep.has(uid))remove(kind,uid);
  for(const r of rows)upsert(kind,r);
}
export const applyUp=(kind,row)=>upsert(kind,row);
export const applyDel=(kind,row)=>remove(kind,row.uid);

/** 다른 클러스터로 옮길 때 서버 유래 데이터를 비운다 */
export function clearCluster(){
  for(const a of [NODES,NSL,W,PODS,JOBS,CRONS,SVCS,INGS,CMS,SECS,PVCS,EVENTS])a.length=0;
  for(const k of Object.keys(NS_AGE))delete NS_AGE[k];
  for(const k of Object.keys(idx))delete idx[k];
  dirty=true;
}

/** 소유 관계(파드→워크로드·잡, 잡→크론잡)를 다시 잇는다. 화면을 그리기 전에 부른다. */
export function relink(){
  if(!dirty)return false;
  dirty=false;
  const wm=new Map(W.map(w=>[`${w.kind}|${w.ns}|${w.name}`,w])),cm=new Map(CRONS.map(c=>[`${c.ns}|${c.name}`,c]));
  for(const j of JOBS){
    j.cron=cm.get(`${j.ns}|${j._cron}`)||null;
    j.w=j.w||{kind:'job',ns:j.ns,name:j.name,image:j.image,cr:0,mr:0,ports:[],rep:1,job:j};
    j.w.born=j.born;
  }
  const jm=new Map(JOBS.map(j=>[`${j.ns}|${j.name}`,j]));
  for(const p of PODS){
    const o=p._own;let w=null;
    if(o&&KIND[o.kind])w=wm.get(`${o.kind}|${p.ns}|${o.name}`);
    else if(o&&o.kind==='job')w=jm.get(`${p.ns}|${o.name}`)?.w;
    if(!w){w=p._pw||(p._pw={kind:'pod',ns:p.ns,name:p.name,image:p.ctn[0]?.image||'',cr:0,mr:0,ports:[],rep:1,born:p.born})}
    p.w=w;
  }
  return true;
}

/* ───── 저장 훅·상수·알림 보조 (fixture 모드에서만 저장 훅이 채워진다. 실제 서버에서는 서버가 저장한다) ───── */
export const hooks={saveUsers(){},saveCl(){},saveAud(){},saveInb(){},saveNt(){}};
export const saveUsers=()=>hooks.saveUsers(),saveCl=()=>hooks.saveCl(),saveAud=()=>hooks.saveAud(),saveInb=()=>hooks.saveInb(),saveNt=()=>hooks.saveNt();

export const AUD_MAX=500,INB_MAX=300,MY_IP='10.20.1.'+(15+Math.floor(Math.random()*40));

export const quietNow=()=>{const p=NT.pol;if(!p.quiet)return false;const d=new Date(),x=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');return p.qf<=p.qt?x>=p.qf&&x<p.qt:x>=p.qf||x<p.qt};

export function nSentTo(r){const q=quietNow()&&!(r.sev==='high'&&NT.pol.qhigh);return ['app',...(q?[]:NCH.slice(1).map(c=>c[0]).filter(k=>NT.ch[k]?.on&&r.ch[k]))]}

/** 네임스페이스가 속한 클러스터 id (디자인: dev 네임스페이스는 dev 클러스터 알림으로 본다) */
export const nsCl=ns=>ns==='acme-dev'?'c2':'c1';
