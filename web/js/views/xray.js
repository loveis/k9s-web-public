// XRay 리소스 관계 트리
import {$,ageS,clamp,esc,ic,nowM} from '../core/util.js';
import {CMS,CRONS,INGS,JOBS,PODS,PVCS,SECS,SVCS,W} from '../data/store.js';
import {api} from '../data/api.js';
import {sim} from '../data/sim.js';
import {age,podOk,podReady,podSt,stChip,wPods,wReady} from '../core/calc.js';
import {S,curRows} from '../core/state.js';
import {renderKeys} from './render.js';
import {openDrawerFor,tabsFor} from './drawer.js';
import {act,drill,go} from '../core/nav.js';
/* ───────── XRay: 리소스 관계 트리 ───────── */
/* 실제 서버: 서버가 만든 트리를 받아 store 행에 이어 붙인다 (fixture 모드는 아래 디자인 생성기를 그대로 쓴다) */
let XD={root:'',cid:'',roots:[],at:0,busy:false};
const REF_ARR={pods:PODS,jobs:JOBS,cronjobs:CRONS,svc:SVCS,ing:INGS,cm:CMS,secrets:SECS,pvc:PVCS,deploy:W,sts:W,ds:W};
function xLink(n){
  const f=n.ref;
  if(f){const row=(REF_ARR[f.kind]||[]).find(r=>r.ns===f.ns&&r.name===f.name&&(!W.includes(r)||r.kind===f.kind));if(row)f.row=row;else delete n.ref}
  n.children.forEach(xLink);return n;
}
/** 서버 트리를 새로 받는다. 2초 안에는 다시 받지 않는다 (WS 갱신 → refresh → renderXrTree 가 부를 때마다 스로틀) */
export async function xrFetch(){
  if(sim.fixture||XD.busy||!S.cluster)return;
  const root=S.xr.root;
  if(XD.root===root&&XD.cid===S.cluster&&Date.now()-XD.at<2000)return;
  XD.busy=true;
  const r=await api.xray(S.cluster,root);
  const same=XD.root===root&&XD.cid===S.cluster;
  XD={root,cid:S.cluster,roots:r.status===200?r.json.roots.map(xLink):same?XD.roots:[],at:Date.now(),busy:false};
  if(S.view==='xray')renderXrTree();
}
const real=(root,design)=>()=>sim.fixture?design():XD.root===root&&XD.cid===S.cluster?XD.roots:[];
export const XR={deploy:['Deployments',real('deploy',()=>W.filter(w=>w.kind==='deploy').map(xWl))],sts:['StatefulSets',real('sts',()=>W.filter(w=>w.kind==='sts').map(xWl))],
  ds:['DaemonSets',real('ds',()=>W.filter(w=>w.kind==='ds').map(xWl))],svc:['Services',real('svc',()=>SVCS.map(s=>xSvc(s,'',true)))],cronjobs:['CronJobs',real('cronjobs',()=>CRONS.map(xCron))]};

export const XK={deploy:['Deployment','layers','g-wl'],rs:['ReplicaSet','layers','g-wl'],sts:['StatefulSet','db','g-wl'],ds:['DaemonSet','grid','g-wl'],pods:['Pod','cube','g-wl'],
  container:['Container','box','g-wl'],cronjobs:['CronJob','clock','g-wl'],jobs:['Job','play','g-wl'],svc:['Service','globe','g-net'],ing:['Ingress','route','g-net'],
  cm:['ConfigMap','file','g-cfg'],secrets:['Secret','key','g-cfg'],pvc:['PVC','disk','g-sto'],sa:['ServiceAccount','user','g-cl']};

export const SEV={bad:3,warn:2,run:1,ok:0,wait:0};

export const SEC_REF={postgres:['postgres-credentials'],opensearch:['opensearch-admin'],grafana:['grafana-admin'],'udf-sandbox':['udf-api-key'],'web-portal':['acme-tls'],'api-gateway':['acme-tls']};

export const PVC_REF={'risk-engine':'shared-nas',collector:'shared-nas',grafana:'grafana','udf-sandbox':'udf-cache'};

export const xn=(id,kind,name,st,o={})=>({id,kind,name,st,chip:'',meta:'',children:[],...o});

