// 관리자 화면: 감사 로그
import {$,H,esc,ic} from '../core/util.js';
import {AUD,AUD_MAX,MY_IP,USERS,saveAud} from '../data/store.js';
import {sim} from '../data/sim.js';
import {api} from '../data/api.js';
import {CL} from '../data/store.js';
import {S} from '../core/state.js';
import {toast} from '../views/modals.js';
import {copyText} from '../views/ctxmenu.js';
import {ACC,ago,curCl,fmtT} from '../auth/accounts.js';
import {goAdmin,renderAdmin} from './admin.js';
import {nFromAudit} from '../notify/inbox.js';
/* ───────── 감사 로그 (누가 · 언제 · 어느 클러스터에서 · 무엇을 했나) ───────── */
export const ACAT={auth:['로그인','run'],res:['리소스 변경','warn'],access:['접근·조회',''],admin:['관리','bad']};

export const AACT={login:['로그인','auth'],'login-fail':['로그인 실패','auth'],locked:['로그인 잠금','auth'],logout:['로그아웃','auth'],password:['비밀번호 변경','auth'],
  delete:['삭제','res'],scale:['스케일','res'],restart:['재시작','res'],apply:['YAML 적용','res'],trigger:['수동 실행','res'],suspend:['중지·재개','res'],cordon:['cordon','res'],
  exec:['셸 명령','access'],decode:['Secret 값 보기','access'],'port-forward':['포트포워드','access'],switch:['클러스터 전환','access'],
  'cluster-add':['클러스터 추가','admin'],'cluster-edit':['클러스터 편집','admin'],'cluster-delete':['클러스터 삭제','admin'],'cluster-ro':['읽기 전용 설정','admin'],'cluster-default':['기본 클러스터','admin'],
  'user-add':['사용자 추가','admin'],'user-edit':['사용자 편집','admin'],'user-grant':['클러스터 권한','admin'],'user-role':['역할 변경','admin'],'user-onoff':['사용 중지·재개','admin'],'user-reset':['비밀번호 초기화','admin'],'user-delete':['사용자 삭제','admin'],
  'notify-rule':['알림 규칙','admin'],'notify-channel':['알림 채널','admin'],'notify-policy':['알림 정책','admin'],'notify-test':['테스트 알림','admin'],'notify-resolve':['알림 해결 처리','admin']};

export function audit(act,tgt,o={}){
  if(!sim.fixture)return; // 실제 서버는 서버가 직접 기록한다 (화면에서 만들지 않는다)
  AUD.unshift({id:Date.now().toString(36)+Math.random().toString(36).slice(2,6),t:Date.now(),u:o.u||ACC?.id||'-',act,tgt:tgt||'',ns:o.ns||'',cl:o.cl===undefined?(ACC?curCl().name:''):o.cl,res:o.res||'ok',msg:o.msg||'',ip:MY_IP});
  if(AUD.length>AUD_MAX)AUD.length=AUD_MAX;saveAud();nFromAudit(AUD[0]);
  if(S.view==='admin'&&S.adm.tab==='audit')renderAudT();
}

S.aud={q:'',cat:'',u:'',cl:'',per:'7d',bad:false,open:null,lim:100,srv:null,det:{}};

export const PER=[['1h','1시간',H],['24h','24시간',24*H],['7d','7일',7*24*H],['all','전체',Infinity]];

export const audLbl=a=>(AACT[a]||[a])[0],audCat=a=>(AACT[a]||[,'access'])[1];

export const resChip=r=>r==='ok'?'<span class="chip ok">성공</span>':r==='deny'?'<span class="chip warn">거부</span>':'<span class="chip bad">실패</span>';

export function audRows(withFilter=true){
  if(!sim.fixture)return AUD; // 실제 서버는 필터·검색을 서버가 하고, AUD 는 받아 온 페이지다
  const a=S.aud,from=Date.now()-PER.find(p=>p[0]===a.per)[2],q=a.q.trim().toLowerCase();
  return AUD.filter(e=>e.t>=from&&(!withFilter||(!a.cat||audCat(e.act)===a.cat)&&(!a.u||e.u===a.u)&&(!a.cl||e.cl===a.cl)&&(!a.bad||e.res!=='ok')
    &&(!q||[e.u,e.act,audLbl(e.act),e.tgt,e.ns,e.cl,e.msg,e.ip].join(' ').toLowerCase().includes(q))));
}

