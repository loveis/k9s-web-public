// 상단·레일·본문 표·개요(Pulses)·단축키 바 렌더링
import {$,T0,ageS,clamp,esc,ic,nowM} from '../core/util.js';
import {api} from '../data/api.js';
import {EVENTS,NODES,NSL,PODS,W,relink} from '../data/store.js';
import {sim} from '../data/sim.js';
import {age,barH,lvl,nodeUse,podSt,stChip,wReady} from '../core/calc.js';
import {GR,KEYLBL,RES} from './res.js';
import {S,curRows,visCols} from '../core/state.js';
import {XR_KEYS,renderXray} from './xray.js';
import {curCl,renderCl} from '../auth/accounts.js';
import {renderAdmin,renderAdminRail} from '../admin/admin.js';
/* ───────── 렌더: 상단 ───────── */
export function renderTop(force){
  relink(); // 스로틀 중에 들어온 새 행(스케일로 생긴 파드 등)을 다른 화면 갱신이 먼저 읽어도 소유 관계가 이어지게 한다
  renderCl(force);
  if(!sim.fixture){S.favNs=['all',...NSL.slice(0,5)];renderNsSel()} // 실제 클러스터의 네임스페이스 (프로토타입은 디자인의 고정 목록)
  $('#nsBar').innerHTML=S.favNs.map((n,i)=>`<button class="${S.ns===n?'on':''}" data-ns="${esc(n)}"><small>${i}</small>${n==='all'?'전체':esc(n)}</button>`).join('');
  const nu=NODES.map(nodeUse),cpu=Math.round(nu.reduce((a,u)=>a+u.cpu,0)/NODES.reduce((a,n)=>a+n.cpuCap,0)*100),mem=Math.round(nu.reduce((a,u)=>a+u.mem,0)/NODES.reduce((a,n)=>a+n.memCap,0)*100);
  $('#meta').innerHTML=`<span class="chip ${lvl(cpu)||'ok'}">CPU ${cpu}%</span><span class="chip ${lvl(mem)||'ok'}">MEM ${mem}%</span>`;
}

/** 실제 모드 전용: 전체 네임스페이스 드롭다운. 목록이 바뀔 때만 option 을 다시 그려 열려 있는 드롭다운이 갱신에 닫히지 않게 한다 */
let nsSig=null;
function renderNsSel(){
  let el=$('#nsSel');
  if(!el){el=document.createElement('select');el.id='nsSel';el.title='네임스페이스 전체 목록';$('#nsBar').after(el)}
  const sig=NSL.join(',');
  if(sig!==nsSig){nsSig=sig;el.innerHTML=`<option value="all">전체 네임스페이스 (${NSL.length})</option>`+NSL.map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('')}
  if(document.activeElement!==el)el.value=S.ns;
}

/* ───────── 렌더: 레일 ───────── */
export function renderRail(){
  relink();
  if(S.view==='admin')return renderAdminRail();
  const nsf=r=>S.ns==='all'||r.ns===S.ns;
  let h=`<div class="ri ${S.view==='pulses'?'on':''}" data-v="pulses"><span class="gi g-cl">${ic('pulse','s')}</span><span>클러스터 개요</span><b class="al">pulses</b></div>`+
    `<div class="ri ${S.view==='xray'?'on':''}" data-v="xray"><span class="gi g-cl">${ic('tree','s')}</span><span>XRay</span><b class="al">xray</b></div>`;
  Object.entries(GR).forEach(([g,[gt]])=>{
    h+=`<div class="rg">${gt.toUpperCase()}</div>`;
    Object.entries(RES).filter(([,R])=>R.g===g).forEach(([k,R])=>{
      const rs=R.nons?R.rows():R.rows().filter(nsf);
      const bad=rs.some(r=>R.st(r)==='bad');
      h+=`<div class="ri ${S.view===k?'on':''}" data-v="${k}"><span class="gi ${GR[g][1]}">${ic(R.ic,'s')}</span><span>${R.t}</span>${bad?'<i class="bd" title="문제 있음"></i>':''}<em>${rs.length}</em></div>`;
    });
  });
  h+=`<div class="rg">PORT-FORWARDS<em>${S.pfw.length}</em></div>`;
  h+=S.pfw.length?S.pfw.map((f,i)=>`<div class="pf"><span class="dot ${sim.fixture?'run':''}"></span><div ${sim.fixture?'':`data-pfc="${i}" title="명령 다시 복사" style="cursor:pointer"`}><b class="m">localhost:${f.local}</b><small>→ ${esc(f.target)}:${f.remote}</small></div><button data-pfx="${i}" title="${sim.fixture?'중지':'목록에서 지우기'}">${ic('x','s')}</button></div>`).join('')
   :`<div class="rnote">파드나 서비스에서 <kbd>Shift</kbd>+<kbd>F</kbd></div>`;
  $('#rail').innerHTML=h;
}

