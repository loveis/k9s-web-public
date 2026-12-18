// document 이벤트 위임과 단축키 처리
import {$,clamp} from './util.js';
import {NODES} from '../data/store.js';
import {RES} from '../views/res.js';
import {S,curRow,curRows} from './state.js';
import {renderMain,renderRail,renderTable,scrollSel} from '../views/render.js';
import {closeDrawer,openDrawer,renderDrawer} from '../views/drawer.js';
import {drawLogs,renderLogs} from '../views/logs.js';
import {shDraft,shExec,shKey} from '../views/shell.js';
import {closeModal,drawPal,help,modalKey,palGo,palSel,palette,scDiff,set_palSel,toast,toggleTheme} from '../views/modals.js';
import {act,back,drill,go,jumpTo,setNs,setTab} from './nav.js';
import {XR,renderXrTree,renderXray,xrEnter,xrFollow,xrKey,xrToggle} from '../views/xray.js';
import {CTX,closeCtx,ctxKey,ctxOpenAt,ctxRun,ctxShow,selRow} from '../views/ctxmenu.js';
import {switchCluster,yamlEditable} from '../auth/accounts.js';
import {sim} from '../data/sim.js';
import {F,PW,kcSync,readKc,renderAdmin,renderPwRules} from '../admin/admin.js';
import {UF,setGrant} from '../admin/users.js';
import {audShow} from '../admin/audit.js';
import {notifyInput} from '../notify/settings.js';
import {NP,closeNp,renderNb} from '../notify/inbox.js';
import {adminClick} from '../notify/email.js';
/* ───────── 이벤트 연결 ───────── */
document.addEventListener('click',e=>{
  const t=e.target.closest('[data-ns],[data-v],[data-go],[data-pod],[data-ev],[data-node],[data-sort],tr[data-i],[data-key],[data-tab],[data-act],[data-m],[data-opt],[data-pi],[data-lt],[data-crumb],[data-pfx],[data-pfc],#userBtn,#themeBtn2,[data-keep],[data-forgot],[data-eye],[data-adm],[data-admback],[data-clx],[data-clt],[data-cle],[data-clm],[data-fenv],[data-fauth],[data-ftog],[data-fx],[data-fpick],[data-fsample],[data-accx],[data-demo],[data-ux],#bellBtn,[data-npf],[data-npx],[data-npi],[data-nid],[data-nbtab],[data-nbf],[data-nbst],[data-nbsev],[data-nbx],[data-mute],[data-tgchk],[data-emsec],[data-empv],[data-epk],[data-epf],[data-epx],[data-nttab],[data-ntcat],[data-ntr],[data-nte],[data-nttest],[data-rf],[data-rsev],[data-rscope],[data-rcl],[data-rto],[data-rch],[data-rx],[data-nchon],[data-cft],[data-ncperm],[data-ncx],[data-ppt],[data-polx],[data-aid],[data-aucat],[data-auper],[data-aubad],[data-auu],[data-auq],[data-aucp],[data-aux],[data-ue],[data-um],[data-urole],[data-ug],[data-uon],[data-ctx],[data-ctxdr],[data-ci],[data-xt],[data-xi],[data-xroot],[data-xall],[data-xprob],#cmdBtn,#helpBtn,#themeBtn,[data-ovl]');
  if(CTX.open&&!e.target.closest('.cmenu')){closeCtx();if(!t||t.dataset.ctx===undefined)return}
  if(NP.open&&!e.target.closest('#npop,#bellBtn'))closeNp();
  if(!t)return;const d=t.dataset;
  if(d.ci!==undefined)return ctxRun(+d.ci);
  if(d.ctx!==undefined){const r=t.getBoundingClientRect();return ctxOpenAt(d.ctx,r.right,r.bottom+4,true)}
  if(d.ctxdr!==undefined){const r=t.getBoundingClientRect();return ctxShow(S.dr.kind,S.dr.row,r.right,r.bottom+4,true)}
  if(d.ovl!==undefined&&e.target===t)return closeModal();
  if(adminClick(t,e))return;
  if(t.id==='themeBtn')return toggleTheme();if(t.id==='cmdBtn')return palette();if(t.id==='helpBtn')return help();
  if(d.xt!==undefined)return xrToggle(d.xt);
  if(d.xi!==undefined){const i=+d.xi;if(S.xr.sel===i&&e.detail>1)return xrEnter();S.xr.sel=i;renderXrTree();return xrFollow()}
  if(d.xroot){if(S.dr)closeDrawer();S.xr={...S.xr,root:d.xroot,tog:{},sel:0,all:null};return renderXray()}
  if(d.xall!==undefined){S.xr.all=d.xall==='1';S.xr.tog={};return renderXrTree()}
  if(d.xprob!==undefined){S.xr.prob=!S.xr.prob;S.xr.sel=0;return renderXray()}
  if(d.ns)return setNs(d.ns);
  if(d.v)return go(d.v);
  if(d.go)return go(d.go);
  if(d.pod)return jumpTo('pods',d.pod,'describe');
  if(d.ev)return go('events');
  if(d.node){go('nodes');S.sel=NODES.findIndex(n=>n.name===d.node);return drill()}
  if(d.sort!==undefined){const i=+d.sort;if(S.sort===i)S.dir*=-1;else{S.sort=i;S.dir=1}return renderTable()}
  if(d.i!==undefined){const i=+d.i;if(S.sel===i&&e.detail>1)return drill();return selRow(i)}
  if(d.key)return key(d.key==='enter'?'Enter':d.key==='esc'?'Escape':d.key==='^d'?'^d':d.key);
  if(d.tab)return setTab(d.tab);
  if(d.act)return act(d.act);
  if(d.opt)return t.classList.toggle('on'),t.querySelector('.ck').textContent=t.classList.contains('on')?'✓':'';
  if(d.pi!==undefined)return palGo(+d.pi);
  if(d.pfc!==undefined)return sim.copyPf(+d.pfc);
  if(d.pfx!==undefined){const f=S.pfw.splice(+d.pfx,1)[0];renderRail();return toast(sim.fixture?`포트포워드 중지: localhost:${f.local}`:`목록에서 지웠습니다: localhost:${f.local}`)}
  if(d.crumb){return d.crumb==='back'?back():null}
  if(d.lt){S.dr[d.lt]=!S.dr[d.lt];if(d.lt==='prev'){S.dr.ctn=0;renderLogs()}else{t.classList.toggle('on');$('#logv').classList.toggle('wrap',S.dr.wrap);drawLogs()}return}
  if(d.m){const m=d.m;if(m==='close')return closeModal();if(m==='doDelete')return modalKey.enter();if(m==='doScale'||m==='doPf')return modalKey.enter();
    if(m==='inc'||m==='dec'){const i=$('#scv');i.value=clamp((+i.value||0)+(m==='inc'?1:-1),0,20);return scDiff(modalKey.r)}}
});

