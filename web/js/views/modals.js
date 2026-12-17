// 삭제·스케일·포트포워드 모달, 명령 팔레트, 도움말, 테마, 토스트
import {$,clamp,esc,ic} from '../core/util.js';
import {NSL} from '../data/store.js';
import {sim} from '../data/sim.js';
import {prefs} from '../data/prefs.js';
import {stChip} from '../core/calc.js';
import {GR,RES} from './res.js';
import {S,curRow,sing} from '../core/state.js';
import {go,setNs} from '../core/nav.js';
import {XR} from './xray.js';
import {isAdm} from '../auth/accounts.js';
import {renderLogin} from '../auth/login.js';
import {goAdmin} from '../admin/admin.js';
import {audit} from '../admin/audit.js';
import {curCl} from '../auth/accounts.js';
import {pfCommand} from '../../../shared/kubectl-cmd.js';
/* ───────── 모달 ───────── */
export let modalKey=null;

export function modal(html,key){$('#ovl').innerHTML=`<div class="ovl" data-ovl="1">${html}</div>`;modalKey=key}

export function closeModal(){$('#ovl').innerHTML='';modalKey=null}

export function confirmDelete(){
  const r=S.dr?.row||curRow();const kind=S.dr?.kind||S.view;if(!r)return;
  const own=kind==='pods'&&['deploy','sts','ds'].includes(r.w.kind);
  modal(`<div class="mdl"><div class="mt"><div class="ic bad">${ic('trash')}</div><div><h3>${sing(RES[kind].t)} 삭제</h3><p><span class="m">${r.ns?esc(r.ns)+'/':''}${esc(r.name)}</span> 를 삭제합니다.</p></div></div>
   <div class="mb">${own?`<div class="tip" style="background:var(--soft);border-radius:8px;padding:8px 11px;font-size:12.5px;color:#475467;margin-bottom:6px">이 파드는 <b>${esc(r.w.kind)}/${esc(r.w.name)}</b> 가 관리합니다. 지우면 같은 설정으로 새 파드가 바로 다시 뜹니다 — 재시작 용도로 많이 씁니다.</div>`:''}
    <div class="opt on" data-opt="cascade"><span class="ck">✓</span><div><b>Cascade</b><span>딸린 리소스도 함께 지웁니다 (background)</span></div></div>
    <div class="opt" data-opt="force"><span class="ck"></span><div><b>Force (grace period 0)</b><span>종료를 기다리지 않고 바로 지웁니다. 데이터가 깨질 수 있습니다.</span></div></div></div>
   <div class="mf"><span class="hint"><kbd>Enter</kbd> 삭제 · <kbd>Esc</kbd> 취소</span><button class="btn" data-m="close">취소</button><button class="btn d" data-m="doDelete">삭제</button></div></div>`,{enter:()=>doDelete(kind,r)});
}

export const doDelete=(...a)=>sim.doDelete(...a);

export function scaleModal(){
  const r=S.dr?.row||curRow(),kind=S.dr?.kind||S.view;if(!['deploy','sts'].includes(kind)||!r)return;
  modal(`<div class="mdl"><div class="mt"><div class="ic run">${ic('scale')}</div><div><h3>레플리카 수 조정</h3><p><span class="m">${esc(kind)}/${esc(r.name)}</span> · 지금 ${r.rep}개</p></div></div>
    <div class="mb"><div class="step"><button data-m="dec">−</button><input id="scv" value="${r.rep}" inputmode="numeric"><button data-m="inc">+</button></div>
    <div class="diff" id="scd"></div></div>
    <div class="mf"><span class="hint"><kbd>↑</kbd><kbd>↓</kbd> 조정 · <kbd>Enter</kbd> 적용</span><button class="btn" data-m="close">취소</button><button class="btn p" data-m="doScale">적용</button></div></div>`,{enter:()=>doScale(r),r});
  const inp=$('#scv');inp.focus();inp.select();scDiff(r);inp.oninput=()=>scDiff(r);
}