/* ───────── 렌더: 본문 ───────── */
export function renderMain(){
  if(S.view==='pulses')return renderPulses();
  if(S.view==='xray')return renderXray();
  if(S.view==='admin')return renderAdmin();
  const R=RES[S.view];
  const crumbs=[`<span data-crumb="root">${S.view}</span>`];
  if(S.drill){crumbs.unshift(`<span data-crumb="back">${S.drill.from}</span><i>›</i><span data-crumb="back">${esc(S.drill.label)}</span><i>›</i>`)}
  crumbs[crumbs.length-1]=crumbs[crumbs.length-1].replace('<span','<span class="last"');
  $('#main').innerHTML=`<div class="mh">
    <div class="ttl"><div class="ic ${GR[R.g][1]}">${ic(R.ic)}</div>
      <div><h1>${R.t}<small id="cnt"></small></h1><p>${R.d}</p></div><div class="sp"></div>
      <div class="live" title="2초마다 새로 읽음"><span class="dot ${S.live?'run':''}"></span><span id="liveT">${S.live?'실시간 2s':'일시정지'}</span></div>
      <label class="flt">${ic('search','s')}<input id="flt" placeholder="이름 필터 (정규식)" value="${esc(S.filter)}" spellcheck="false"><kbd>/</kbd></label>
    </div>
    <div class="crumbs ${sim.fixture?'':'nv'}">${crumbs.join('')}${S.drill?'<em><kbd>Esc</kbd> 뒤로</em>':''}</div></div>
  <div class="kpis" id="kpis"></div>
  <div class="tw" id="tw"></div>`;
  renderTable();
}

export function renderTable(){
  relink();
  if(S.view==='pulses'||S.view==='xray'||S.view==='admin')return;
  const R=RES[S.view],rs=curRows(),cols=visCols(S.view);
  S.sel=clamp(S.sel,0,Math.max(0,rs.length-1));
  const all=R.rows().filter(r=>R.nons||S.ns==='all'||r.ns===S.ns);
  $('#cnt').textContent=`(${S.ns==='all'||R.nons?'all':S.ns})[${rs.length}${rs.length!==all.length?'/'+all.length:''}]`;
  $('#kpis').innerHTML=R.kpi(rs).map(([l,v,c])=>`<div class="kpi ${c}"><b>${v}</b><span>${l}</span></div>`).join('')+
    `<div class="lg"><span><kbd>j</kbd> <kbd>k</kbd> 이동</span><span>행 우클릭 · <b>⋯</b> 로 메뉴</span><span>머리글 눌러 정렬</span></div>`;
  const so=S.sort??R.sort?.i,dir=S.sort!=null?S.dir:R.sort?.dir||1;
  const re=S.filter?(()=>{try{return new RegExp('('+S.filter+')','ig')}catch(e){return null}})():null;
  const tw=$('#tw'),st=tw.scrollTop,OX=new Set(['IP','NODE','MEM','%MEM/R','UP-TO-DATE','AVAILABLE','IMAGE','SERVICE','NODE SELECTOR','CRONJOB','EXTERNAL-IP','VOLUME','ACCESS','INTERNAL-IP','VERSION','ROLES','MESSAGE','CURRENT','STORAGECLASS']);
  if(!rs.length){tw.innerHTML=`<div class="none"><b>표시할 ${R.t} 가 없습니다</b>${S.filter?`필터 <span class="chip mo">${esc(S.filter)}</span> 에 맞는 항목이 없어요. <kbd>Esc</kbd> 로 지웁니다.`:S.ns!=='all'?`<span class="chip mo">${esc(S.ns)}</span> 네임스페이스가 비어 있어요. <kbd>0</kbd> 을 눌러 전체를 봅니다.`:''}</div>`;return}
  tw.innerHTML=`<table class="rt"><thead><tr>${cols.map((c,i)=>`<th class="${(c.c||'').includes('r')?'r':''} ${so===i?'so':''} ${OX.has(c.h)?'ox':''}" data-sort="${i}">${c.h}${so===i?(dir>0?' ↑':' ↓'):''}</th>`).join('')}<th class="rk"></th></tr></thead><tbody>${
    rs.map((r,ri)=>`<tr data-i="${ri}" class="${R.st(r)} ${ri===S.sel?'sel':''} ${r._new&&Date.now()-r._new<1600?'new':''}">${cols.map(c=>{
      let v=c.v(r);v=c.html?v:esc(v);if(c.h==='NAME'&&re)v=v.replace(re,'<mark>$1</mark>');
      return `<td class="${c.c||''} ${OX.has(c.h)?'ox':''}">${v}</td>`}).join('')}<td class="rk"><button class="kb" data-ctx="${ri}" title="메뉴 (우클릭 · m)">${ic('more','s')}</button></td></tr>`).join('')}</tbody></table>`;
  tw.scrollTop=st;
}