export function xPod(p,pid){
  const id=pid+'/po:'+p.name,ps=podSt(p),wn=p.w.name;
  const ch=p.ctn.map((c,i)=>{const bad=i===0&&ps==='bad';
    return xn(id+'/c:'+c.name,'container',c.name,bad?'bad':p.status==='Completed'?'wait':ps==='ok'||i>0?'ok':ps,
      {chip:bad?p.status:'',meta:`<span class="m">${esc(c.image)}</span>${i===0&&p.restarts?` · 재시작 ${p.restarts}`:''}`,ref:{kind:'pods',row:p,ctn:i,tab:'logs'}})});
  CMS.filter(c=>c.ns===p.ns&&c.name!=='kube-root-ca.crt'&&c.name.startsWith(wn)).forEach(c=>ch.push(xn(id+'/cm:'+c.name,'cm',c.name,'ok',{meta:`data ${esc(c.data)} · env 로 주입`,ref:{kind:'cm',row:c}})));
  SECS.filter(x=>x.ns===p.ns&&((SEC_REF[wn]||[]).includes(x.name)||(x.name==='regcred'&&p.ns.startsWith('acme')))).forEach(x=>ch.push(xn(id+'/sec:'+x.name,'secrets',x.name,'ok',{meta:x.name==='regcred'?'imagePullSecrets':x.type,ref:{kind:'secrets',row:x}})));
  PVCS.filter(v=>v.ns===p.ns&&(v.name===`data-${p.name}`||(p.w.kind==='sts'&&v.name.endsWith('-'+p.name))||PVC_REF[wn]===v.name)).forEach(v=>
    ch.push(xn(id+'/pvc:'+v.name,'pvc',v.name,v.st==='Bound'?'ok':'warn',{chip:v.st==='Bound'?'':v.st,meta:`${esc(v.cap)} · ${esc(v.acc)} · ${esc(v.sc)}`,ref:{kind:'pvc',row:v}})));
  ch.push(xn(id+'/sa','sa','default','ok',{meta:'토큰 자동 마운트'}));
  return xn(id,'pods',p.name,ps==='run'?'run':ps,{chip:p.status,meta:`${podReady(p).join('/')} ready · <span class="m">${esc(p.node)}</span> · ${age(p)}`,ref:{kind:'pods',row:p},children:ch});
}

export function xSvc(s,pid,withPods){
  const id=(pid?pid+'/':'')+'svc:'+s.ns+'/'+s.name,eps=s.w?wPods(s.w).filter(podOk):[];
  const ch=INGS.filter(i=>i.ns===s.ns&&i.name===s.w?.name).map(i=>xn(id+'/ing:'+i.name,'ing',i.hosts,'ok',{meta:`${i.tls?'https':'http'} · ${esc(i.addr)} → ${esc(s.name)}:${esc(s.w.ports[0])}`,ref:{kind:'ing',row:i}}));
  if(withPods&&s.w)ch.unshift(...wPods(s.w).map(p=>xPod(p,id)));
  return xn(id,'svc',s.name,s.w&&!eps.length?'bad':'ok',{ns:s.ns,chip:s.type,meta:`<span class="m">${esc(s.cip)} · ${esc(s.ports)}</span>${s.w?` · endpoints ${eps.length}`:' · 셀렉터 없음'}`,ref:{kind:'svc',row:s},children:ch});
}

export function xWl(w){
  const id=w.kind+':'+w.ns+'/'+w.name,k=wReady(w),pods=wPods(w).map(p=>xPod(p,id));
  const ch=w.kind==='deploy'?[xn(id+'/rs','rs',`${w.name}-${w.hash}`,k<w.rep?'bad':'ok',{chip:`${k}/${w.rep}`,meta:`revision ${w.gen} · 현재 레플리카셋`,children:pods})]:pods;
  SVCS.filter(s=>s.w===w).forEach(s=>ch.push(xSvc(s,id,false)));
  return xn(id,w.kind,w.name,k<w.rep?'bad':'ok',{ns:w.ns,chip:`${k}/${w.rep}`,meta:`<span class="m">${esc(w.image)}</span>`,ref:{kind:w.kind,row:w},children:ch});
}

export function xCron(c){
  const id='cj:'+c.ns+'/'+c.name;
  const js=JOBS.filter(j=>j.cron===c).sort((a,b)=>b.born-a.born).map(j=>{const jid=id+'/job:'+j.name;
    return xn(jid,'jobs',j.name,{Complete:'ok',Failed:'bad',Running:'run'}[j.status],{chip:j.status,meta:`${ageS(nowM()-j.born)} 전 시작`,ref:{kind:'jobs',row:j},children:PODS.filter(p=>p.w.job===j).map(p=>xPod(p,jid))})});
  return xn(id,'cronjobs',c.name,c.suspend?'wait':'ok',{ns:c.ns,chip:c.suspend?'Suspended':'',meta:`<span class="m">${esc(c.sched)}</span> · 마지막 실행 ${ageS(c.last)} 전`,ref:{kind:'cronjobs',row:c},children:js});
}