export function scDiff(r){const v=+$('#scv').value||0;$('#scd').innerHTML=v===r.rep?'변경 없음':v>r.rep?`${stChip('+'+(v-r.rep),'ok')} 파드 ${v-r.rep}개를 새로 띄웁니다.`:`${stChip('−'+(r.rep-v),'warn')} 파드 ${r.rep-v}개를 내립니다${r.kind==='sts'?' (번호가 큰 것부터)':''}.`}

export const doScale=(...a)=>sim.doScale(...a);

export const restart=(...a)=>sim.restart(...a);

export function pfModal(){
  const r=S.dr?.row||curRow(),kind=S.dr?.kind||S.view;if(!['pods','svc'].includes(kind)||!r)return;
  const ports=kind==='pods'?r.ctn.flatMap(c=>c.ports||[]):r.ports.split(',').map(p=>+p.split(/[:/]/)[0]);
  if(kind==='pods'&&r.status!=='Running')return toast('Running 상태의 파드에서만 포트포워드할 수 있습니다');
  const rp=ports[0]||80,lp=rp<1024?8000+rp:rp;
  if(!sim.fixture)return pfModalCmd(kind,r,ports,rp,lp);
  modal(`<div class="mdl"><div class="mt"><div class="ic run">${ic('plug')}</div><div><h3>포트포워드</h3><p><span class="m">${kind==='pods'?'pod':'svc'}/${esc(r.name)}</span></p></div></div>
   <div class="mb"><div class="row"><b>컨테이너 포트</b><select class="fi" id="pfr">${ports.map(p=>`<option>${esc(p)}</option>`).join('')||'<option>80</option>'}</select></div>
   <div class="row"><b>로컬 포트</b><input class="fi m" id="pfl" value="${lp}"></div><div class="row"><b>주소</b><input class="fi m" value="localhost" disabled></div>
   <div style="color:var(--mut);font-size:12.5px">열어 두는 동안 왼쪽 레일 「PORT-FORWARDS」 에 남습니다.</div></div>
   <div class="mf"><span class="hint"><kbd>Enter</kbd> 시작</span><button class="btn" data-m="close">취소</button><button class="btn p" data-m="doPf">시작</button></div></div>`,{enter:()=>doPf(kind,r)});
  $('#pfl').focus();$('#pfl').select();
}

/** U1: 서버가 터널을 열지 않으므로 모달은 kubectl 명령을 보여 주고 복사하게 한다 */
function pfModalCmd(kind,r,ports,rp,lp){
  modal(`<div class="mdl"><div class="mt"><div class="ic run">${ic('plug')}</div><div><h3>포트포워드</h3><p><span class="m">${kind==='pods'?'pod':'svc'}/${esc(r.name)}</span></p></div></div>
   <div class="mb"><div class="row"><b>컨테이너 포트</b><select class="fi" id="pfr">${ports.map(p=>`<option>${esc(p)}</option>`).join('')||'<option>80</option>'}</select></div>
   <div class="row"><b>로컬 포트</b><input class="fi m" id="pfl" value="${lp}"></div><div class="row"><b>주소</b><input class="fi m" value="localhost" disabled></div>
   <div class="m" id="pfc" style="background:var(--soft);border-radius:8px;padding:8px 11px;font-size:12px;word-break:break-all;user-select:all;margin:6px 0"></div>
   <div style="color:var(--mut);font-size:12.5px">서버가 포트를 대신 열지 않습니다. 복사한 명령을 내 PC 터미널에서 실행하세요. 복사한 명령은 이 탭이 열려 있는 동안 왼쪽 레일 「PORT-FORWARDS」 에 남습니다.</div></div>
   <div class="mf"><span class="hint"><kbd>Enter</kbd> 복사</span><button class="btn" data-m="close">취소</button><button class="btn p" data-m="doPf">명령 복사</button></div></div>`,{enter:()=>doPf(kind,r)});
  const upd=()=>{
    const el=$('#pfc');if(!el)return;
    try{el.textContent=pfCommand({ns:r.ns,kind:kind==='pods'?'pod':'svc',name:r.name,local:+$('#pfl').value,remote:+$('#pfr').value,context:curCl().name})}
    catch{el.textContent='포트는 1~65535 사이 숫자여야 합니다'}
  };
  upd();$('#pfl').oninput=upd;$('#pfr').onchange=upd;
  $('#pfl').focus();$('#pfl').select();
  sim.pfOpen(kind,r);
}