document.addEventListener('input',e=>{
  if(e.target.id==='flt'){S.filter=e.target.value;S.sel=0;S.xr.sel=0;S.view==='xray'?renderXrTree():renderTable()}
  if(e.target.id==='lflt'){S.dr.lf=e.target.value;drawLogs()}
  if(e.target.id==='shin')shDraft(e.target.value);
  if(e.target.dataset.f){F[e.target.dataset.f]=e.target.value;if(e.target.dataset.f==='kc')kcSync()}
  if(e.target.dataset.pw!==undefined){PW[e.target.dataset.pw]=e.target.value;renderPwRules()}
  if(e.target.dataset.uf){UF[e.target.dataset.uf]=e.target.value}
  if(notifyInput(e))return;
  if(e.target.id==='nbQ'){S.nb.q=e.target.value;renderNb()}
  if(e.target.id==='audQ'){S.aud.q=e.target.value;S.aud.lim=100;S.aud.open=null;audShow(250)}
});

document.addEventListener('change',e=>{
  if(e.target.id==='lctn'){S.dr.ctn=+e.target.value;S.dr.prev=false;renderLogs()}
  if(e.target.id==='ctxSel')switchCluster(e.target.value);
  if(e.target.id==='nsSel'){e.target.blur();setNs(e.target.value)} // blur: 고른 뒤 바로 단축키(j·k 등)가 먹게
  if(e.target.id==='kcFile')readKc(e.target);
  if(e.target.id==='audU'||e.target.id==='audC'){S.aud[e.target.id==='audU'?'u':'cl']=e.target.value;S.aud.lim=100;renderAdmin()}
  if(e.target.dataset.gr)setGrant(...e.target.dataset.gr.split('|'),e.target.value);
});

