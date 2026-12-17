// 로그 탭 렌더링: 실제 서버는 /ws/logs 스트림, fixture 는 가상 로그 생성
import {$,esc} from '../core/util.js';
import {PODS} from '../data/store.js';
import {sim} from '../data/sim.js';
import {S} from '../core/state.js';
import {openWs} from '../data/stream.js';
import {curCl} from '../auth/accounts.js';
/* ───────── 로그 ───────── */
export let logTimer=null;

export const logLine=(p,cn)=>sim.logLine(p,cn);

export const logsFor=(p,ci,prev)=>sim.logsFor(p,ci,prev);

/* 실제 서버 스트림: 컨테이너·이전 컨테이너가 바뀌면 새로 연결하고, 같은 대상이면 다시 그려도 연결을 유지한다 */
let LS=null; // {key,ws,lines,state:'conn'|'live'|'end',err,tm}
const LV=s=>/\b(ERROR|ERR|FATAL|PANIC|CRIT)\b/i.test(s)?'E':/\bWARN(ING)?\b/i.test(s)?'W':/\b(DEBUG|TRACE|DBG)\b/i.test(s)?'D':'I';
const parseLine=s=>{const m=/^(\d{4}-\d\d-\d\dT[\d:.]+Z) ([\s\S]*)$/.exec(s);return m?{ts:new Date(m[1]),lv:LV(m[2]),msg:m[2]}:{ts:new Date(),lv:LV(s),msg:s}};

export function closeLogs(){
  if(!LS)return;
  clearTimeout(LS.tm);const ws=LS.ws;LS=null;
  try{ws.close()}catch{}
}

function openLogs(p,d){
  const name=p.ctn[d.ctn].name,key=`${curCl().id}|${p.ns}|${p.name}|${name}|${d.prev?1:0}`;
  if(LS?.key===key)return;
  closeLogs();
  const follow=!d.prev&&p.status==='Running';
  const st={key,ws:null,lines:[],state:'conn',err:'',tm:0};
  LS=st;
  st.ws=openWs('/ws/logs',{cid:curCl().id,ns:p.ns,pod:p.name,c:name,follow:follow?'1':'',previous:d.prev?'1':'',tail:400});
  const redraw=()=>{if(st.tm)return;st.tm=setTimeout(()=>{st.tm=0;if(LS===st&&S.dr?.tab==='logs')drawLogs()},100)};
  st.ws.onmessage=ev=>{
    let m;try{m=JSON.parse(ev.data)}catch{return}
    if(m.t==='lines'){st.state=follow?'live':'conn';for(const l of m.lines)st.lines.push(parseLine(l));if(st.lines.length>400)st.lines.splice(0,st.lines.length-400);redraw()}
    else if(m.t==='end'){st.state='end';redraw()}
    else if(m.t==='err'){st.state='end';st.err=m.message||'로그를 불러오지 못했습니다';redraw()}
  };
  st.ws.onopen=()=>{if(follow&&st.state==='conn')st.state='live';redraw()};
  st.ws.onclose=()=>{if(st.state!=='end'){st.state='end';redraw()}};
}

export function renderLogs(){
  const d=S.dr,p=d.kind==='jobs'?PODS.find(x=>x.w.job===d.row):d.row,b=$('#dbody');
  if(!p){b.innerHTML='<div class="logv"><div class="em">파드가 없습니다.</div></div>';return}
  const canPrev=p.restarts>0;
  b.innerHTML=`<div class="lbar"><select id="lctn">${p.ctn.map((c,i)=>`<option value="${i}" ${i===d.ctn?'selected':''}>${esc(c.name)}</option>`).join('')}</select>
    <label><button class="sw ${d.follow?'on':''}" data-lt="follow"></button>따라가기</label><label><button class="sw ${d.ts?'on':''}" data-lt="ts"></button>시각</label>
    <label><button class="sw ${d.wrap?'on':''}" data-lt="wrap"></button>줄바꿈</label>${canPrev?`<label title="kubectl logs -p"><button class="sw ${d.prev?'on':''}" data-lt="prev"></button>이전 컨테이너</label>`:''}
    <div class="sp"></div><input id="lflt" placeholder="로그 필터" value="${esc(d.lf)}" spellcheck="false"></div>
    <div class="logv ${d.wrap?'wrap':''}" id="logv"></div><div class="lfoot" id="lfoot"></div>`;
  if(!sim.fixture){if(p.status==='Pending'||p.status==='ImagePullBackOff')closeLogs();else openLogs(p,d)}
  drawLogs();
  if(sim.fixture&&!d.prev&&p.status==='Running')logTimer=setInterval(()=>{if(!S.dr||S.dr.tab!=='logs')return stopLogs();const ls=logsFor(p,S.dr.ctn);const l=logLine(p,p.ctn[S.dr.ctn].name);if(l)ls.push(l);if(ls.length>400)ls.shift();drawLogs()},700);
}

export function drawLogs(){
  const d=S.dr,p=d.kind==='jobs'?PODS.find(x=>x.w.job===d.row):d.row,v=$('#logv');if(!v)return;
  let ls=sim.fixture?(d.prev?prevLogs(p):logsFor(p,d.ctn)):(LS?.lines||[]);
  const tot=ls.length;if(d.lf)ls=ls.filter(l=>l.msg.toLowerCase().includes(d.lf.toLowerCase()));
  const L={I:'INFO ',W:'WARN ',E:'ERROR',D:'DEBUG'};
  const none=LS?.err?esc(LS.err):LS?.state==='conn'&&!sim.fixture?'로그를 불러오는 중입니다…':p.status==='Pending'?'파드가 아직 노드에 올라가지 않아 로그가 없습니다.':p.status==='ImagePullBackOff'?'컨테이너가 시작되지 않아 로그가 없습니다. Events 탭에서 이미지 오류를 확인하세요.':'필터에 맞는 줄이 없습니다.';
  v.innerHTML=ls.length?ls.map(l=>`<div>${d.ts?`<span class="ts">${l.ts.toISOString().slice(11,23)}</span> `:''}<span class="${l.lv}">${L[l.lv]}</span> ${esc(l.msg)}</div>`).join('')
    :`<div class="em">${none}</div>`;
  if(d.follow)v.scrollTop=v.scrollHeight;
  const live=sim.fixture?p.status==='Running':LS?.state==='live';
  $('#lfoot').innerHTML=`<span>${d.prev?'<b>previous</b>':live?'<b>● streaming</b>':'stopped'}</span><span>${ls.length}/${tot} lines</span><span>kubectl logs ${esc(p.name)} -c ${esc(p.ctn[d.ctn].name)}${d.prev?' -p':''} -f</span>`;
}

export const prevLogs=p=>sim.prevLogs(p);

export function stopLogs(){if(logTimer){clearInterval(logTimer);logTimer=null}}
