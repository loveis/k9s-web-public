// 관리자 화면: 알림 규칙·채널·공통 정책
import {$,esc,ic} from '../core/util.js';
import {CL,NT,saveNt} from '../data/store.js';
import {NCH} from './defaults.js';
import {S} from '../core/state.js';
import {closeModal,modal,toast} from '../views/modals.js';
import {ago,envChip} from '../auth/accounts.js';
import {renderAdmin} from '../admin/admin.js';
import {audit} from '../admin/audit.js';
import {tgBubble,tgCheck} from './inbox.js';
import {emailClick} from './email.js';
import {api} from '../data/api.js';
import {sim} from '../data/sim.js';
import {chBody,ruleBody,testSummary} from './pure.js';
import {loadNotify} from './remote.js';
/* ───────── 알림 설정 (관리자 전용: 규칙 · 채널 · 공통 정책) ───────── */
export const NCAT={state:'클러스터 상태',usage:'사용량',conn:'연결',sec:'보안',job:'내 작업'};

export const NSEV={high:['높음','bad'],mid:['보통','warn'],low:['낮음','wait']};

export const NTO={perm:'그 클러스터 권한자',edit:'읽기·쓰기 권한자',admin:'관리자만',actor:'작업한 사람'};

S.nt={tab:'rules',cat:''};

export let RF=null,CH=null,PD=null;
export const set_CH=v=>CH=v;
export const set_PD=v=>PD=v;
   /* 규칙 · 채널 · 정책 편집 초안 */
export const scoped=r=>['state','usage','conn'].includes(r.cat);

export const condHtml=(r,edit)=>esc(r.cond).replace(/\{(\w+)\}/g,(m,k)=>{const f=r.pf.find(x=>x[0]===k);
  return edit?`<input class="fi m nin" type="number" data-rp="${k}" min="${f[2]}" max="${f[3]}" value="${r.p[k]}">`:`<b class="np">${r.p[k]}</b>`});

/* 서버가 측정할 수 없다고 알려 준 규칙 (pfd 는 항상, pvc 는 kubelet 통계를 못 읽을 때) */
export const unmTxt=r=>r.unmeasurable?`<span class="chip wait">측정 불가</span> <small style="color:var(--mut)">${esc(r.unmeasurable)}</small>`:r.unmeasurableCl?.length?`<span class="chip wait" title="${esc(r.unmeasurableCl.map(id=>CL.find(c=>c.id===id)?.name||id).join(', '))}">일부 클러스터 측정 불가</span>`:'';

export const scopeTxt=r=>!scoped(r)?'<span style="color:var(--mut)">-</span>':r.scope==='all'?'모든 클러스터':r.scope.map(id=>CL.find(c=>c.id===id)?.name).filter(Boolean).map(n=>`<span class="m">${esc(n)}</span>`).join('<br>')||'<span style="color:var(--bad)">없음</span>';

export const chIcons=r=>`<div class="nchs">${NCH.map(([k,l,i])=>{const g=NT.ch[k].on,on=k==='app'||r.ch[k];return `<span class="${on&&g?'on':''} ${g?'':'na'}" title="${l}${!g?' — 채널이 꺼져 있음':on?' 보냄':' 안 보냄'}">${ic(i,'s')}</span>`}).join('')}</div>`;

export function admNotify(){
  const R=NT.rules,on=R.filter(r=>r.on),t=S.nt.tab;
  if(t==='channels'&&!CH)CH=JSON.parse(JSON.stringify(NT.ch));
  if(t==='policy'&&!PD)PD={...NT.pol};
  const kpi=[['켜진 규칙',`${on.length}/${R.length}`,''],['높음 규칙',on.filter(r=>r.sev==='high').length,'bad'],['연결된 채널',`${NCH.filter(([k])=>NT.ch[k].on).length}/${NCH.length}`,'run'],
    ['조용한 시간',NT.pol.quiet?`${NT.pol.qf}–${NT.pol.qt}`:'꺼짐',''],['묶기',`${NT.pol.grp}분`,'']].map(([l,v,c])=>`<div class="kpi ${c}"><b>${v}</b><span>${l}</span></div>`).join('');
  const tabs=`<div class="seg" style="margin-bottom:14px">${[['rules','알림 규칙'],['channels','받는 채널'],['policy','공통 정책']].map(([k,l])=>`<button class="${t===k?'on':''}" data-nttab="${k}">${l}</button>`).join('')}</div>`;
  return ['알림 설정','bell','어떤 일이 생기면, 누구에게, 어디로 알릴지 정합니다. 일반 사용자는 자기가 권한을 가진 클러스터의 알림만 받습니다.',
    `<button class="btn" data-nttest>${ic('bell','s')}테스트 알림 보내기</button>`,kpi,tabs+(t==='channels'?ntChannels():t==='policy'?ntPolicy():ntRules())];
}