export function admAudit(){
  const a=S.aud,kpi=kpiHtml();
  const us=sim.fixture?[...new Set(AUD.map(e=>e.u))].sort():USERS.map(u=>u.id).sort(),cls=sim.fixture?[...new Set(AUD.map(e=>e.cl).filter(Boolean))].sort():CL.map(c=>c.name).sort();
  return ['감사 로그','audit','누가 · 언제 · 어느 클러스터에서 · 무엇을 했는지 남깁니다. 기록은 고치거나 지울 수 없습니다.',
    `<button class="btn" data-aux="csv">${ic('file','s')}CSV 내보내기</button>`,kpi,
    `<div class="afb">
      <label class="flt">${ic('search','s')}<input id="audQ" placeholder="사용자 · 대상 · 내용 · IP 검색" value="${esc(a.q)}" spellcheck="false"></label>
      <div class="seg">${[['','전체'],...Object.entries(ACAT).map(([k,[l]])=>[k,l])].map(([k,l])=>`<button class="${a.cat===k?'on':''}" data-aucat="${k}">${l}</button>`).join('')}</div>
      <select class="fi" id="audU"><option value="">모든 사용자</option>${us.map(u=>`<option ${a.u===u?'selected':''}>${esc(u)}</option>`).join('')}</select>
      <select class="fi" id="audC"><option value="">모든 클러스터</option>${cls.map(c=>`<option ${a.cl===c?'selected':''}>${esc(c)}</option>`).join('')}</select>
      <div class="seg">${PER.map(([k,l])=>`<button class="${a.per===k?'on':''}" data-auper="${k}">${l}</button>`).join('')}</div>
      <div class="opt sm ${a.bad?'on':''}" data-aubad><span class="ck">${a.bad?'✓':''}</span><b>거부·실패만</b></div>
    </div>
    <div class="utw"><table class="utb atb"><thead><tr><th>시간</th><th>사용자</th><th>분류</th><th>동작</th><th>대상</th><th>클러스터</th><th>결과</th><th>내용</th></tr></thead><tbody id="audT"></tbody></table></div>
    <div id="audMore"></div>
    <div class="note run" style="max-width:1240px">${ic('shield','s')}<div>${sim.fixture?`<b>설계안 — 실제 구현 때 지킬 규칙</b><span>서버가 API 를 부를 때마다 기록하고(브라우저가 아니라), 추가만 되는 저장소에 1년 보관합니다. 관리자도 지울 수 없고, 쿠버네티스 audit log 와 같은 요청 ID 로 이어 볼 수 있게 합니다. 이 프로토타입은 이 브라우저에 최근 ${AUD_MAX}건만 둡니다.</span>`:`<b>기록은 서버가 남깁니다</b><span>서버가 API 를 부를 때마다 기록하고(브라우저가 아니라), 추가만 되는 저장소에 1년 보관합니다. 관리자도 지울 수 없고, 행을 열면 요청 ID 로 서버 로그와 이어 볼 수 있습니다.</span>`}</div></div>`];
}

/** KPI 5칸 (실제 서버는 기간만 적용한 서버 통계, fixture 는 디자인 계산) */
export function kpiHtml(){
  const a=S.aud;let v;
  if(sim.fixture){const P=audRows(false),n=f=>P.filter(f).length;v=[P.length,n(e=>e.act==='login-fail'||e.act==='locked'),n(e=>e.res==='deny'),n(e=>audCat(e.act)==='res'&&e.res==='ok'),n(e=>audCat(e.act)==='admin')]}
  else{const s=a.srv?.stats||{};v=[s.events??0,s.loginFail??0,s.deny??0,s.resChange??0,s.admin??0]}
  return [['이벤트',''],['로그인 실패','bad'],['권한 거부','warn'],['리소스 변경','run'],['관리 작업','']].map(([l,c],i)=>`<div class="kpi ${c}"><b>${v[i]}</b><span>${l} · ${PER.find(p=>p[0]===a.per)[1]}</span></div>`).join('');
}

