// 변경 작업(P3)과 포트포워드 명령(P4)은 실제 서버 API 를 부르고(로그·셸은 views 가 /ws 로 직접 연결), 서버에 없는 알림 설정 일부만 "아직 구현되지 않았습니다" 토스트로 응답한다.
// fixture 모드에서는 tests/fixtures/design-data.js 가 디자인의 가상 동작으로 바꿔 끼운다.
import {$,clamp} from '../core/util.js';
import {S,curRow} from '../core/state.js';
import {api} from './api.js';
import {curCl} from '../auth/accounts.js';
import {closeModal,toast} from '../views/modals.js';
import {closeDrawer,openDrawer,renderDrawer,renderTab} from '../views/drawer.js';
import {renderRail} from '../views/render.js';
import {copyText} from '../views/ctxmenu.js';

/** 구현 예정 기능을 눌렀을 때 보여 주는 토스트 */
export const notYet=(what,phase)=>{toast(`${what} 기능은 아직 구현되지 않았습니다 (${phase} 에서 연결)`)};

const none=()=>{};

/* ───── 변경 작업 (실제 서버) — 권한 판정·감사는 서버가 한다. 실패하면 서버 메시지를 토스트로 보여 준다 ───── */
const here=()=>({r:S.dr?.row||curRow(),kind:S.dr?.kind||S.view});
const DENY={'클러스터 읽기 전용':'읽기 전용 클러스터입니다 — 관리자 설정 › 클러스터에서 바꿀 수 있어요','보기 권한만':'이 클러스터에는 보기 권한만 있습니다 — 관리자에게 쓰기 권한을 요청하세요'};
/** 응답이 200 이면 그대로, 아니면 토스트를 띄우고 null */
function ok(x){
  if(x.status===200)return x.json;
  toast(x.status===403&&DENY[x.json?.message]?DENY[x.json.message]:x.json?.message||`요청에 실패했습니다 (${x.json?.error||x.status})`);
  return null;
}

async function doDelete(kind,r){
  const on=n=>$(`[data-opt="${n}"]`)?.classList.contains('on');
  const o={cascade:on('cascade'),force:on('force')};
  closeModal();
  if(!ok(await api.mutate.remove(curCl().id,kind,r.ns,r.name,o)))return;
  toast(kind==='pods'?`pod/${r.name} 삭제 중…`:`${kind}/${r.name} 삭제됨`);
  if(S.dr&&S.dr.row===r)closeDrawer();
}

async function doScale(r){
  const v=clamp(+$('#scv').value||0,0,20);closeModal();if(v===r.rep)return;
  const kind=S.dr?.kind||S.view,old=r.rep;
  if(ok(await api.mutate.post(curCl().id,kind,r.ns,r.name,'scale',{replicas:v})))toast(`${r.name} 레플리카 ${old} → ${v}`);
}

async function restart(){
  const {r,kind}=here();if(!['deploy','sts','ds'].includes(kind)||!r)return;
  if(ok(await api.mutate.post(curCl().id,kind,r.ns,r.name,'restart')))toast(`${kind}/${r.name} 롤링 재시작 시작 (kubectl rollout restart)`);
}

async function trigger(){
  const {r}=here(),j=ok(await api.mutate.post(curCl().id,'cronjobs',r.ns,r.name,'trigger'));
  if(j)toast(`job/${j.job} 생성 (cronjob/${r.name} 수동 실행)`);
}

async function suspend(){
  const {r}=here(),j=ok(await api.mutate.post(curCl().id,'cronjobs',r.ns,r.name,'suspend',{suspend:!r.suspend}));
  if(j)toast(`cronjob/${r.name} ${j.suspend?'중지':'재개'}`);
}

async function cordon(){
  const {r}=here(),j=ok(await api.mutate.cordon(curCl().id,r.name,{unschedulable:!r.unsched}));
  if(j)toast(`node/${r.name} ${j.unschedulable?'cordoned':'uncordoned'}`);
}