export function ntRules(){
  const c=S.nt.cat,L=NT.rules.filter(r=>!c||r.cat===c);
  return `<div class="afb"><div class="seg">${[['','전체'],...Object.entries(NCAT)].map(([k,l])=>`<button class="${c===k?'on':''}" data-ntcat="${k}">${l}<em>${NT.rules.filter(r=>!k||r.cat===k).length}</em></button>`).join('')}</div></div>
  <div class="utw"><table class="utb ntb"><thead><tr><th></th><th>규칙 · 조건</th><th>분류</th><th>심각도</th><th>대상 클러스터</th><th>받는 사람</th><th>채널</th><th></th></tr></thead><tbody>
  ${L.map(r=>`<tr class="${r.on?'':'off'}"><td><button class="sw ${r.on?'on':''}" data-ntr="${r.id}" title="${r.on?'끄기':'켜기'}"></button></td>
    <td><b>${esc(r.name)}</b><small>${condHtml(r)}</small>${unmTxt(r)}</td><td><span class="chip">${NCAT[r.cat]}</span></td><td><span class="chip ${NSEV[r.sev][1]}">${NSEV[r.sev][0]}</span></td>
    <td>${scopeTxt(r)}</td><td>${NTO[r.to]}</td><td>${chIcons(r)}</td><td class="ua"><button class="btn s" data-nte="${r.id}">${ic('edit','s')}편집</button></td></tr>`).join('')}</tbody></table></div>
  <div class="note run" style="max-width:1240px">${ic('shield','s')}<div><b>앱 안 알림은 늘 켜져 있습니다</b><span>켜진 규칙은 모두 앱 알림함에 남고, 채널 아이콘이 파란 곳으로 함께 보냅니다. 점선 아이콘은 「받는 채널」에서 아직 연결하지 않은 채널입니다.</span></div></div>`;
}

/* 규칙 편집 창 */
export function ruleForm(id){const r=NT.rules.find(x=>x.id===id);RF=JSON.parse(JSON.stringify(r));renderRuleForm()}

export function renderRuleForm(){
  const r=RF,cl=r.scope==='all'?CL[0]:CL.find(c=>c.id===r.scope[0])||CL[0];
  const tos=r.cat==='job'?['actor']:r.cat==='sec'?['admin']:['perm','edit','admin'];
  modal(`<div class="mdl wide"><div class="mt"><div class="ic ${NSEV[r.sev][1]==='wait'?'run':NSEV[r.sev][1]}">${ic('bell')}</div><div><h3>${esc(r.name)}</h3><p>${NCAT[r.cat]} 알림 규칙을 고칩니다.</p></div></div>
  <div class="mb form">
    <div class="opt ${r.on?'on':''}" data-rf="on" style="border-top:0"><span class="ck">${r.on?'✓':''}</span><div><b>이 규칙 켜기</b><span>끄면 앱 알림함에도 남지 않습니다.</span></div></div>
    <div class="fsec">조건</div><div class="ncond">${condHtml(r,true)}</div><div class="fe" id="rfErr"></div>
    <div class="row" style="margin-top:10px"><b>심각도</b><div class="seg">${Object.entries(NSEV).map(([k,[l]])=>`<button class="${r.sev===k?'on':''}" data-rsev="${k}">${l}</button>`).join('')}</div></div>
    ${scoped(r)?`<div class="fsec">대상 클러스터</div><div class="seg"><button class="${r.scope==='all'?'on':''}" data-rscope="all">모든 클러스터</button><button class="${r.scope!=='all'?'on':''}" data-rscope="pick">고르기</button></div>
      ${r.scope!=='all'?`<div style="margin-top:6px">${CL.map(c=>`<div class="opt ${r.scope.includes(c.id)?'on':''}" data-rcl="${c.id}"><span class="ck">${r.scope.includes(c.id)?'✓':''}</span><div><b class="m">${esc(c.name)} ${envChip(c.env)}</b><span>${esc(c.desc||'')}</span></div></div>`).join('')}</div>`:''}`:''}
    <div class="fsec">받는 사람</div><div class="seg">${tos.map(k=>`<button class="${r.to===k?'on':''}" data-rto="${k}">${NTO[k]}</button>`).join('')}</div>
    <div class="fh">${r.cat==='sec'?'보안 알림은 관리자만 받습니다.':r.cat==='job'?'작업을 시작한 사람에게만 갑니다.':'할당받지 않은 클러스터의 알림은 누구도 받지 않습니다.'}</div>
    <div class="fsec">채널</div>
    ${NCH.map(([k,l,i])=>{const g=NT.ch[k].on,on=k==='app'||r.ch[k];return `<div class="opt ${on&&g?'on':''}" ${k==='app'||!g?'style="opacity:.6;cursor:default"':`data-rch="${k}"`}><span class="ck">${on&&g?'✓':''}</span><div><b>${l}</b><span>${k==='app'?'항상 보냄':!g?'「받는 채널」에서 먼저 연결하세요':k==='slack'?esc(NT.ch.slack.chan):k==='telegram'?esc(NT.ch.telegram.chat)+(NT.ch.telegram.silent&&r.sev!=='high'?' · 소리 없이':''):k==='browser'&&NT.ch.browser.high?'채널 설정: 높음만 보냄':''}</span></div></div>`}).join('')}
    <div class="fsec">미리보기</div>
    <div class="npv"><div class="nh"><span class="chip ${NSEV[r.sev][1]}">${NSEV[r.sev][0]}</span><b>${esc(r.name)}</b><small>방금</small></div><div class="nb m">${esc(r.ex)}</div>
      <div class="nf">${scoped(r)?esc(cl.name)+' · ':''}${NTO[r.to]}에게 · ${NCH.filter(([k])=>NT.ch[k].on&&(k==='app'||r.ch[k])).map(x=>x[1]).join(', ')}</div></div>
  </div>
  <div class="mf"><span class="sp"></span><button class="btn" data-m="close">취소</button><button class="btn p" data-rx="save">저장</button></div></div>`,{form:1});
}

