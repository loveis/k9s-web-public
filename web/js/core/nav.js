// 화면 이동(go·drill·back)과 작업 실행(act)
import {$} from './util.js';
import {sim} from '../data/sim.js';
import {S,curRow,curRows} from './state.js';
import {renderKeys,renderMain,renderPulses,renderRail,renderTable,renderTop,scrollSel} from '../views/render.js';
import {closeDrawer,openDrawer,renderDrawer,renderTab,tabsFor,yamlOf} from '../views/drawer.js';
import {confirmDelete,pfModal,restart,scaleModal,toast} from '../views/modals.js';
import {renderXrTree,xrDrill} from '../views/xray.js';
import {KN} from '../views/ctxmenu.js';
import {curCl,mut,protWhy,roWhy,yamlEditable} from '../auth/accounts.js';
import {audit} from '../admin/audit.js';
import {forcedPw} from '../auth/login.js';
/* ───────── 이동 ───────── */
export function go(v,keepDrill){if(forcedPw()&&v!=='admin')return;if(!keepDrill){S.drill=null;S.hist=[]}S.view=v;S.sel=0;S.sort=null;S.filter='';if(S.dr)closeDrawer();refreshAll()}

export function setNs(n){S.ns=n;if(!S.favNs.includes(n))S.favNs[5]=n;S.sel=0;refreshAll();toast(`네임스페이스: ${n==='all'?'전체':n}`)}

export function drill(){
  const r=curRow();if(!r)return;const v=S.view;
  const push=(view,label,fn)=>{S.hist.push({view:S.view,sel:S.sel,drill:S.drill,filter:S.filter});S.drill={view,from:v,label,fn};S.view=view;S.sel=0;S.filter='';S.sort=null;if(S.dr)closeDrawer();refreshAll()};
  if(['deploy','sts','ds'].includes(v))push('pods',r.name,p=>p.w===r);
  else if(v==='jobs')push('pods',r.name,p=>p.w.job===r);
  else if(v==='cronjobs')push('jobs',r.name,j=>j.cron===r);
  else if(v==='nodes')push('pods',r.name,p=>p.node===r.name);
  else if(v==='svc'&&r.w)push('pods',r.name,p=>p.w===r.w);
  else if(v==='ns'){setNs(r.name);go('pods')}
  else openDrawer('describe');
}

export function back(){const h=S.hist.pop();if(!h){S.drill=null;return refreshAll()}Object.assign(S,{view:h.view,sel:h.sel,drill:h.drill,filter:h.filter});refreshAll()}

export function jumpTo(view,name,tab){S.drill=null;S.hist=[];S.view=view;S.filter='';S.sort=null;const i=curRows().findIndex(r=>r.name===name);if(i<0){S.ns='all'}refreshAll();S.sel=Math.max(0,curRows().findIndex(r=>r.name===name));renderTable();scrollSel();if(tab)openDrawer(tab)}

export function act(a){
  const pr=S.dr?.row||curRow();
  if(mut(a)&&!roWhy()&&protWhy(a,pr?.ns)){const k=S.dr?.kind||S.view;audit(a,pr?`${KN[k]||k}/${pr.name}`:'',{ns:pr?.ns,res:'deny',msg:protWhy(a,pr?.ns)});return toast(protWhy(a,pr?.ns))}
  if(mut(a)&&roWhy()){const r=S.dr?.row||curRow(),k=S.dr?.kind||S.view;audit(a,r?`${KN[k]||k}/${r.name}`:'',{ns:r?.ns,res:'deny',msg:roWhy()});
    return toast(curCl().ro?'읽기 전용 클러스터입니다 — 관리자 설정 › 클러스터에서 바꿀 수 있어요':'이 클러스터에는 보기 권한만 있습니다 — 관리자에게 쓰기 권한을 요청하세요')}
  const v=S.dr?.kind||S.view;
  ({describe:()=>S.dr?setTab('describe'):openDrawer('describe'),yaml:()=>S.dr?setTab('yaml'):openDrawer('yaml'),logs:()=>S.dr?setTab('logs'):openDrawer('logs'),
   shell:()=>['deploy','sts'].includes(v)?scaleModal():v==='cronjobs'?null:S.dr?setTab('shell'):openDrawer('shell'),
   scale:scaleModal,restart,pf:pfModal,delete:confirmDelete,pods:()=>{if(S.view==='xray'&&S.dr)return xrDrill();if(S.dr)closeDrawer();drill()},jobs:()=>S.view==='xray'&&S.dr?xrDrill():drill(),object:()=>openDrawer(),switch:drill,
   edit:async()=>{if(!yamlEditable(v))return;if(!S.dr)openDrawer('yaml');if(!sim.fixture&&!S.dr.det)return toast('YAML 을 불러오는 중입니다 — 잠시 뒤 다시 눌러 주세요');if(v==='secrets'&&!(await sim.secretYaml()))return;S.dr.tab='yaml';S.dr.edit=true;renderDrawer();setTimeout(()=>$('#yed')?.focus(),0)},
   decode:()=>sim.decode(),trigger:()=>sim.trigger(),suspend:()=>sim.suspend(),cordon:()=>sim.cordon(),
   close:closeDrawer,cancelEdit:()=>{S.dr.edit=false;renderTab()},apply:()=>sim.apply(),
   copy:()=>{navigator.clipboard?.writeText(yamlOf(S.dr));toast('YAML 을 복사했습니다')}}[a]||(()=>{}))();
}

export function setTab(t){if(!S.dr)return;if(!tabsFor(S.dr.kind).includes(t))return;S.dr.tab=t;S.dr.edit=false;if(t==='yaml'||t==='events')S.dr.detKey='';renderDrawer()}

export function refresh(){renderTable();renderRail();renderTop();if(S.view==='pulses')renderPulses();if(S.view==='xray')renderXrTree();if(S.dr&&S.dr.tab==='describe'&&!$('#dbody:hover')){const b=$('#dbody'),y=b.scrollTop;renderTab();b.scrollTop=y}}

export function refreshAll(){renderTop();renderRail();renderMain();renderKeys()}