export function xWorst(n){n.worst=Math.max(SEV[n.st]||0,...n.children.map(xWorst));n.nbad=n.children.reduce((a,c)=>a+(c.kind==='pods'&&SEV[c.st]>=2?1:0)+c.nbad,0);return n.worst}

export function xRoots(){
  let rs=XR[S.xr.root][1]().filter(n=>S.ns==='all'||n.ns===S.ns);rs.forEach(xWorst);
  if(S.xr.prob)rs=rs.filter(n=>n.worst>=2);
  return rs;
}

export function xOpen(n,d,re){
  if(S.xr.tog[n.id]!==undefined)return S.xr.tog[n.id];
  if(S.xr.all!=null)return S.xr.all;
  if(re)return true;
  return d<1||(d<3&&n.worst>=3&&n.kind!=='pods')||(n.kind==='pods'&&SEV[n.st]>=3);
}

export function xFlat(){
  let re=null;if(S.filter){try{re=new RegExp(S.filter,'i')}catch(e){}}
  const keep=n=>!re||re.test(n.name)||n.children.some(keep);
  const out=[],walk=(n,d,inM)=>{const m=inM||(re&&re.test(n.name)),kids=m?n.children:n.children.filter(keep),op=kids.length&&xOpen(n,d,re);out.push({n,d,op,kids:kids.length});if(op)kids.forEach(c=>walk(c,d+1,m))};
  xRoots().filter(keep).forEach(n=>walk(n,0));
  return out;
}

export let XROWS=[];

export function renderXray(){
  $('#main').innerHTML=`<div class="mh"><div class="ttl"><div class="ic g-cl">${ic('tree')}</div>
    <div><h1>XRay<small id="cnt"></small></h1><p>리소스가 서로 어떻게 이어져 있는지 트리로 봅니다. 문제가 있는 가지는 처음부터 펼쳐 둡니다.</p></div><div class="sp"></div>
    <div class="live"><span class="dot ${S.live?'run':''}"></span><span id="liveT">${S.live?'실시간 2s':'일시정지'}</span></div>
    <label class="flt">${ic('search','s')}<input id="flt" placeholder="이름 필터 — 하위 항목까지 찾음" value="${esc(S.filter)}" spellcheck="false"><kbd>/</kbd></label></div>
    <div class="xbar"><div class="seg">${Object.entries(XR).map(([k,[t]])=>`<button class="${S.xr.root===k?'on':''}" data-xroot="${k}">${t}<em>${k}</em></button>`).join('')}</div>
      <label data-xprob><button class="sw ${S.xr.prob?'on':''}"></button>문제 있는 것만</label>
      <div class="sp"></div><button class="btn s" data-xall="1">모두 펼치기 <kbd>+</kbd></button><button class="btn s" data-xall="0">모두 접기 <kbd>−</kbd></button></div></div>
  <div class="kpis" id="kpis"></div><div class="xt" id="xt"></div>`;
  renderXrTree();renderKeys();
}