export function ruleSave(){
  const r=RF,bad=r.pf.find(([k,,a,b])=>!(r.p[k]>=a&&r.p[k]<=b));
  if(bad){$('#rfErr').textContent=`${bad[2]}~${bad[3]}${bad[1]} 사이로 넣으세요.`;return}
  if(r.scope!=='all'&&!r.scope.length){$('#rfErr').textContent='';return toast('대상 클러스터를 하나 이상 고르세요')}
  if(!sim.fixture)return ruleSaveRemote(r);
  const i=NT.rules.findIndex(x=>x.id===r.id);NT.rules[i]=r;saveNt();closeModal();renderAdmin();
  audit('notify-rule',r.name,{cl:'',msg:`${r.on?'켬':'끔'} · ${NSEV[r.sev][0]} · ${r.cond.replace(/\{(\w+)\}/g,(m,k)=>r.p[k])}`});toast(`「${r.name}」 규칙을 저장했습니다`);
}

async function ruleSaveRemote(r){
  const res=await api.notify.rule(r.id,ruleBody(r,scoped(r)));
  if(res.status!==200)return toast(res.json.message||'규칙을 저장하지 못했습니다');
  Object.assign(NT.rules.find(x=>x.id===r.id),res.json.rule);closeModal();renderAdmin();toast(`「${r.name}」 규칙을 저장했습니다`);
}

async function ruleToggleRemote(id){
  const r=NT.rules.find(x=>x.id===id),res=await api.notify.rule(id,{on:!r.on});
  if(res.status!==200)return toast(res.json.message||'규칙을 바꾸지 못했습니다');
  Object.assign(r,res.json.rule);renderAdmin();toast(`「${r.name}」 ${r.on?'켬':'끔'}`);
}

/* 받는 채널 */
export const brPerm=()=>typeof Notification==='undefined'?['지원하지 않는 브라우저','bad']:{granted:['허용됨','ok'],denied:['거부됨 — 브라우저 설정에서 풀어 주세요','bad'],default:['아직 묻지 않음','wait']}[Notification.permission];

/* 저장된 비밀 값은 서버가 돌려주지 않는다 — 비워 두면 그대로 두고, 채우면 바꾼다 */
const secPh='저장되어 있음 — 바꿀 때만 입력';
const secChip=k=>NT.ch[k].hasSecret?' <span class="chip ok">비밀 값 저장됨</span>':'';

