// 행·상세 패널 컨텍스트 메뉴
import {$,clamp,esc,ic} from '../core/util.js';
import {NODES} from '../data/store.js';
import {GR,RES} from './res.js';
import {S,curRow,sing} from '../core/state.js';
import {renderTable} from './render.js';
import {objEvents,openDrawer,openDrawerFor,renderDrawer,tabsFor} from './drawer.js';
import {toast} from './modals.js';
import {act,drill,go,jumpTo,setNs,setTab} from '../core/nav.js';
import {XK,XR,XROWS,renderXrTree,xrFollow,xrToggle} from './xray.js';
import {curCl,mut,protWhy,roWhy} from '../auth/accounts.js';
import {key} from '../core/events.js';
/* ───────── 컨텍스트 메뉴 ───────── */
export const CTX={open:false,items:[],sel:0};

export const KN={pods:'pod',deploy:'deployment',sts:'statefulset',ds:'daemonset',jobs:'job',cronjobs:'cronjob',svc:'service',ing:'ingress',cm:'configmap',secrets:'secret',pvc:'pvc',nodes:'node',ns:'namespace'};

export function selRow(i){S.sel=i;renderTable();if(S.dr){S.dr.row=curRow();S.dr.edit=false;if(!tabsFor(S.view).includes(S.dr.tab))S.dr.tab='describe';renderDrawer()}}

export function copyText(t,msg){try{navigator.clipboard.writeText(t).then(()=>toast(msg),()=>toast(msg+' (복사 권한 없음 — '+t+')'))}catch(e){toast(t)}}

