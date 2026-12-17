// 알림 화면이 서버 응답·요청을 다룰 때 쓰는 DOM 없는 순수 함수 (단위 시험 대상)

/** 서버 알림 항목 → 화면 항목 (id 는 문자열, rd 는 "내가 읽음" boolean → 사용자 id 배열) */
export const normItem=(n,uid)=>({...n,id:String(n.id),rd:n.rd&&uid?[uid]:[]});

/** 목록에 항목을 id 로 갈아 끼우거나 넣고 최신순으로 정렬해 max 건만 남긴다. 반환: {isNew,prevRead} (prevRead: 갈아 끼우기 전에 읽은 상태였나) */
export function mergeItem(list,raw,uid,max){
  const n=normItem(raw,uid),i=list.findIndex(x=>x.id===n.id),prevRead=i>=0?list[i].rd.length>0:false;
  if(i>=0)list[i]=n;else list.push(n);
  list.sort((a,b)=>b.t-a.t);if(list.length>max)list.length=max;
  return {isNew:i<0,prevRead};
}

/** 채널 편집 초안 → PUT 본문 (읽기 전용 상태값 제거. 비밀 필드는 비어 있으면 서버가 기존 값을 유지한다) */
export function chBody(k,c){
  if(k==='browser')return {on:!!c.on,high:c.high!==false};
  const {ok,err,hasSecret,...b}=c;void ok;void err;void hasSecret;
  return b;
}

/** 규칙 편집 초안 → PUT 본문 (클러스터 범위가 없는 분류는 scope 를 보내지 않는다) */
export const ruleBody=(r,scoped)=>({on:r.on,sev:r.sev,to:r.to,p:r.p,ch:{browser:!!r.ch.browser,slack:!!r.ch.slack,telegram:!!r.ch.telegram,email:!!r.ch.email,webhook:!!r.ch.webhook},...(scoped?{scope:r.scope}:{})});

/** POST /api/notify/test 결과 → 토스트 문구 */
export function testSummary(results,labels){
  if(!results.length)return '켜진 외부 채널이 없어 앱 알림함에만 남겼습니다';
  return results.map(r=>`${labels[r.channel]||r.channel} ${r.ok?'성공':'실패'+(r.err?' ('+r.err+')':'')}`).join(' · ');
}

/** 알림함 항목 → shared/email-tpl.js 가 받는 메시지 (cl: 클러스터 {name,env}|null, rule: 규칙|null) */
export const emMsg=(n,cl,rule,origin)=>({
  id:n.id,ruleName:rule?.name,sev:n.sev,state:n.st,cluster:cl?.name||'',clusterEnv:cl?.env||'',ns:n.ns||null,target:n.tgt,
  title:n.title,body:n.body,cnt:n.cnt,firstT:n.f,lastT:n.t,resolvedT:n.rt,
  cond:rule?rule.cond.replace(/\{(\w+)\}/g,(m,k)=>rule.p[k]):'',link:`${origin}/#inbox/${n.id}`,
});