export const doPf=(...a)=>sim.doPf(...a);

/* 명령 팔레트 */
export let palSel=0,palItems=[];
export const set_palSel=v=>palSel=v;

export function palette(init=''){
  modal(`<div class="mdl pal"><div class="pin"><b>:</b><input id="palin" value="${esc(init)}" placeholder="pods, deploy, svc, ns acme-dev …" spellcheck="false" autocomplete="off"></div><div class="pl" id="pl"></div>
    <div class="pf2"><span><kbd>↑</kbd><kbd>↓</kbd> 고르기</span><span><kbd>Enter</kbd> 이동</span><span><kbd>Esc</kbd> 닫기</span><span style="margin-left:auto">k9s 별칭(po, dp, svc …) 그대로 씁니다</span></div></div>`,'pal');
  const inp=$('#palin');inp.focus();inp.oninput=()=>{palSel=0;drawPal()};drawPal();
}

export function drawPal(){
  const q=$('#palin').value.trim().toLowerCase();
  const res=[{v:'pulses',t:'클러스터 개요',al:['pulses','pu'],g:'cl',ic:'pulse'},{v:'admin',adm:'clusters',t:'관리자 · 클러스터 관리',al:['admin','clusters','설정'],g:'cl',ic:'server'},{v:'admin',adm:'users',t:'관리자 · 사용자 관리',al:['admin','users','user','사용자'],g:'cl',ic:'users'},{v:'admin',adm:'audit',t:'관리자 · 감사 로그',al:['audit','log','감사'],g:'cl',ic:'audit'},{v:'admin',adm:'inbox',t:'알림함',al:['inbox','noti','알림함'],g:'cl',ic:'inbox'},{v:'admin',adm:'notify',t:'관리자 · 알림 설정',al:['notify','alert','알림'],g:'cl',ic:'bell'},{v:'admin',adm:'password',t:'내 계정 · 비밀번호 변경',al:['password','passwd','비밀번호'],g:'cl',ic:'key'},...Object.entries(XR).map(([r,[t]])=>({v:'xray',xr:r,t:'XRay · '+t,al:['xray '+r,'xray','xr'],g:'cl',ic:'tree'})),...Object.entries(RES).map(([v,R])=>({v,t:R.t,al:[v,...R.al],g:R.g,ic:R.ic,n:(R.nons?R.rows():R.rows().filter(r=>S.ns==='all'||r.ns===S.ns)).length}))].filter(x=>!x.adm||x.adm==='password'||x.adm==='inbox'||isAdm());
  const nsq=q.replace(/^(ns|namespace)\s*/,'');
  palItems=[...res.filter(r=>!q||r.al.some(a=>a.startsWith(q))||r.t.toLowerCase().includes(q)).map(r=>({...r,type:'res'})),
    ...['all',...NSL].filter(n=>(q.startsWith('ns')||q.length>1)&&n.includes(nsq)).map(n=>({type:'ns',v:n}))];
  palSel=clamp(palSel,0,palItems.length-1);
  let lastT='';
  $('#pl').innerHTML=palItems.map((it,i)=>{const hd=it.type!==lastT?`<div class="pg">${it.type==='res'?'리소스':'네임스페이스 전환'}</div>`:'';lastT=it.type;
    return hd+(it.type==='res'?`<div class="po ${i===palSel?'on':''}" data-pi="${i}"><span class="gi ${GR[it.g][1]}">${ic(it.ic,'s')}</span><b>${it.t}</b><small>${it.al.slice(0,3).join(' · ')}</small><em>${it.n??''}</em></div>`
    :`<div class="po ${i===palSel?'on':''}" data-pi="${i}"><span class="gi g-cl">${ic('folder','s')}</span><b class="m">${esc(it.v)}</b><small>${it.v===S.ns?'현재':''}</small><em></em></div>`)}).join('')||'<div class="rnote" style="padding:14px">맞는 리소스가 없습니다.</div>';
  $('#pl .po.on')?.scrollIntoView({block:'nearest'});
}