/** 서버 조회 쿼리 문자열 (필터·검색·기간) */
export function audParams(page=true,cursor){
  const a=S.aud,p=new URLSearchParams(),per=PER.find(x=>x[0]===a.per)[2];
  if(a.cat)p.set('cat',a.cat);if(a.u)p.set('u',a.u);if(a.cl)p.set('cl',a.cl);if(a.bad)p.set('bad','1');if(a.q.trim())p.set('q',a.q.trim());
  if(per!==Infinity)p.set('from',String(Date.now()-per));
  if(page){p.set('limit','100');if(cursor)p.set('cursor',String(cursor))}
  return p.toString();
}

let audSeq=0,audTimer=0;
/** 서버에서 감사 목록을 받아 온다 (more 면 다음 페이지를 이어 붙인다). 오래된 응답은 버린다 */
export function loadAudit(more=false,delay=0){
  clearTimeout(audTimer);
  const run=async()=>{
    const my=++audSeq,a=S.aud;a.srv={...(a.srv||{}),loading:true};
    if(!more&&!$('#audT')?.children.length)renderAudT();
    const x=await api.audit.list(audParams(true,more?a.srv?.next:undefined));
    if(my!==audSeq||S.view!=='admin'||S.adm.tab!=='audit')return;
    if(x.status!==200){a.srv={...(a.srv||{}),loading:false};toast(x.json?.message||'감사 로그를 불러오지 못했습니다');renderAudT();return}
    const items=x.json.items.map(e=>({...e,id:String(e.id)}));
    if(more)AUD.push(...items);else AUD.splice(0,AUD.length,...items);
    a.srv={loading:false,total:x.json.total,next:x.json.next,stats:x.json.stats||a.srv?.stats};
    const k=document.querySelector('.kpis');if(k)k.innerHTML=kpiHtml();
    renderAudT();
  };
  if(delay)audTimer=setTimeout(run,delay);else run();
}

/** 감사 표를 다시 보여 준다 (fixture 는 즉시 다시 그리고, 실제 서버는 서버에서 다시 받는다) */
export const audShow=(delay=0)=>sim.fixture?renderAudT():loadAudit(false,delay);

export function renderAudT(){
  const el=$('#audT');if(!el)return;
  const R=audRows(),a=S.aud,L=sim.fixture?R.slice(0,a.lim):R;
  el.innerHTML=L.map(e=>{const c=audCat(e.act),o=a.open===e.id;
    return `<tr class="ar ${e.res!=='ok'?'bad':''} ${o?'open':''}" data-aid="${e.id}"><td title="${fmtT(e.t)}"><b class="m">${new Date(e.t).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})}</b><small>${Date.now()-e.t<24*H?ago(e.t):new Date(e.t).toLocaleDateString('ko-KR',{month:'short',day:'numeric',weekday:'short'})}</small></td>
      <td><div class="uw"><span class="av sm ${USERS.find(u=>u.id===e.u)?.role||''}">${esc((e.u||'-')[0].toUpperCase())}</span><span class="m">${esc(e.u)}</span></div></td>
      <td><span class="chip ${ACAT[c][1]}">${ACAT[c][0]}</span></td><td><b>${audLbl(e.act)}</b></td>
      <td><span class="m">${esc(e.tgt||'-')}</span>${e.ns?`<small class="m">ns ${esc(e.ns)}</small>`:''}</td><td><span class="m" style="color:var(--mut)">${esc(e.cl||'-')}</span></td>
      <td>${resChip(e.res)}</td><td class="amsg">${esc(e.msg||'')}</td></tr>
      ${o?`<tr class="ad"><td colspan="8"><pre class="m">${esc(JSON.stringify({time:new Date(e.t).toISOString(),user:e.u,sourceIP:e.ip,action:e.act,category:c,cluster:e.cl||null,namespace:e.ns||null,target:e.tgt||null,result:e.res,detail:e.msg||null,requestID:sim.fixture?'req-'+e.id:(a.det[e.id]?.reqId||'…'),...(!sim.fixture&&a.det[e.id]?.detail?{extra:a.det[e.id].detail}:{})},null,2))}</pre>
        <div class="fh">${e.u!=='-'?`<button class="btn s" data-auu="${esc(e.u)}">${ic('user','s')}이 사용자 기록만</button>`:''}${e.tgt?`<button class="btn s" data-auq="${esc(e.tgt)}">${ic('search','s')}이 대상 기록만</button>`:''}<button class="btn s" data-aucp="${e.id}">${ic('copy','s')}JSON 복사</button></div></td></tr>`:''}`}).join('')
    ||`<tr><td colspan="8" class="aemp">${!sim.fixture&&a.srv?.loading?'불러오는 중…':'조건에 맞는 기록이 없습니다.'}</td></tr>`;
  if(!sim.fixture){const sv=a.srv;$('#audMore').innerHTML=sv?.next?`<div class="amore"><span>${sv.total}건 중 ${R.length}건 표시</span><button class="btn s" data-aux="more">100건 더 보기</button></div>`:R.length?`<div class="amore"><span>${sv?.total??R.length}건</span></div>`:'';return}
  $('#audMore').innerHTML=R.length>a.lim?`<div class="amore"><span>${R.length}건 중 ${a.lim}건 표시</span><button class="btn s" data-aux="more">100건 더 보기</button></div>`:R.length?`<div class="amore"><span>${R.length}건</span></div>`:'';
}