export function scrollSel(){const tr=$('#tw tr.sel');if(tr)tr.scrollIntoView({block:'nearest'})}

/* ───────── 렌더: 개요 ───────── */
/** 실제 서버: Pulses 집계를 서버에서 받아 둔다. 2초 안에는 다시 받지 않는다 (WS 갱신 → refresh → renderPulses 가 부를 때마다 스로틀) */
let PD={ns:'',cid:'',data:null,at:0,busy:false};
async function pulsesFetch(){
  if(sim.fixture||PD.busy||!S.cluster)return;
  if(PD.ns===S.ns&&PD.cid===S.cluster&&Date.now()-PD.at<2000)return;
  PD.busy=true;const ns=S.ns,cid=S.cluster;
  const r=await api.pulses(cid,ns);
  PD={ns,cid,data:r.status===200?r.json:PD.cid===cid?PD.data:null,at:Date.now(),busy:false};
  if(S.view==='pulses')renderPulses();
}
const ms2min=ms=>(ms-T0)/60000;
/** 디자인 데이터(fixture)에서 개요 값을 계산한다 */
function pulsesDesign(){
  const P=PODS.filter(p=>S.ns==='all'||p.ns===S.ns);
  const D=W.filter(w=>['deploy','sts','ds'].includes(w.kind)&&(S.ns==='all'||w.ns===S.ns));
  const ew=EVENTS.filter(e=>e.type==='Warning'&&(S.ns==='all'||e.ns===S.ns)).sort((a,b)=>b.last-a.last);
  const nu=NODES.map(n=>({n,u:nodeUse(n)}));
  return {nodes:NODES.length,nodesReady:NODES.length,pods:P.length,run:P.filter(p=>p.status==='Running').length,bad:P.filter(p=>podSt(p)==='bad'),warnP:P.filter(p=>podSt(p)==='warn'),
    dN:D.length,dOk:D.filter(w=>wReady(w)===w.rep).length,ew,ew1h:ew.filter(e=>nowM()-e.last<60).length,nu,
    tc:NODES.reduce((a,n)=>a+n.cpuCap,0),tm:NODES.reduce((a,n)=>a+n.memCap,0),uc:nu.reduce((a,x)=>a+x.u.cpu,0),um:nu.reduce((a,x)=>a+x.u.mem,0),
    rc:nu.reduce((a,x)=>a+x.u.rcpu,0),rm:nu.reduce((a,x)=>a+x.u.rmem,0),
    nsStats:NSL.filter(n=>S.ns==='all'||n===S.ns).map(n=>{const ps=PODS.filter(p=>p.ns===n);return{n,t:ps.length,ok:ps.filter(p=>p.status==='Running').length,w:ps.filter(p=>podSt(p)==='warn'||podSt(p)==='run').length,b:ps.filter(p=>podSt(p)==='bad').length,c:ps.filter(p=>p.status==='Completed').length}})};
}
/** 서버 집계를 같은 모양으로 바꾼다. metrics 가 없으면 사용량(uc·um)과 노드별 %는 null 이라 화면이 n/a 로 보인다 */
function pulsesReal(){
  void pulsesFetch();
  const x=PD.data;
  if(!x)return {nodes:0,nodesReady:0,pods:0,run:0,bad:[],warnP:[],dN:0,dOk:0,ew:[],ew1h:0,nu:[],tc:0,tm:0,uc:null,um:null,rc:0,rm:0,nsStats:[]};
  const pod=p=>({...p,born:ms2min(p.born)});
  return {nodes:x.nodes.total,nodesReady:x.nodes.ready,pods:x.pods.total,run:x.pods.running,bad:x.pods.bad.map(pod),warnP:x.pods.warn.map(pod),
    dN:x.workloads.total,dOk:x.workloads.ready,ew:x.events.recent.map(e=>({...e,last:ms2min(e.last)})),ew1h:x.events.warn1h,
    nu:x.nodes.list.map(n=>({n:{name:n.name,unsched:n.unsched,cpuCap:100,memCap:100},u:{cpu:n.cpuPct,mem:n.memPct,pods:n.pods}})),
    tc:x.usage.cap.cpu,tm:x.usage.cap.mem,uc:x.usage.cpu?.used??null,um:x.usage.mem?.used??null,rc:x.usage.req.cpu,rm:x.usage.req.mem,nsStats:x.namespaces};
}
export function renderPulses(){
  const d=sim.fixture?pulsesDesign():pulsesReal();
  const {bad,warnP,tc,tm,uc,um,rc,rm,nu,nsStats}=d,run=d.run,ew=d.ew,dOk=d.dOk;
  const ub=(l,u,r,cap,f)=>{const pu=u==null||!cap?null:Math.round(u/cap*100),pr=cap?Math.round(r/cap*100):0;return `<div class="ub"><div class="l"><b>${l}</b><span>사용 ${u==null?'n/a':f(u)} · 요청 ${f(r)} / ${f(cap)}</span></div>
    <div class="ubar"><i class="rq" style="width:${clamp(pr,0,100)}%"></i><i class="us ${lvl(pu)}" style="width:${pu??0}%"></i></div></div>`};
  const mx=Math.max(...nsStats.map(s=>s.t),1);
  $('#main').innerHTML=`<div class="mh"><div class="ttl"><div class="ic g-cl">${ic('pulse')}</div><div><h1>클러스터 개요<small>${S.ns==='all'?(sim.fixture?'acme-prod-cluster':esc(curCl()?.name??'')):esc(S.ns)}</small></h1>
    <p>지금 손봐야 할 것부터 보여줍니다. 카드를 누르면 해당 목록으로 갑니다.</p></div><div class="sp"></div>
    <div class="live"><span class="dot run"></span>실시간 2s</div></div></div><div></div>
  <div class="ov">
    <div class="ovk">
      <div class="card c" data-go="nodes"><div class="h"><div class="ic g-cl">${ic('server')}</div><div><b>노드</b><small>Ready / 전체</small></div></div><div class="big">${d.nodesReady}<small> / ${d.nodes}</small></div></div>
      <div class="card c" data-go="pods"><div class="h"><div class="ic g-wl">${ic('cube')}</div><div><b>파드</b><small>Running / 전체</small></div></div><div class="big">${run}<small> / ${d.pods}</small> ${bad.length?stChip('실패 '+bad.length,'bad'):''} ${warnP.length?stChip('대기 '+warnP.length,'warn'):''}</div></div>
      <div class="card c" data-go="deploy"><div class="h"><div class="ic g-wl">${ic('layers')}</div><div><b>워크로드</b><small>준비 완료 / 전체 (deploy·sts·ds)</small></div></div><div class="big">${dOk}<small> / ${d.dN}</small> ${d.dN-dOk?stChip((d.dN-dOk)+'개 준비 안 됨','bad'):''}</div></div>
      <div class="card c" data-go="events"><div class="h"><div class="ic g-cfg">${ic('bell')}</div><div><b>경고 이벤트</b><small>최근 1시간</small></div></div><div class="big">${d.ew1h}<small> 건</small></div></div>
    </div>
    <div class="ovg">
      <div>
        <div class="card" style="margin-bottom:12px"><h3>주의가 필요한 파드 ${stChip(bad.length+warnP.length,bad.length?'bad':'ok')}<a data-go="pods">파드 전체 보기 →</a></h3>
          ${[...bad,...warnP].map(p=>`<div class="prow" data-pod="${esc(p.name)}"><span class="dot ${podSt(p)}"></span><div style="min-width:0"><b>${esc(p.name)}</b><small>${esc(p.ns)} · ${esc(p.node)} · 재시작 ${p.restarts} · ${age(p)}</small></div>${stChip(p.status,podSt(p))}</div>`).join('')||'<div class="rnote">모든 파드가 정상입니다.</div>'}
        </div>
        <div class="card"><h3>최근 경고 이벤트<a data-go="events">이벤트 전체 →</a></h3>
          ${ew.slice(0,5).map(e=>`<div class="prow" data-ev="${esc(e.name)}"><div style="min-width:0;flex:1"><b>${esc(e.reason)} <span class="chip mo">${esc(e.kind.toLowerCase())}/${esc(e.name)}</span></b><small style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(e.msg)}</small></div><span class="chip mo">×${e.count} · ${ageS(nowM()-e.last)}</span></div>`).join('')}
        </div>
      </div>
      <div>
        <div class="card" style="margin-bottom:12px"><h3>클러스터 사용률</h3>
          ${ub('CPU',uc,rc,tc,v=>(v/1000).toFixed(1)+'c')}${ub('Memory',um,rm,tm,v=>(v/1024).toFixed(1)+'Gi')}
          <div class="legend"><span><i style="background:var(--store)"></i>실사용</span><span><i style="background:var(--rq)"></i>요청(requests)</span><span><i style="background:var(--track)"></i>여유</span></div>
          <div style="margin-top:14px">${nu.map(({n,u})=>`<div class="nrow" data-node="${esc(n.name)}"><b><span class="dot ${n.unsched?'warn':'ok'}"></span>${esc(n.name)}<small></small></b>
            <div class="mini">CPU ${barH(u.cpu==null?null:Math.round(u.cpu/n.cpuCap*100))}</div><div class="mini">MEM ${barH(u.mem==null?null:Math.round(u.mem/n.memCap*100))}</div><span class="chip mo">${u.pods} pods</span></div>`).join('')}</div>
        </div>
        <div class="card"><h3>네임스페이스별 파드</h3>
          ${nsStats.map(s=>`<div class="nsrow"><b>${esc(s.n)}</b><div class="stk" style="width:${Math.max(8,s.t/mx*100)}%">${[[s.ok,'var(--ok)'],[s.c,'var(--idle)'],[s.w,'var(--warn)'],[s.b,'var(--bad)']].map(([v,c])=>v?`<i style="width:${v/s.t*100}%;background:${c}"></i>`:'').join('')}</div><span class="chip mo">${s.t}</span></div>`).join('')}
          <div class="legend"><span><i style="background:var(--ok)"></i>Running</span><span><i style="background:var(--idle)"></i>Completed</span><span><i style="background:var(--warn)"></i>대기·생성 중</span><span><i style="background:var(--bad)"></i>실패</span></div>
        </div>
      </div>
    </div>
  </div>`;
}

