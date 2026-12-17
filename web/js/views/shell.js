// 셸 탭: 실제 서버는 /ws/exec 로 /bin/sh 를 열고(최소 ANSI 처리), fixture 는 가상 명령 실행
import {$,esc} from '../core/util.js';
import {S} from '../core/state.js';
import {sim} from '../data/sim.js';
import {openWs} from '../data/stream.js';
import {curCl,protWhy,roWhy} from '../auth/accounts.js';
import {renderDrawer} from './drawer.js';
/* ───────── 셸 ───────── */
export const SH={};

export function renderShell(){return sim.fixture?renderSim():renderReal()}

function renderSim(){
  const p=S.dr.row,b=$('#dbody');
  if(p.status!=='Running'){b.innerHTML=`<div class="term"><div style="color:#FDA29B">error: unable to upgrade connection: container not found ("${esc(p.ctn[0].name)}")</div><div style="color:#64748B;margin-top:8px">Running 상태의 파드에서만 셸을 열 수 있습니다.</div></div>`;return}
  const h=SH[p.name]||(SH[p.name]=[`<span style="color:#64748B">kubectl exec -it ${esc(p.name)} -c ${esc(p.ctn[0].name)} -- /bin/sh</span>`,'']);
  b.innerHTML=`<div class="lbar"><span class="dot ok"></span><span>${esc(p.ctn[0].name)} · /bin/sh</span><div class="sp"></div><span>exit 로 닫기</span></div>
   <div class="term" id="term">${h.map(l=>`<div>${l}</div>`).join('')}<div class="in"><span class="pr">${esc(p.ctn[0].name)}:/app$</span><input id="shin" autocomplete="off" spellcheck="false"></div></div><div></div>`;
  const t=$('#term');t.scrollTop=t.scrollHeight;setTimeout(()=>$('#shin')?.focus(),0);
}

export const shExec=cmd=>sim.fixture?sim.shExec(cmd):sendLine(cmd);

/* ── 실제 서버: 터미널 상태(줄·커서·SGR 색)와 세션 ── */
const COL=['#64748B','#FDA29B','#A6F4C5','#FEC84B','#7DD3FC','#D6BBFB','#67E8F9','#E2E8F0'];
const MAXLINES=1000;
let SS=null; // {key,ws,lines,cur,x,style,pend,dec,state,tm,draft,note}

const newTerm=()=>({lines:[],cur:[],x:0,style:{fg:'',b:false},pend:'',dec:new TextDecoder()});