export function ctxItems(kind,r,node){
  const I=(g,lbl,k,icn,fn,o={})=>({g,lbl,k,ic:icn,fn,a:fn.a,...o});
  const ctn=node?.ref?.ctn||0,inX=S.view==='xray';
  const ensure=()=>{if(inX&&(!S.dr||S.dr.row!==r))openDrawerFor(kind,r,'describe',ctn)};
  const run=a=>Object.assign(()=>{ensure();act(a)},{a});
  const tab=t=>()=>{if(S.dr&&S.dr.row===r)setTab(t);else openDrawerFor(kind,r,t,ctn)};
  const L=[],run2=p=>p.status==='Running';
  if(node&&!node.ref){
    const x=XROWS.find(o=>o.n.id===node.id);
    if(x?.kids)L.push(I('트리',x.op?'접기':'펼치기','←→','chev',()=>xrToggle(node.id)),I('트리','하위 모두 펼치기','','tree',()=>{const f=n=>{S.xr.tog[n.id]=true;n.children.forEach(f)};f(node);renderXrTree()}));
    L.push(I('복사','이름 복사','','copy',()=>copyText(node.name,'이름을 복사했습니다')));
    return L;
  }
  if(node){const x=XROWS.find(o=>o.n.id===node.id);if(x?.kids)L.push(I('트리',x.op?'접기':'펼치기','←→','chev',()=>xrToggle(node.id)),I('트리','하위 모두 펼치기','','tree',()=>{const f=n=>{S.xr.tog[n.id]=true;n.children.forEach(f)};f(node);renderXrTree()}))}
  // 보기
  if(kind==='events'){L.push(I('보기','대상 리소스 열기','Enter','arrow',()=>openDrawer('describe')))}
  else{
    L.push(I('보기','Describe','d','eye',tab('describe')),I('보기','YAML 보기','y','file',tab('yaml')));
    if(kind==='pods')L.push(I('보기',node?.kind==='container'?`로그 — ${r.ctn[ctn].name}`:'로그','l','term',tab('logs')),
      I('보기','셸 열기','s','term',tab('shell'),{dis:!run2(r)&&'Running 파드에서만'}));
    if(kind==='jobs')L.push(I('보기','로그','l','term',tab('logs')));
    if(tabsFor(kind).includes('events')){const n=objEvents(kind,r).filter(e=>e.type==='Warning').length;L.push(I('보기','이벤트'+(n?` (경고 ${n})`:''),'','bell',tab('events')))}
    if(kind==='secrets')L.push(I('보기','값 디코딩해서 보기','x','key',run('decode')));
  }
  // 이동
  if(['deploy','sts','ds','jobs','nodes'].includes(kind)||(kind==='svc'&&r.w))L.push(I('이동','파드 목록','Enter','cube',run('pods')));
  if(kind==='cronjobs')L.push(I('이동','잡 목록','Enter','play',run('jobs')));
  if(kind==='ns')L.push(I('이동','이 네임스페이스로 전환','Enter','folder',()=>{setNs(r.name);go('pods')}));
  if(kind==='pods'){
    if(r.node!=='<none>')L.push(I('이동',`노드 ${r.node} 의 파드`,'','server',()=>{go('nodes');S.sel=NODES.findIndex(n=>n.name===r.node);drill()}));
    const ow=r.w.kind==='job'?['jobs',r.w.name]:[r.w.kind,r.w.name];L.push(I('이동',`소유자 ${KN[ow[0]]}/${ow[1]}`,'','layers',()=>jumpTo(ow[0],ow[1],'describe')));
  }
  if(XR[kind]&&!inX)L.push(I('이동','XRay 로 관계 보기','Shift+X','tree',()=>key('X')));
  // 관리
  if(['deploy','sts'].includes(kind))L.push(I('관리','레플리카 수 조정','s','scale',run('scale')));
  if(['deploy','sts','ds'].includes(kind))L.push(I('관리','롤링 재시작','r','refresh',run('restart')));
  if(['pods','svc'].includes(kind))L.push(I('관리','포트포워드','Shift+F','plug',run('pf'),{dis:kind==='pods'&&!run2(r)&&'Running 파드에서만'}));
  if(['pods','deploy','cm'].includes(kind))L.push(I('관리','YAML 편집','e','edit',run('edit')));
  if(kind==='cronjobs')L.push(I('관리','지금 실행','t','play',run('trigger')),I('관리',r.suspend?'일정 재개':'일정 중지','Shift+S','pause',run('suspend')));
  if(kind==='nodes')L.push(I('관리',r.unsched?'Uncordon — 스케줄 다시 받기':'Cordon — 새 파드 받지 않기','c','server',run('cordon')));
  // 복사
  const nsA=r.ns&&!RES[kind]?.nons?`-n ${r.ns} `:'';
  L.push(I('복사','이름 복사','','copy',()=>copyText(r.name,'이름을 복사했습니다')));
  if(KN[kind])L.push(I('복사','kubectl 명령 복사','','term',()=>copyText(`kubectl ${nsA}describe ${KN[kind]}/${r.name}`,'kubectl 명령을 복사했습니다'),{sub:`describe ${KN[kind]}`}));
  // 위험
  if(!['nodes','ns','events'].includes(kind))L.push(I('위험',kind==='pods'&&['deploy','sts','ds'].includes(r.w.kind)?'삭제 (다시 생성됨)':'삭제','Ctrl+D','trash',run('delete'),{dg:1}));
  if(roWhy())L.forEach(it=>{if(mut(it.a)&&!it.dis)it.dis=curCl().ro?'읽기 전용':'보기 권한'});
  L.forEach(it=>{if(!it.dis&&protWhy(it.a,r.ns))it.dis='보호된 네임스페이스'});
  return L;
}

export function ctxShow(kind,r,x,y,alignRight,node){
  const K=node?XK[node.kind]:[sing(RES[kind].t),RES[kind].ic,GR[RES[kind].g][1]];
  menuRender(`<span class="xk ${K[2]}">${ic(K[1],'s')}</span><div><b>${esc(node?.name||r.name)}</b><small>${K[0]}${r.ns&&!RES[kind]?.nons?' · '+esc(r.ns):''}</small></div>`,ctxItems(kind,r,node),x,y,alignRight,true);
}