export function ntChannels(){
  const dirty=k=>JSON.stringify(CH[k])!==JSON.stringify(NT.ch[k]),f=(k,fl,lbl,ph,o={})=>`<label class="fl"><span>${lbl}</span>${o.pw?`<div class="ipw">`:''}<input class="fi ${o.m?'m':''}" ${o.pw?`type="password" id="cf-${k}-${fl}"`:''} data-cf="${k}|${fl}" value="${esc(CH[k][fl]||'')}" placeholder="${o.pw&&NT.ch[k].hasSecret?secPh:ph}" spellcheck="false">${o.pw?`<button type="button" class="eye" data-eye="cf-${k}-${fl}">${ic('eye','s')}</button></div>`:''}<div class="fe" id="cfe-${k}-${fl}"></div></label>`;
  const op=(k,fl,b,s)=>`<div class="opt ${CH[k][fl]?'on':''}" data-cft="${k}|${fl}"><span class="ck">${CH[k][fl]?'✓':''}</span><div><b>${b}</b><span>${s}</span></div></div>`;
  const card=(k,body,st)=>{const [,l,i]=NCH.find(x=>x[0]===k);return `<div class="acard nc"><div class="nh2"><span class="xk g-cl">${ic(i,'s')}</span><div><h3>${l}</h3><p>${st}</p></div>${k==='app'?'<span class="chip ok" style="margin-left:auto">항상 켜짐</span>':`<button class="sw ${CH[k].on?'on':''}" data-nchon="${k}" title="${CH[k].on?'끄기':'켜기'}"></button>`}</div>${body}
    ${k==='app'?'':`<div class="nca">${dirty(k)?'<span class="dirty">저장하지 않은 변경</span>':''}<button class="btn s" data-ncx="test|${k}" ${CH[k].on?'':'disabled'}>${ic('bell','s')}테스트 보내기</button><button class="btn s p" data-ncx="save|${k}" ${dirty(k)?'':'disabled'}>저장</button></div>`}</div>`};
  const bp=brPerm();
  return `<div class="ncards">
  ${card('app',`<div class="kv"><b>보는 곳</b><span>상단 벨 아이콘 · 알림함</span></div><div class="kv"><b>보관</b><span>30일, 읽음 표시는 사용자별</span></div><div class="kv"><b>받는 사람</b><span>규칙의 「받는 사람」 + 클러스터 권한</span></div>`,'모든 알림을 모아 두는 기본 보관함입니다.')}
  ${card('browser',`<div class="kv"><b>이 브라우저 권한</b><span><span class="chip ${bp[1]}">${bp[0]}</span> ${typeof Notification!=='undefined'&&Notification.permission==='default'?'<button class="btn s" data-ncperm>권한 요청</button>':''}</span></div>${op('browser','high','높음만 보냄','탭이 뒤에 있을 때 심각한 것만 띄웁니다.')}`,'탭을 보고 있지 않을 때 운영체제 알림으로 띄웁니다. 사용자마다 브라우저에서 허용해야 합니다.')}
  ${card('slack',f('slack','url','Incoming Webhook URL','https://hooks.slack.com/services/…',{m:1,pw:1})+f('slack','chan','채널','#k8s-alerts',{m:1})+`<div class="fh">${NT.ch.slack.ok?`마지막 전송 성공 ${ago(NT.ch.slack.ok)}`:'아직 보낸 적 없음'}${secChip('slack')}${NT.ch.slack.err?` · <span style="color:var(--bad)">${esc(NT.ch.slack.err)}</span>`:''} · URL 은 서버에 암호화해 보관${sim.fixture?' (설계안)':''}</div>`,'팀 채널로 보냅니다. 심각도별 색과 클러스터 이름을 붙입니다.')}
  ${card('telegram',`<div class="fl"><span style="display:block;font-weight:600;margin-bottom:6px">봇 토큰</span><div style="display:flex;gap:6px"><div class="ipw" style="flex:1"><input class="fi m" type="password" id="cf-telegram-token" data-cf="telegram|token" value="${esc(CH.telegram.token||'')}" placeholder="${NT.ch.telegram.hasSecret?secPh:'123456789:AAH…'}" spellcheck="false"><button type="button" class="eye" data-eye="cf-telegram-token">${ic('eye','s')}</button></div><button class="btn s" data-tgchk>봇 확인</button></div><div class="fe" id="cfe-telegram-token"></div>${CH.telegram.bot?`<div class="fh"><span class="chip ok">확인됨</span> <span class="m">${esc(CH.telegram.bot)}</span>${secChip('telegram')}</div>`:secChip('telegram')?`<div class="fh">${secChip('telegram')}</div>`:''}</div>`
    +f('telegram','chat','Chat ID','-1001234567890 또는 @channel_name',{m:1})
    +`<label class="fl"><span>메시지 형식</span><select class="fi" data-cf="telegram|fmt">${[['html','HTML'],['md','MarkdownV2']].map(([v,l])=>`<option value="${v}" ${CH.telegram.fmt===v?'selected':''}>${l}</option>`).join('')}</select></label>`
    +op('telegram','silent','낮음 · 보통은 소리 없이 보냄','disable_notification 으로 보내 밤에 폰이 울리지 않게 합니다.')
    +`<div class="fsec" style="margin-top:10px">미리보기</div>${tgBubble('high','파드 재시작 반복','pod/agent-runtime-gvm6rh64p9-bmmgq CrashLoopBackOff · 10분 안에 5번 재시작','acme-dev-cluster','acme-dev')}
    <div class="fh">${NT.ch.telegram.ok?`마지막 전송 성공 ${ago(NT.ch.telegram.ok)} · `:''}@BotFather 로 봇을 만들고 그룹에 초대한 뒤 chat ID 를 넣으세요. 토큰은 서버에 암호화해 보관${sim.fixture?' (설계안)':''}</div>`,'Telegram 봇이 그룹이나 채널로 메시지를 보냅니다. 휴대폰으로 바로 받습니다.')}
  ${card('email',`<div class="fsec" style="margin-top:0;border-top:0;padding-top:0">보내는 서버</div>`+f('email','smtp','SMTP 서버 (호스트:포트)','smtp.example.com:587',{m:1})
    +`<div class="fl"><span style="display:block;font-weight:600;margin-bottom:6px">보안 연결</span><div class="seg">${[['starttls','STARTTLS · 587'],['ssl','SSL/TLS · 465'],['none','없음 · 25']].map(([v,l])=>`<button type="button" class="${CH.email.sec===v?'on':''}" data-emsec="${v}">${l}</button>`).join('')}</div>
      ${CH.email.sec==='none'?`<div class="note warn" style="margin-top:8px">${ic('shield','s')}<div><b>암호화 없이 보냅니다</b><span>계정 비밀번호와 메일 내용이 네트워크에 그대로 지나갑니다. 사내 릴레이 서버에서만 쓰세요.</span></div></div>`:''}</div>`
    +op('email','auth','SMTP 로그인 사용','Gmail · Microsoft 365 · 사내 Exchange 등 대부분의 메일 서버는 계정 인증이 필요합니다.')
    +(CH.email.auth?f('email','login','계정 (사용자 이름)','alerts@acme.local',{m:1})+f('email','pass','비밀번호 · 앱 비밀번호','2단계 인증 계정은 앱 비밀번호',{m:1,pw:1}):'')
    +`<div class="fsec">보내는 사람 · 받는 사람</div>`+(sim.fixture?'':`<div class="fh">${secChip('email')}${NT.ch.email.err?` <span style="color:var(--bad)">${esc(NT.ch.email.err)}</span>`:''}</div>`)+f('email','from','보내는 주소 (From)','k9s-alerts@example.com',{m:1})+f('email','fromName','보내는 이름','k9s web 알림')
    +f('email','to','추가로 받을 주소','oncall@example.com, team@example.com')+op('email','user','사용자 계정 이메일로도 보냄','규칙의 받는 사람 중 이메일이 등록된 사람에게 보냅니다.')+op('email','digest','높음은 바로, 나머지는 하루 한 번 묶어서','메일함이 넘치지 않게 합니다. 매일 09:00 요약.')
    +`<div class="fh"><button class="btn s" data-empv="instant">${ic('eye','s')}템플릿 미리보기</button><span>즉시 알림 · 해결됨 · 하루 요약 · 계정과 비밀번호는 서버에 암호화해 보관${sim.fixture?' (설계안)':''}</span></div>`,'당직자나 관리자에게 메일로 보냅니다.')}
  ${card('webhook',f('webhook','url','URL','https://alert-gw.example.com/k9s',{m:1})+(sim.fixture?'':f('webhook','secret','서명 비밀키 (HMAC)','비워 두면 켤 때 자동으로 만들어 한 번만 보여 줍니다',{m:1,pw:1})+`<div class="fh">${secChip('webhook')||'아직 비밀키가 없습니다'}${NT.ch.webhook.err?` · <span style="color:var(--bad)">${esc(NT.ch.webhook.err)}</span>`:''}</div>`)+`<label class="fl"><span>형식</span><select class="fi" data-cf="webhook|fmt">${[['json','k9s web JSON'],['am','Alertmanager 호환'],['teams','Microsoft Teams 카드']].map(([v,l])=>`<option value="${v}" ${CH.webhook.fmt===v?'selected':''}>${l}</option>`).join('')}</select></label>`,'다른 시스템(PagerDuty, Teams, 사내 알림 게이트웨이)으로 넘깁니다.')}
  </div>`;
}