export function renderXrTree(){
  const t=$('#xt');if(!t)return;
  void xrFetch();
  const roots=xRoots(),all=[];const cnt=n=>{all.push(n);n.children.forEach(cnt)};roots.forEach(cnt);
  XROWS=xFlat();S.xr.sel=clamp(S.xr.sel,0,Math.max(0,XROWS.length-1));
  $('#cnt').textContent=`(${S.ns})[${roots.length}]`;
  $('#kpis').innerHTML=[[XR[S.xr.root][0],roots.length,''],['문제 있는 가지',roots.filter(n=>n.worst>=3).length,'bad'],['주의',roots.filter(n=>n.worst===2).length,'warn'],
    ['연결된 파드',all.filter(n=>n.kind==='pods').length,'ok'],['전체 노드',all.length,'']].map(([l,v,c])=>`<div class="kpi ${c}"><b>${v}</b><span>${l}</span></div>`).join('')+
    `<div class="xlg">${[['Workload','g-wl'],['Network','g-net'],['Config','g-cfg'],['Storage','g-sto']].map(([l,c])=>`<span><i class="${c}"></i>${l}</span>`).join('')}</div>`;
  const st=t.scrollTop,re=S.filter?(()=>{try{return new RegExp('('+S.filter+')','ig')}catch(e){return null}})():null;
  t.innerHTML=XROWS.length?XROWS.map(({n,d,op,kids},i)=>{const[kl,ki,kc]=XK[n.kind];let nm=esc(n.name);if(re)nm=nm.replace(re,'<mark>$1</mark>');
    const cc={ok:'ok',bad:'bad',warn:'warn',run:'run',wait:'wait'}[n.st];
    return `<div class="xr d${d} ${SEV[n.st]>=3?'bad':''} ${i===S.xr.sel?'sel':''}" data-xi="${i}" style="--d:${d}">
      <span class="xg"></span><button class="xc ${op?'op':''} ${kids?'':'lf'}" ${kids?`data-xt="${esc(n.id)}"`:''}>${ic('chev','s')}</button>
      <span class="xk ${kc}">${ic(ki,'s')}</span><span class="xl">${kl}</span><b>${nm}</b>
      ${n.ns&&d===0&&S.ns==='all'?`<span class="chip mo">${esc(n.ns)}</span>`:''}${n.chip?stChip(n.chip,cc):`<span class="dot ${cc==='wait'?'':cc}"></span>`}
      <span class="xm">${n.meta}</span>${!op&&n.nbad?`<span class="xw">문제 ${n.nbad}</span>`:''}${!op&&kids?`<span class="xn">${kids}</span>`:''}<button class="kb" data-ctx="x${i}" title="메뉴 (우클릭 · m)">${ic('more','s')}</button></div>`}).join('')
    :`<div class="none"><b>표시할 항목이 없습니다</b>${S.filter?'필터에 맞는 리소스가 없어요. <kbd>Esc</kbd> 로 지웁니다.':S.xr.prob?'문제 있는 리소스가 없어요.':''}</div>`;
  t.scrollTop=st;
}

export function xrScroll(){$('#xt .xr.sel')?.scrollIntoView({block:'nearest'})}

export function xrToggle(id){const r=XROWS.find(x=>x.n.id===id);if(!r)return;S.xr.tog[id]=!r.op;renderXrTree()}

export function xrFollow(){if(!S.dr)return;const n=XROWS[S.xr.sel]?.n;if(n?.ref&&n.ref.row!==S.dr.row){const tab=tabsFor(n.ref.kind).includes(S.dr.tab)?S.dr.tab:'describe';openDrawerFor(n.ref.kind,n.ref.row,tab,n.ref.ctn||0)}}

export function xrEnter(){const r=XROWS[S.xr.sel];if(!r)return;if(r.kids&&!r.op)return xrToggle(r.n.id);const f=r.n.ref;if(f)openDrawerFor(f.kind,f.row,f.tab||'describe',f.ctn||0);else if(r.kids)xrToggle(r.n.id)}

export function xrDrill(){const{kind,row}=S.dr;go(kind);const i=curRows().indexOf(row);if(i<0)return;S.sel=i;drill()}

export const XR_KEYS=['enter:toggle','lr:fold','+-:all','d:describe','l:logs','y:yaml','^d:delete'];

export function xrKey(k){
  const r=XROWS[S.xr.sel],f=r?.n.ref;
  const mv=i=>{S.xr.sel=clamp(i,0,XROWS.length-1);renderXrTree();xrScroll();xrFollow();return true};
  switch(k){
    case'j':case'ArrowDown':return mv(S.xr.sel+1);
    case'k':case'ArrowUp':return mv(S.xr.sel-1);
    case'g':return mv(0);case'G':return mv(XROWS.length-1);
    case'Enter':xrEnter();return true;
    case'ArrowRight':if(r?.kids&&!r.op)xrToggle(r.n.id);else if(r?.op)mv(S.xr.sel+1);return true;
    case'ArrowLeft':{if(!r)return true;if(r.op){xrToggle(r.n.id);return true}for(let i=S.xr.sel-1;i>=0;i--)if(XROWS[i].d<r.d)return mv(i);return true}
    case'+':case'=':S.xr.all=true;S.xr.tog={};renderXrTree();return true;
    case'-':S.xr.all=false;S.xr.tog={};renderXrTree();return true;
    case'd':case'y':if(f)openDrawerFor(f.kind,f.row,k==='d'?'describe':'yaml',f.ctn||0);return true;
    case'l':if(f?.kind==='pods'||f?.kind==='jobs')openDrawerFor(f.kind,f.row,'logs',f.ctn||0);return true;
    case'^d':if(f){openDrawerFor(f.kind,f.row,'describe');act('delete')}return true;
  }
  return false;
}