export function menuRender(head,items,x,y,alignRight,tip){
  CTX.items=items;CTX.sel=items.findIndex(i=>!i.dis);CTX.open=true;
  let h=`<div class="cmenu" id="cmenu"><div class="ch">${head}</div>`,lastG='';
  items.forEach((it,i)=>{if(it.g!==lastG){h+=`<div class="cg">${it.g}</div>`;lastG=it.g}
    h+=`<div class="ci ${i===CTX.sel?'on':''} ${it.dg?'dg':''} ${it.dis?'dis':''}" data-ci="${i}" ${it.dis?`title="${it.dis}"`:''}>${ic(it.ic,'s')}<span>${esc(it.lbl)}</span>${it.dis?`<small>${it.dis}</small>`:it.sub?`<small class="m">${it.sub}</small>`:''}${it.k?`<kbd>${it.k}</kbd>`:''}</div>`});
  if(tip)h+=`<div class="cf"><kbd>↑</kbd><kbd>↓</kbd> 고르기 · <kbd>Enter</kbd> 실행 · 오른쪽 키는 단축키</div>`;
  $('#ctxm').innerHTML=h+'</div>';
  const m=$('#cmenu'),W=m.offsetWidth,H=m.offsetHeight;
  if(alignRight)x-=W;
  m.style.left=clamp(x,8,innerWidth-W-8)+'px';m.style.top=clamp(y+H>innerHeight-8?y-H-(alignRight?30:0):y,8,Math.max(8,innerHeight-H-8))+'px';
}

export function ctxOpenAt(id,x,y,alignRight){
  if(String(id).startsWith('x')){const i=+String(id).slice(1),row=XROWS[i];if(!row)return;S.xr.sel=i;renderXrTree();xrFollow();
    const n=row.n;return n.ref?ctxShow(n.ref.kind,n.ref.row,x,y,alignRight,n):ctxShow('pods',{name:n.name},x,y,alignRight,n)}
  const i=+id;if(S.sel!==i)selRow(i);const r=curRow();if(r)ctxShow(S.view,r,x,y,alignRight);
}

export function closeCtx(){CTX.open=false;$('#ctxm').innerHTML=''}

export function ctxRun(i){const it=CTX.items[i];if(!it||it.dis)return;closeCtx();it.fn()}

export function ctxDraw(){document.querySelectorAll('#cmenu .ci').forEach((el,i)=>el.classList.toggle('on',i===CTX.sel));document.querySelector('#cmenu .ci.on')?.scrollIntoView({block:'nearest'})}

export function ctxKey(e){
  const n=CTX.items.length,step=d=>{let i=CTX.sel;for(let k=0;k<n;k++){i=(i+d+n)%n;if(!CTX.items[i].dis){CTX.sel=i;break}}ctxDraw()};
  if(e.key==='Escape'){e.preventDefault();return closeCtx()}
  if(e.key==='ArrowDown'||e.key==='j'){e.preventDefault();return step(1)}
  if(e.key==='ArrowUp'||e.key==='k'){e.preventDefault();return step(-1)}
  if(e.key==='Enter'){e.preventDefault();return ctxRun(CTX.sel)}
  const nm=e.ctrlKey&&e.key==='d'?'Ctrl+D':e.shiftKey&&e.key.length===1?'Shift+'+e.key.toUpperCase():e.key;
  const i=CTX.items.findIndex(it=>it.k===nm);if(i>=0){e.preventDefault();ctxRun(i)}
}

document.addEventListener('contextmenu',e=>{
  if(e.target.closest('.cmenu')){e.preventDefault();return}
  const tr=e.target.closest('#tw tr[data-i]'),xr=e.target.closest('#xt .xr[data-xi]');
  if(!tr&&!xr){if(CTX.open)closeCtx();return}
  e.preventDefault();ctxOpenAt(tr?tr.dataset.i:'x'+xr.dataset.xi,e.clientX+2,e.clientY+2);
});

addEventListener('resize',()=>CTX.open&&closeCtx());

document.addEventListener('scroll',e=>{if(CTX.open&&!e.target.closest?.('.cmenu'))closeCtx()},true);
