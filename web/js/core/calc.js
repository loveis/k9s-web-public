// 파드·노드 상태와 사용량을 계산하는 도우미
import {ageS,clamp,esc,nowM} from './util.js';
import {PODS} from '../data/store.js';
import {sim} from '../data/sim.js';
/* ───────── 계산 도우미 ───────── */
export const podReady=p=>{if(p.ready)return p.ready;const t=p.ctn.length;const r=p.status==='Running'?t:p.status==='CrashLoopBackOff'?t-1:0;return [r,t]};

export const podSt=p=>({Running:'ok',Completed:'wait',Pending:'warn',ContainerCreating:'run',Terminating:'warn'}[p.status]||(/^(Init:\d|PodInitializing)/.test(p.status)?'warn':'bad'));

export const podOk=p=>p.status==='Running';

export const pctC=p=>{const r=p.cr||p.w.cr;return r&&p.cpu!=null?Math.round(p.cpu/r*100):null};

export const pctM=p=>{const r=p.mr||p.w.mr;return r&&p.mem!=null?Math.round(p.mem/r*100):null};

export const wPods=w=>PODS.filter(p=>p.w===w);

export const wReady=w=>wPods(w).filter(p=>p.status==='Running'&&podReady(p)[0]===p.ctn.length).length;

export const nodePods=n=>PODS.filter(p=>p.node===n.name&&!['Completed','Error'].includes(p.status));

export const nodeUse=n=>{const ps=nodePods(n);const base=sim.fixture?(n.roles==='control-plane'?620:180):0;
  return {cpu:ps.reduce((a,p)=>a+(p.cpu||0),base),mem:ps.reduce((a,p)=>a+(p.mem||0),base*3),rcpu:ps.reduce((a,p)=>a+(p.cr||p.w.cr||0),0),rmem:ps.reduce((a,p)=>a+(p.mr||p.w.mr||0),0),pods:ps.length}};

export const lvl=v=>v>=90?'bad':v>=70?'warn':'';

export const barH=v=>v==null?'<span class="t">n/a</span>':`<span class="bar"><i class="${lvl(v)}" style="width:${clamp(v,2,100)}%"></i></span><span class="pct">${v}%</span>`;

export const stChip=(s,c)=>`<span class="chip ${c}">${esc(s)}</span>`;

export const fmtCpu=m=>m==null?'n/a':m>=1000?(m/1000).toFixed(2):m+'m';

export const fmtMem=m=>m==null?'n/a':m>=1024?(m/1024).toFixed(1)+'Gi':m+'Mi';

export const age=o=>ageS(nowM()-(o.born??-o.ageM));