export function chValidate(k){
  const c=CH[k],e={};
  if(c.on&&k==='slack'){if(!/^https:\/\/hooks\.slack\.com\/services\/\S+$/.test(c.url||''))e.url='https://hooks.slack.com/services/ 로 시작하는 주소를 넣으세요.';if(!/^#\S+$/.test(c.chan||''))e.chan='# 으로 시작하는 채널 이름을 넣으세요.'}
  if(c.on&&k==='email'){if(!/^[\w.-]+:\d{2,5}$/.test(c.smtp||''))e.smtp='호스트:포트 형식으로 넣으세요.';
    if(c.auth&&!(c.login||'').trim())e.login='SMTP 계정을 넣으세요.';if(c.auth&&!c.pass)e.pass='비밀번호를 넣으세요.';
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.from||''))e.from='보내는 주소를 이메일 형식으로 넣으세요. (SPF · DMARC 때문에 SMTP 계정과 같은 도메인을 권장)';const bad=(c.to||'').split(',').map(s=>s.trim()).filter(Boolean).find(s=>!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));if(bad)e.to=`이메일 형식이 아닙니다: ${bad}`;if(!c.user&&!(c.to||'').trim())e.to='받을 주소를 넣거나 「사용자 계정 이메일로도 보냄」을 켜세요.'}
  if(c.on&&k==='telegram'){if(!/^\d{6,12}:[A-Za-z0-9_-]{30,40}$/.test(c.token||''))e.token='BotFather 가 준 「숫자:영문」 형식의 토큰을 넣으세요.';if(!/^(-?\d{5,16}|@[A-Za-z][A-Za-z0-9_]{4,31})$/.test(c.chat||''))e.chat='숫자 chat ID(그룹은 -100…) 나 @채널이름 을 넣으세요.'}
  if(c.on&&k==='webhook'&&!/^https:\/\/\S+$/.test(c.url||''))e.url='https:// 로 시작하는 주소를 넣으세요.';
  document.querySelectorAll(`[id^="cfe-${k}-"]`).forEach(el=>el.textContent=e[el.id.split('-').pop()]||'');
  return !Object.keys(e).length;
}

export function chSave(k){
  if(!sim.fixture)return chSaveRemote(k);
  if(!chValidate(k))return;
  const was=NT.ch[k].on;NT.ch[k]=JSON.parse(JSON.stringify(CH[k]));saveNt();
  audit('notify-channel',NCH.find(x=>x[0]===k)[1],{cl:'',msg:NT.ch[k].on!==was?(NT.ch[k].on?'켬':'끔'):'설정 저장'});renderAdmin();toast(`${NCH.find(x=>x[0]===k)[1]} 설정을 저장했습니다`);
}