/* ───────── 렌더: 단축키 바 ───────── */
export function renderKeys(){
  const base=['::명령','/:필터','m:메뉴','?:도움말'];
  const R=RES[S.view];
  const ks=S.view==='pulses'||S.view==='admin'?[]:S.view==='xray'?XR_KEYS:R.keys;
  const k=(key,lb,dg)=>`<div class="k ${dg?'dg':''}" data-key="${key}"><kbd>${key==='^d'?'Ctrl+D':key==='F'?'Shift+F':key==='S'?'Shift+S':key==='X'?'Shift+X':key==='lr'?'← →':key==='+-'?'+ −':key==='enter'?'Enter':key}</kbd>${lb}</div>`;
  $('#keys').innerHTML=base.map(s=>{const i=s.lastIndexOf(':');return k(s.slice(0,i),s.slice(i+1))}).join('')+
    `<div class="k" data-key="0"><kbd>0</kbd>~<kbd>5</kbd>네임스페이스</div><span class="sep"></span>`+
    ks.map(s=>{const[a,b]=s.split(':');return k(a,KEYLBL[b],b==='delete')}).join('')+
    (S.view==='admin'&&!S.dr?k('esc','클러스터 화면으로'):S.drill||S.dr?k('esc',S.dr?'패널 닫기':'뒤로'):'')+(sim.fixture?`<span class="ver">k9s-web design v1 · 가상 데이터</span>`:'');
}