export function audCsv(){
  if(!sim.fixture){const a=document.createElement('a');a.href=api.audit.csvUrl(audParams(false));a.download='';a.click();toast(`감사 로그 ${S.aud.srv?.total??0}건을 CSV 로 내보냈습니다`);return}
  const q=v=>`"${String(v??'').replace(/"/g,'""')}"`,R=audRows();
  const csv='﻿'+[['시간','사용자','IP','분류','동작','대상','네임스페이스','클러스터','결과','내용'].join(','),
    ...R.map(e=>[new Date(e.t).toISOString(),e.u,e.ip,ACAT[audCat(e.act)][0],audLbl(e.act),e.tgt,e.ns,e.cl,{ok:'성공',deny:'거부',fail:'실패'}[e.res],e.msg].map(q).join(','))].join('\r\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download=`k9sweb-audit-${new Date().toISOString().slice(0,10)}.csv`;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);toast(`감사 로그 ${R.length}건을 CSV 로 내보냈습니다`);
}

export function goAudit(f){S.aud={...S.aud,q:'',cat:'',u:'',cl:'',bad:false,open:null,lim:100,...f};goAdmin('audit')}

export function auditClick(t,d){
  if(d.aid&&!t.closest('.ad')){S.aud.open=S.aud.open===d.aid?null:d.aid;renderAudT();if(!sim.fixture&&S.aud.open&&!S.aud.det[d.aid])api.audit.one(d.aid).then(x=>{if(x.status===200){S.aud.det[d.aid]=x.json;renderAudT()}});return true}
  if(d.aucat!==undefined){S.aud.cat=d.aucat;S.aud.lim=100;renderAdmin();return true}
  if(d.auper){S.aud.per=d.auper;S.aud.lim=100;renderAdmin();return true}
  if(d.aubad!==undefined){S.aud.bad=!S.aud.bad;renderAdmin();return true}
  if(d.auu){S.aud.u=d.auu;S.aud.open=null;renderAdmin();return true}
  if(d.auq){S.aud.q=d.auq;S.aud.open=null;renderAdmin();return true}
  if(d.aucp){const e=AUD.find(x=>x.id===d.aucp);copyText(JSON.stringify(e),'기록을 JSON 으로 복사했습니다');return true}
  if(d.aux==='more'){S.aud.lim+=100;if(sim.fixture)renderAudT();else loadAudit(true);return true}
  if(d.aux==='csv'){audCsv();return true}
  return false;
}