export function chTest(k){
  if(!sim.fixture)return chTestRemote(k);
  if(!chValidate(k))return;const l=NCH.find(x=>x[0]===k)[1];toast(`${l} 로 테스트 알림을 보내는 중…`);
  setTimeout(()=>{
    if(k==='browser'){if(typeof Notification!=='undefined'&&Notification.permission==='granted'){new Notification('k9s web 테스트 알림',{body:'브라우저 알림이 잘 동작합니다.'});toast('브라우저 알림을 띄웠습니다')}else toast('브라우저 권한이 없어 보내지 못했습니다 — 「권한 요청」을 누르세요');return}
    if(k==='slack'||k==='telegram'){NT.ch[k].ok=Date.now();CH[k].ok=NT.ch[k].ok;saveNt()}
    audit('notify-test',l,{cl:''});toast(`${l} 테스트 알림 전송 성공${k==='slack'?' · '+CH.slack.chan:k==='telegram'?' · '+CH.telegram.chat:k==='email'?` · ${CH.email.smtp} ${{starttls:'STARTTLS',ssl:'SSL/TLS',none:'암호화 없음'}[CH.email.sec]}${CH.email.auth?' · '+CH.email.login+' 로그인 성공':''}`:''}`);if(S.view==='admin'&&S.adm.tab==='notify')renderAdmin();
  },900);
}

/** 서버가 돌려준 fields({필드:문구})를 각 입력 아래에 보인다 */
function showFields(k,fields){
  document.querySelectorAll(`[id^="cfe-${k}-"]`).forEach(el=>el.textContent=fields?.[el.id.split('-').pop()]||'');
}

async function chSaveRemote(k){
  const l=NCH.find(x=>x[0]===k)[1],r=await api.notify.channel(k,chBody(k,CH[k]));
  if(r.status!==200){showFields(k,r.json.fields);return toast(r.json.message||`${l} 설정을 저장하지 못했습니다`)}
  const ch=r.json.channel||r.json.channels?.[k];NT.ch[k]=ch;CH[k]=JSON.parse(JSON.stringify(ch));
  renderAdmin();toast(`${l} 설정을 저장했습니다`);
  if(r.json.generatedSecret)webhookSecretModal(r.json.generatedSecret);
}

/** 웹훅 서명 비밀키는 만든 직후 이 창에서만 볼 수 있다 */
function webhookSecretModal(secret){
  modal(`<div class="mdl"><div class="mt"><div class="ic run">${ic('shield')}</div><div><h3>웹훅 서명 비밀키</h3><p>지금 한 번만 보여 드립니다. 받는 쪽 서버에 옮겨 두세요.</p></div></div>
  <div class="mb"><div class="fsec" style="margin-top:0">비밀키</div><div class="m" id="whSecret" style="word-break:break-all;user-select:all">${esc(secret)}</div>
  <div class="fh">X-K9s-Signature: sha256=HMAC(비밀키, "&lt;X-K9s-Timestamp&gt;.&lt;본문&gt;") 로 서명합니다. 이 창을 닫으면 다시 볼 수 없습니다.</div></div>
  <div class="mf"><span class="sp"></span><button class="btn p" data-m="close">확인했습니다</button></div></div>`,{form:1});
}

async function chTestRemote(k){
  const l=NCH.find(x=>x[0]===k)[1];
  if(k==='browser'){
    if(typeof Notification!=='undefined'&&Notification.permission==='granted'){new Notification('k9s web 테스트 알림',{body:'브라우저 알림이 잘 동작합니다.'});toast('브라우저 알림을 띄웠습니다')}else toast('브라우저 권한이 없어 보내지 못했습니다 — 「권한 요청」을 누르세요');
    return;
  }
  toast(`${l} 로 테스트 알림을 보내는 중…`);
  const dirty=JSON.stringify(CH[k])!==JSON.stringify(NT.ch[k]),r=await api.notify.test(k,dirty?chBody(k,CH[k]):{});
  if(r.status!==200){showFields(k,r.json.fields);toast(`${l} 테스트 실패 — ${r.json.message||r.json.error}`)}
  else{showFields(k,null);toast(`${l} 테스트 알림 전송 성공${r.json.detail?' · '+r.json.detail:''}`)}
  if(!dirty&&await loadNotify()&&S.view==='admin'&&S.adm.tab==='notify'){CH[k]=JSON.parse(JSON.stringify(NT.ch[k]));renderAdmin()}
}