export function palGo(i){const it=palItems[i];if(!it)return;closeModal();if(it.adm)return goAdmin(it.adm);if(it.type==='ns')setNs(it.v);else{if(it.xr)S.xr={...S.xr,root:it.xr,tog:{},sel:0,all:null};go(it.v)}}

export function help(){
  const sec=[['이동',[['명령 팔레트',':'],['필터','/'],['아래 / 위','j k'],['맨 위 / 맨 아래','g G'],['열기 · 드릴다운','Enter'],['뒤로 · 닫기','Esc'],['네임스페이스 즐겨찾기','0 – 5']]],
    ['보기',[['Describe','d'],['YAML','y'],['Logs','l'],['Shell (파드)','s'],['편집','e'],['시크릿 디코딩','x'],['실시간 멈춤/재개','Space'],['테마 전환','Shift+T'],['컨텍스트 메뉴 (우클릭 · ⋯)','m']]],
    ['XRay',[['XRay 열기 (deploy·sts·ds·svc·cj 에서)','Shift+X'],['펼치기 / 접기','→ ←'],['펼치기 · 패널 열기','Enter'],['모두 펼치기 / 접기','+ −'],['파드 로그','l'],['Describe · YAML','d y']]],
    ['동작',[['삭제','Ctrl+D'],['포트포워드','Shift+F'],['스케일 (deploy·sts)','s'],['롤링 재시작','r'],['크론잡 지금 실행','t'],['노드 cordon','c'],['YAML 적용','Ctrl+S']]]];
  modal(`<div class="mdl help"><div class="mt"><div class="ic g-cl">${ic('term')}</div><div><h3>단축키</h3><p>k9s 와 같은 키를 씁니다. 마우스로도 모두 할 수 있습니다.</p></div></div>
   <div class="mb"><div class="hg">${sec.map(([t,ks])=>`<div><h5>${t}</h5>${ks.map(([a,b])=>`<div class="hk">${a}<span class="ks">${b.split(' ').map(x=>x==='–'?'~':`<kbd>${x}</kbd>`).join('')}</span></div>`).join('')}</div>`).join('')}</div></div>
   <div class="mf"><button class="btn" data-m="close">닫기</button></div></div>`,'help');
}

export function setTheme(t){document.documentElement.dataset.theme=t;prefs.setTheme(t);renderThemeBtn()}

export function renderThemeBtn(){const d=document.documentElement.dataset.theme==='dark';$('#themeBtn').innerHTML=ic(d?'sun':'moon');$('#themeBtn').title=(d?'라이트':'다크')+' 테마로 전환 (Shift+T)'}

export function toggleTheme(){const t=document.documentElement.dataset.theme==='dark'?'light':'dark';setTheme(t);if($('#login').firstChild)renderLogin();toast(t==='dark'?'다크 테마':'라이트 테마')}

export function toast(m){const t=$('#toast');t.innerHTML=`<div class="toast">${ic('term','s')}${esc(m)}</div>`;clearTimeout(toast.t);toast.t=setTimeout(()=>t.innerHTML='',2600)}