/** YAML 편집 적용: 서버가 종류·권한(pods·deploy·cm 밖은 관리자만)·대상 일치를 다시 검사한다. 실패하면 편집 상태를 유지한다 */
async function apply(){
  const d=S.dr,v=d.kind,y=$('#yed')?.value??'';
  const j=ok(await api.mutate.apply(curCl().id,v,d.row.ns,d.row.name,y));
  if(!j)return;
  d.edit=false;d.edYaml=null;d.det=d.det?{...d.det,yaml:j.yaml}:d.det;d.detKey='';
  toast(`${v}/${d.row.name} configured (kubectl apply)`);renderTab();
}

/** Secret 편집용 YAML: 서버가 값을 stringData 로 펼쳐 준다 (decode 권한·감사). 성공하면 true */
async function secretYaml(){
  const d=S.dr,j=ok(await api.mutate.post(curCl().id,'secrets',d.row.ns,d.row.name,'decode'));
  if(!j||S.dr!==d)return false;
  d.edYaml=j.yaml;return true;
}

/** Secret 값 보기/가리기: 보일 때만 서버에서 디코딩해 받고(edit 권한·감사 decode), 다시 가리면 값을 버린다 */
async function decode(){
  const v=S.dr?.kind||S.view;if(v!=='secrets')return;
  if(!S.dr)openDrawer('describe');
  const r=here().r;
  if(S.dr?.decoded){S.dr.decoded=false;S.dr.decVals=null;return renderDrawer()}
  const j=ok(await api.mutate.post(curCl().id,'secrets',r.ns,r.name,'decode'));
  if(!j)return;
  if(!S.dr||S.dr.row!==r)return;
  S.dr.decVals=j.data;S.dr.decoded=true;S.dr.tab='describe';renderDrawer();
}
/* ───── 포트포워드 (U1): 서버는 터널 없이 권한·감사만 처리하고 명령을 돌려준다. 모달을 열 때와 복사할 때 부른다 ───── */
const PFK=kind=>kind==='pods'?'pods':'svc';
async function pfOpen(kind,r){
  const j=ok(await api.pfCommand(curCl().id,{kind:PFK(kind),ns:r.ns,name:r.name,local:+$('#pfl')?.value,remote:+$('#pfr')?.value,copied:false}));
  if(!j)closeModal();
}
async function doPf(kind,r){
  const local=+$('#pfl').value,remote=+$('#pfr').value;
  const j=ok(await api.pfCommand(curCl().id,{kind:PFK(kind),ns:r.ns,name:r.name,local,remote,copied:true}));
  closeModal();if(!j)return;
  const target=(kind==='pods'?'pod/':'svc/')+r.name;
  S.pfw.push({target,local,remote,cmd:j.cmd,kind:PFK(kind),ns:r.ns,name:r.name});renderRail();
  copyText(j.cmd,'포트포워드 명령을 복사했습니다 — 터미널에서 실행하세요');
}
/** 레일에 남은 명령을 다시 복사한다 (감사 copied=true) */
async function copyPf(i){
  const f=S.pfw[i];if(!f)return;
  const j=ok(await api.pfCommand(curCl().id,{kind:f.kind,ns:f.ns,name:f.name,local:f.local,remote:f.remote,copied:true}));
  if(j)copyText(j.cmd,'포트포워드 명령을 복사했습니다 — 터미널에서 실행하세요');
}

export const sim={
  fixture:false,
  demoAccounts:null,
  hx:n=>'0'.repeat(n),
  /* 변경 작업 (P3) */
  doDelete,doScale,restart,trigger,suspend,cordon,apply,decode,secretYaml,
  /* 포트포워드 명령 (P4). 로그·셸은 fixture 에서만 sim 이 채운다 */
  doPf,pfOpen,copyPf,
  logsFor:()=>[],prevLogs:()=>[],logLine:()=>null,shExec:()=>{},
  /* fixture 의 2초 가짜 갱신과 "처음 상태로 되돌리기" */
  tick:none,resetData:none,resetNote:'',
};