/** 출력 바이트(문자열)를 터미널 상태에 반영한다: \n \r \b, SGR 색, 줄 지우기·커서 이동 일부, 나머지 이스케이프는 버린다 */
export function termFeed(t,s){
  s=t.pend+s;t.pend='';
  for(let i=0;i<s.length;i++){
    const c=s[i];
    if(c==='\x1b'){
      const r=s.slice(i+1);
      if(!r){t.pend=s.slice(i);return}
      if(r[0]==='['){
        const m=/^\[([0-9;?]*)([ -/]*)([@-~])/.exec(r);
        if(!m){if(r.length<24){t.pend=s.slice(i);return}continue}
        csi(t,m[1],m[3]);i+=m[0].length;continue;
      }
      if(r[0]===']'){const e=/\x07|\x1b\\/.exec(r);if(!e){t.pend=s.slice(i);return}i+=e.index+e[0].length;continue}
      if('()'.includes(r[0])){if(r.length<2){t.pend=s.slice(i);return}i+=2;continue}
      i+=1;continue;
    }
    if(c==='\n'){newLine(t)}
    else if(c==='\r'){t.x=0}
    else if(c==='\b'){t.x=Math.max(0,t.x-1)}
    else if(c==='\t'){const n=8-(t.x%8);for(let k=0;k<n;k++)put(t,' ')}
    else if(c>=' '&&c!=='\x7f')put(t,c);
  }
}
function put(t,ch){
  while(t.cur.length<t.x)t.cur.push({ch:' ',st:null});
  t.cur[t.x]={ch,st:t.style.fg||t.style.b?{...t.style}:null};t.x++;
}
function newLine(t){t.lines.push(t.cur);if(t.lines.length>MAXLINES)t.lines.shift();t.cur=[];t.x=0}
function csi(t,params,fin){
  const n=+(params.split(';')[0].replace('?',''))||0;
  if(fin==='m'){
    for(const p of (params||'0').split(';').map(Number)){
      if(p===0)t.style={fg:'',b:false};else if(p===1)t.style={...t.style,b:true};else if(p===22)t.style={...t.style,b:false};
      else if(p>=30&&p<=37)t.style={...t.style,fg:COL[p-30]};else if(p>=90&&p<=97)t.style={...t.style,fg:COL[p-90]};else if(p===39)t.style={...t.style,fg:''};
    }
  }else if(fin==='K'){if(n===2){t.cur=[];}else if(n===0){t.cur.length=Math.min(t.cur.length,t.x)}else{for(let k=0;k<t.x&&k<t.cur.length;k++)t.cur[k]={ch:' ',st:null}}}
  else if(fin==='C')t.x+=n||1;else if(fin==='D')t.x=Math.max(0,t.x-(n||1));else if(fin==='G')t.x=Math.max(0,(n||1)-1);
  else if(fin==='P')t.cur.splice(t.x,n||1);
  else if(fin==='J'&&(n===2||n===3)){t.lines=[];t.cur=[];t.x=0}
}
/** 줄(셀 배열)을 HTML 로: 같은 색이 이어지는 구간마다 span */
const lineHtml=cells=>{
  let h='',run='',st=null;
  const flush=()=>{if(!run)return;h+=st?`<span style="${st.fg?`color:${st.fg};`:''}${st.b?'font-weight:700':''}">${esc(run)}</span>`:esc(run);run=''};
  for(const c of cells){const k=c.st?(c.st.fg||'')+(c.st.b?'b':''):'';if(k!==(st?(st.fg||'')+(st.b?'b':''):'')){flush();st=c.st}run+=c.ch}
  flush();return h;
};

export function closeShell(){
  if(!SS)return;
  clearTimeout(SS.tm);const ws=SS.ws;SS=null;
  try{ws.close()}catch{}
}

function size(){
  const t=$('#term');if(!t)return null;
  const m=document.createElement('span');m.textContent='M'.repeat(20);m.style.cssText='position:absolute;visibility:hidden;white-space:pre';t.appendChild(m);
  const cw=m.getBoundingClientRect().width/20;m.remove();
  const cols=Math.floor((t.clientWidth-28)/cw),rows=Math.floor((t.clientHeight-20)/20);
  return cols>0&&rows>0?[Math.min(cols,500),Math.min(rows,200)]:null;
}
const sendResize=()=>{if(!SS||SS.state!=='ready'||SS.ws.readyState!==1)return;const z=size();if(z)SS.ws.send(JSON.stringify({resize:z}))};
window.addEventListener('resize',sendResize);

function drawTerm(){
  const t=$('#term'),inn=t?.querySelector('.in');if(!t||!inn||!SS)return;
  [...t.children].forEach(c=>{if(c!==inn)c.remove()});
  const note=SS.note.map(l=>`<div>${l}</div>`).join('');
  inn.insertAdjacentHTML('beforebegin',note+SS.t.lines.map(l=>`<div>${lineHtml(l)}</div>`).join(''));
  $('#shpr').innerHTML=lineHtml(SS.t.cur);
  const live=SS.state==='ready';$('#shin').disabled=!live;
  t.scrollTop=t.scrollHeight;
}
const redraw=()=>{if(!SS||SS.tm)return;const s=SS;s.tm=setTimeout(()=>{s.tm=0;if(SS===s&&S.dr?.tab==='shell')drawTerm()},30)};

function openShell(p,name){
  const key=`${curCl().id}|${p.ns}|${p.name}|${name}`;
  if(SS?.key===key)return;
  closeShell();
  const st={key,ws:null,t:newTerm(),state:'conn',tm:0,note:[`<span style="color:#64748B">kubectl exec -it ${esc(p.name)} -c ${esc(name)} -- /bin/sh</span>`,'',`<span style="color:#64748B">연결하는 중…</span>`]};
  SS=st;
  st.ws=openWs('/ws/exec',{cid:curCl().id,ns:p.ns,pod:p.name,c:name});
  st.ws.onmessage=ev=>{
    if(typeof ev.data!=='string'){termFeed(st.t,st.t.dec.decode(new Uint8Array(ev.data),{stream:true}));redraw();return}
    let m;try{m=JSON.parse(ev.data)}catch{return}
    if(m.t==='ready'){st.state='ready';st.note.pop();sendResize();redraw();setTimeout(()=>$('#shin')?.focus(),0)}
    else if(m.t==='err'){st.note.pop();st.note.push(`<span style="color:#FDA29B">error: ${esc(m.message||'셸을 열지 못했습니다')}</span>`);st.state='end';redraw()}
    else if(m.t==='exit'&&m.message){st.bad=m.message;st.note.push(`<span style="color:#FDA29B">${esc(m.message)}</span>`);redraw()}
  };
  st.ws.onclose=()=>{
    if(st.state==='ready'){st.state='end';st.note.push('<span style="color:#64748B">세션 종료</span>')}
    else if(st.state==='conn'){st.state='end';st.note.pop();st.note.push(`<span style="color:#FDA29B">error: 연결이 거절되었습니다 (권한을 확인하세요)</span>`)}
    if(SS===st&&!st.bad&&S.dr?.tab==='shell'&&S.dr.row===p&&st.exited){S.dr.tab='describe';closeShell();return renderDrawer()}
    redraw();
  };
}

function renderReal(){
  const p=S.dr.row,b=$('#dbody'),name=p.ctn[0].name;
  if(protWhy('shell',p.ns)){
    b.innerHTML=`<div class="term"><div style="color:#FDA29B">${protWhy('shell',p.ns)}</div><div style="color:#64748B;margin-top:8px">보호된 네임스페이스에서는 셸·포트포워드·Secret 값 보기·삭제·YAML 적용을 할 수 없습니다. 읽기는 가능합니다.</div></div>`;return;
  }
  if(roWhy()){
    b.innerHTML=`<div class="term"><div style="color:#FDA29B">${curCl().ro?'읽기 전용 클러스터입니다 — 관리자 설정 › 클러스터에서 바꿀 수 있어요':'이 클러스터에는 보기 권한만 있습니다 — 관리자에게 쓰기 권한을 요청하세요'}</div><div style="color:#64748B;margin-top:8px">셸·포트포워드·Secret 값 보기는 읽기·쓰기 권한이 필요합니다.</div></div>`;return;
  }
  if(p.status!=='Running'){b.innerHTML=`<div class="term"><div style="color:#FDA29B">error: unable to upgrade connection: container not found ("${esc(name)}")</div><div style="color:#64748B;margin-top:8px">Running 상태의 파드에서만 셸을 열 수 있습니다.</div></div>`;return}
  b.innerHTML=`<div class="lbar"><span class="dot ok"></span><span>${esc(name)} · /bin/sh</span><div class="sp"></div><span>exit 로 닫기</span></div>
   <div class="term" id="term"><div class="in"><span class="pr" id="shpr"></span><input id="shin" autocomplete="off" spellcheck="false"></div></div><div></div>`;
  openShell(p,name);
  const draft=SS.draft||'';if(draft)$('#shin').value=draft;
  drawTerm();setTimeout(()=>{sendResize();$('#shin')?.focus()},0);
}

function sendLine(cmd){
  const s=SS;if(!s||s.state!=='ready'||s.ws.readyState!==1)return;
  if(/^\s*exit\s*$/.test(cmd))s.exited=true;
  s.ws.send(new TextEncoder().encode(cmd+'\r'));
  s.draft='';const i=$('#shin');if(i)i.value='';
}

/** 셸 입력칸의 특수 키: Ctrl+C·Ctrl+D 를 그대로 보낸다. 처리했으면 true */
export function shKey(e){
  if(sim.fixture||!SS||SS.state!=='ready')return false;
  if(e.ctrlKey&&(e.key==='c'||e.key==='d')&&!(e.key==='c'&&getSelection().toString())){
    e.preventDefault();SS.ws.send(new Uint8Array([e.key==='c'?3:4]));if(e.key==='d')SS.exited=true;return true;
  }
  return false;
}
/** 입력 중인 글자를 기억해 두었다가 다시 그릴 때 되살린다 */
export const shDraft=v=>{if(SS)SS.draft=v};