/* 공통 정책 */
export function ntPolicy(){
  const p=PD,n=(k,mn,mx)=>`<input class="fi m nin" type="number" data-pp="${k}" min="${mn}" max="${mx}" value="${p[k]}">`;
  const op=(k,b,s)=>`<div class="opt ${p[k]?'on':''}" data-ppt="${k}"><span class="ck">${p[k]?'✓':''}</span><div><b>${b}</b><span>${s}</span></div></div>`;
  const dirty=JSON.stringify(p)!==JSON.stringify(NT.pol);
  return `<div class="acols" style="grid-template-columns:minmax(0,520px) minmax(0,420px)"><div class="acard"><h3>보내는 방식</h3><p>모든 규칙에 함께 적용됩니다.</p>
    <div class="pline">같은 규칙 · 같은 대상은 ${n('grp',0,120)} 분 안에 한 건으로 묶고 횟수만 올립니다.</div>
    <div class="pline">해결되지 않으면 ${n('re',0,1440)} 분마다 다시 알립니다. (0 이면 다시 알리지 않음)</div>
    ${op('resolve','해결되면 「복구됨」 알림','같은 채널로 해결 소식을 보내 스레드를 닫습니다.')}
    <div class="fsec">조용한 시간</div>
    ${op('quiet','조용한 시간 쓰기','이 시간에는 외부 채널로 보내지 않고 앱 알림함에만 쌓습니다.')}
    ${NT.tz?`<div class="fh" id="ntTz">서버 시간대 <b class="m">${esc(NT.tz)}</b> 기준입니다. 조용한 시간과 하루 요약 시각은 브라우저가 아니라 서버 시계를 따릅니다.</div>`:''}
    <div class="pline" style="${p.quiet?'':'opacity:.5'}"><input class="fi m nin" type="time" data-pp="qf" value="${p.qf}" style="width:150px"> 부터 <input class="fi m nin" type="time" data-pp="qt" value="${p.qt}" style="width:150px"> 까지</div>
    ${op('qhigh','높음은 조용한 시간에도 보냄','노드 장애나 운영 파드 장애는 밤에도 알립니다.')}
    <div class="fsec">사용자 설정</div>
    ${op('self','일반 사용자가 낮음 · 보통 알림을 직접 끌 수 있음','높음 알림은 끌 수 없습니다.')}
    <div class="fe" id="ppErr"></div>
    <div class="nca" id="polA">${polBtns(dirty)}</div></div>
  <div class="acard ntl"><h3>지금 설정이면</h3><p>한 장애가 생겼다가 풀리는 동안 무엇이 오는지 보여 줍니다.</p><div id="ntTl">${ntTimeline(p)}</div></div></div>`;
}

export const polBtns=dirty=>`${dirty?'<span class="dirty">저장하지 않은 변경</span>':''}<button class="btn" data-polx="reset" ${dirty?'':'disabled'}>되돌리기</button><button class="btn p" data-polx="save" ${dirty?'':'disabled'}>저장</button>`;