document.addEventListener('keydown',e=>{
  if(NP.open&&e.key==='Escape'){closeNp();return}
  if($('#login').firstChild){if(e.target.id==='lgPw'&&e.getModifierState)$('#caps').textContent=e.getModifierState('CapsLock')?'Caps Lock 이 켜져 있습니다':'';return}
  if(CTX.open){ctxKey(e);return}
  const tg=e.target,typing=['INPUT','TEXTAREA','SELECT'].includes(tg.tagName);
  if(modalKey){
    if(e.key==='Escape'){e.preventDefault();return closeModal()}
    if(modalKey==='pal'){if(e.key==='ArrowDown'){set_palSel(palSel+1);drawPal();e.preventDefault()}else if(e.key==='ArrowUp'){set_palSel(Math.max(0,palSel-1));drawPal();e.preventDefault()}else if(e.key==='Enter')palGo(palSel);return}
    if(modalKey.r&&tg.id==='scv'&&(e.key==='ArrowUp'||e.key==='ArrowDown')){e.preventDefault();tg.value=clamp((+tg.value||0)+(e.key==='ArrowUp'?1:-1),0,20);return scDiff(modalKey.r)}
    if(e.key==='Enter'&&modalKey.enter){e.preventDefault();modalKey.enter()}
    return;
  }
  if(tg.id==='shin'){if(shKey(e))return;if(e.key==='Enter'){shExec(tg.value)}else if(e.key==='Escape'){tg.blur()}return}
  if(tg.id==='yed'){if(e.key==='s'&&(e.ctrlKey||e.metaKey)){e.preventDefault();act('apply')}else if(e.key==='Escape'){act('cancelEdit')}return}
  if(typing){if(e.key==='Escape'){if(tg.id==='flt'&&tg.value){S.filter='';tg.value='';S.view==='xray'?renderXrTree():renderTable()}tg.blur()}else if(e.key==='Enter'&&tg.id==='flt')tg.blur();else if(tg.id==='flt'&&(e.key==='ArrowDown'||e.key==='ArrowUp')){e.preventDefault();tg.blur();key(e.key)}return}
  if(e.ctrlKey&&e.key==='d'){e.preventDefault();return key('^d')}
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  if([':','/','?',' '].includes(e.key)||e.key==='Enter')e.preventDefault();
  key(e.key);
});

export function key(k){
  if(S.view==='admin'){if(k==='Escape'&&!S.dr)return go(S.admBack||'pulses');if(![':','?','T','Escape'].includes(k))return}
  if(k==='m'||k==='ContextMenu'){const tr=S.view==='xray'?$('#xt .xr.sel'):$('#tw tr.sel');if(!tr)return;const b=tr.querySelector('.kb').getBoundingClientRect();return ctxOpenAt(S.view==='xray'?'x'+S.xr.sel:S.sel,b.right,b.bottom+4,true)}
  if(S.view==='xray'&&xrKey(k))return;
  const R=RES[S.view],allowed=R?R.keys.map(s=>s.split(':')):[];
  const has=a=>allowed.find(([x])=>x===a);
  switch(k){
    case':':return palette();
    case'/':return $('#flt')?.focus();
    case'?':return help();
    case'T':return toggleTheme();
    case'X':{if(!XR[S.view])return;const r=curRow();if(!r)return;const v=S.view;go('xray');S.xr={...S.xr,root:v,tog:{},sel:0,all:null,prob:false};S.filter='^'+r.name+'$';return renderXray()}
    case' ':S.live=!S.live;toast(S.live?'실시간 갱신 재개':'실시간 갱신 멈춤');return renderMain();
    case'Escape':if(S.dr)return closeDrawer();if(S.filter){S.filter='';return renderMain()}if(S.drill)return back();return;
    case'j':case'ArrowDown':S.sel++;break;
    case'k':case'ArrowUp':S.sel=Math.max(0,S.sel-1);break;
    case'g':S.sel=0;break;case'G':S.sel=curRows().length-1;break;
    case'Enter':{const e=has('enter');if(!e)return;return ['describe','object'].includes(e[1])?openDrawer('describe'):drill()}
    default:{
      if(/^[0-5]$/.test(k)&&S.favNs[+k])return setNs(S.favNs[+k]);
      if(!R)return;
      if(k==='d')return act('describe');
      if(k==='y'&&has('y'))return act('yaml');
      if(k==='e'&&!has('e')&&yamlEditable(S.view))return act('edit');
      const m=has(k);if(m)return act(m[1]);
      return;
    }
  }
  if(S.view==='pulses')return;
  renderTable();scrollSel();
  if(S.dr){const r=curRow();if(r&&r!==S.dr.row){S.dr.row=r;S.dr.edit=false;renderDrawer()}}
}