export function ntTimeline(p){
  const tm=m=>{const t=(21*60+m)%1440;return String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0')};
  const inQ=x=>{if(!p.quiet)return false;const [a,b]=[p.qf,p.qt];return a<=b?x>=a&&x<b:x>=a||x<b};
  const g=+p.grp||0,re=+p.re||0;
  return [[tm(0),'파드 agent-runtime 이 CrashLoopBackOff (높음)','바로 보냄'],[`${tm(0)}~${tm(g)}`,'같은 파드가 4번 더 재시작',g?'알림 1건으로 묶음 · 횟수 5':'4건 따로 보냄'],
    ...(re?[[tm(re),'아직 해결 안 됨',inQ(tm(re))&&!p.qhigh?'조용한 시간 — 앱 알림함에만':inQ(tm(re))?'조용한 시간이지만 높음이라 보냄':'다시 알림']]:[]),
    [tm(95),'파드가 정상으로 돌아옴',p.resolve?'「복구됨」 알림':'보내지 않음'],[tm(100),'PVC 용량 91% (보통)',inQ(tm(100))?'조용한 시간 — 앱 알림함에만, 아침에 모아서':'보냄']]
    .map(([t,a,b])=>`<div class="kv"><b>${t}</b><span>${a}<br><span class="chip ${/보내지|알림함에만|따로/.test(b)?'wait':'run'}">${b}</span></span></div>`).join('');
}

export async function polSave(){
  const p=PD,bad=[['grp',0,120],['re',0,1440]].find(([k,a,b])=>!(+p[k]>=a&&+p[k]<=b));
  if(bad){$('#ppErr').textContent=`${bad[0]==='grp'?'묶는 시간':'다시 알림 간격'}은 ${bad[1]}~${bad[2]}분 사이로 넣으세요.`;return}
  if(p.quiet&&(!p.qf||!p.qt||p.qf===p.qt)){$('#ppErr').textContent='조용한 시간의 시작과 끝을 다르게 넣으세요.';return}
  p.grp=+p.grp;p.re=+p.re;
  if(!sim.fixture){
    const r=await api.notify.policy({grp:p.grp,re:p.re,resolve:p.resolve,quiet:p.quiet,qf:p.qf,qt:p.qt,qhigh:p.qhigh,self:p.self});
    if(r.status!==200){$('#ppErr').textContent=r.json.message||'공통 정책을 저장하지 못했습니다.';return}
    NT.pol={...r.json.policy};NT.tz=r.json.timezone;PD={...NT.pol};renderAdmin();toast('공통 정책을 저장했습니다');return;
  }
  NT.pol={...p};saveNt();audit('notify-policy','공통 정책',{cl:'',msg:`묶기 ${p.grp}분 · 다시 알림 ${p.re||'안 함'}${p.re?'분':''} · 조용한 시간 ${p.quiet?p.qf+'–'+p.qt:'끔'}`});
  renderAdmin();toast('공통 정책을 저장했습니다');
}

export async function ntTestAll(){
  if(!sim.fixture){
    const r=await api.notify.testAll();
    if(r.status!==200)return toast(r.json.message||'테스트 알림을 보내지 못했습니다');
    if(NT.ch.browser.on&&typeof Notification!=='undefined'&&Notification.permission==='granted')new Notification('k9s web 테스트 알림',{body:'알림 설정이 잘 동작합니다.'});
    return toast('테스트 알림 — '+testSummary(r.json.results,Object.fromEntries(NCH.map(x=>[x[0],x[1]]))));
  }
  const on=NCH.filter(([k])=>NT.ch[k].on).map(x=>x[1]);
  audit('notify-test','모든 채널',{cl:'',msg:on.join(', ')});
  if(NT.ch.browser.on&&typeof Notification!=='undefined'&&Notification.permission==='granted')new Notification('k9s web 테스트 알림',{body:'알림 설정이 잘 동작합니다.'});
  toast(`테스트 알림을 보냈습니다 — ${on.join(', ')}`);
}

export function notifyClick(t,d){
  if(d.tgchk!==undefined){tgCheck();return true}
  if(emailClick(t,d))return true;
  if(d.nttab){S.nt.tab=d.nttab;CH=null;PD=null;renderAdmin();if(!sim.fixture)loadNotify().then(ok=>{if(ok&&S.view==='admin'&&S.adm.tab==='notify'&&S.nt.tab===d.nttab){CH=null;PD=null;renderAdmin()}});return true}
  if(d.ntcat!==undefined){S.nt.cat=d.ntcat;renderAdmin();return true}
  if(d.ntr&&!sim.fixture){ruleToggleRemote(d.ntr);return true}
  if(d.ntr){const r=NT.rules.find(x=>x.id===d.ntr);r.on=!r.on;saveNt();audit('notify-rule',r.name,{cl:'',msg:r.on?'켬':'끔'});renderAdmin();toast(`「${r.name}」 ${r.on?'켬':'끔'}`);return true}
  if(d.nte){ruleForm(d.nte);return true}
  if(d.nttest!==undefined){ntTestAll();return true}
  if(d.rf){RF[d.rf]=!RF[d.rf];renderRuleForm();return true}
  if(d.rsev){RF.sev=d.rsev;renderRuleForm();return true}
  if(d.rscope){RF.scope=d.rscope==='all'?'all':RF.scope==='all'?[S.cluster]:RF.scope;renderRuleForm();return true}
  if(d.rcl){const s=RF.scope,i=s.indexOf(d.rcl);i>=0?s.splice(i,1):s.push(d.rcl);renderRuleForm();return true}
  if(d.rto){RF.to=d.rto;renderRuleForm();return true}
  if(d.rch){RF.ch[d.rch]=!RF.ch[d.rch];renderRuleForm();return true}
  if(d.rx==='save'){ruleSave();return true}
  if(d.nchon){CH[d.nchon].on=!CH[d.nchon].on;renderAdmin();return true}
  if(d.cft){const [k,f]=d.cft.split('|');CH[k][f]=!CH[k][f];renderAdmin();return true}
  if(d.ncperm!==undefined){Notification.requestPermission().then(()=>renderAdmin());return true}
  if(d.ncx){const [a,k]=d.ncx.split('|');a==='save'?chSave(k):chTest(k);return true}
  if(d.ppt){PD[d.ppt]=!PD[d.ppt];renderAdmin();return true}
  if(d.polx==='save'){polSave();return true}
  if(d.polx==='reset'){PD={...NT.pol};renderAdmin();return true}
  return false;
}

export function notifyInput(e){
  const d=e.target.dataset;
  if(d.rp){RF.p[d.rp]=+e.target.value;$('#rfErr').textContent='';return true}
  if(d.cf){const [k,f]=d.cf.split('|');CH[k][f]=e.target.value;const c=e.target.closest('.nc');
    const dirty=JSON.stringify(CH[k])!==JSON.stringify(NT.ch[k]),sv=c.querySelector(`[data-ncx="save|${k}"]`);sv.disabled=!dirty;
    let m=c.querySelector('.dirty');if(dirty&&!m)c.querySelector('.nca').insertAdjacentHTML('afterbegin','<span class="dirty">저장하지 않은 변경</span>');if(!dirty&&m)m.remove();return true}
  if(d.pp){PD[d.pp]=e.target.value;$('#ppErr').textContent='';$('#ntTl').innerHTML=ntTimeline(PD);$('#polA').innerHTML=polBtns(JSON.stringify(PD)!==JSON.stringify(NT.pol));return true}
  return false;
}
