// 서버 REST 호출. 같은 출처 쿠키 세션을 쓰고 변경 요청에는 X-K9s-Req 헤더를 붙인다. fixture 모드에서는 같은 모양의 가짜 응답을 돌려준다.
let fixture=null;
export const setFixtureBackend=b=>{fixture=b};
export const isFixture=()=>fixture!==null;

const hooks={expired:()=>{},mustChange:()=>{}};
/** 세션 만료(401)·임시 비밀번호(409 must_change_password) 응답을 받았을 때 부를 함수를 등록한다 */
export const onApiEvents=h=>Object.assign(hooks,h);

const QUIET=new Set(['/api/auth/login','/api/me']);

/** @returns {Promise<{status:number,json:any}>} 네트워크 오류는 status 0 */
export async function request(method,path,body){
  if(fixture)return fixture.request(method,path,body);
  const headers={accept:'application/json'};
  if(method!=='GET'){headers['x-k9s-req']='1';headers['content-type']='application/json'}
  let r;
  try{r=await fetch(path,{method,headers,credentials:'same-origin',body:body===undefined?undefined:JSON.stringify(body)})}
  catch{return {status:0,json:{error:'network',message:'서버에 연결할 수 없습니다.'}}}
  const t=await r.text();let json={};
  try{json=t?JSON.parse(t):{}}catch{json={error:'bad_response'}}
  if(r.status===401&&!QUIET.has(path))hooks.expired();
  if(r.status===409&&json.error==='must_change_password')hooks.mustChange();
  return {status:r.status,json};
}

const e=encodeURIComponent;
export const api={
  me:()=>request('GET','/api/me'),
  login:(id,pw,keep)=>request('POST','/api/auth/login',{id,pw,keep}),
  logout:()=>request('POST','/api/auth/logout',{}),
  changePassword:(cur,next)=>request('POST','/api/me/password',{cur,next}),
  users:{
    list:()=>request('GET','/api/users'),
    create:b=>request('POST','/api/users',b),
    patch:(id,b)=>request('PATCH','/api/users/'+e(id),b),
    reset:(id,b)=>request('POST',`/api/users/${e(id)}/reset`,b??{}),
    remove:id=>request('DELETE','/api/users/'+e(id)),
    grant:(id,cid,level)=>request('PUT',`/api/users/${e(id)}/grants/${e(cid)}`,{level}),
  },
  clusters:{
    list:()=>request('GET','/api/clusters'),
    contexts:kubeconfig=>request('POST','/api/kubeconfig/contexts',{kubeconfig}),
    test:b=>request('POST','/api/clusters/test',b),
    create:b=>request('POST','/api/clusters',b),
    patch:(cid,b)=>request('PATCH','/api/clusters/'+e(cid),b),
    remove:(cid,confirm)=>request('DELETE','/api/clusters/'+e(cid),{confirm}),
    recheck:cid=>request('POST',`/api/clusters/${e(cid)}/test`,{}),
    switch:cid=>request('POST',`/api/clusters/${e(cid)}/switch`,{}),
  },
  notify:{
    get:()=>request('GET','/api/notify'),
    rule:(id,b)=>request('PUT','/api/notify/rules/'+e(id),b),
    policy:b=>request('PUT','/api/notify/policy',b),
    channel:(t,b)=>request('PUT','/api/notify/channels/'+e(t),b),
    test:(t,b)=>request('POST',`/api/notify/channels/${e(t)}/test`,b??{}),
    testAll:()=>request('POST','/api/notify/test',{}),
    getMe:token=>request('POST','/api/notify/channels/telegram/getme',{token}),
  },
  inbox:{
    list:()=>request('GET','/api/inbox'),
    read:id=>request('POST',`/api/inbox/${e(id)}/read`,{}),
    unread:id=>request('POST',`/api/inbox/${e(id)}/unread`,{}),
    readAll:()=>request('POST','/api/inbox/read-all',{}),
    resolve:id=>request('POST',`/api/inbox/${e(id)}/resolve`,{}),
  },
  myNotify:()=>request('GET','/api/me/notify'),
  mute:(rule,on)=>request('PUT','/api/me/mute',{rule,on}),
  resource:(cid,kind,ns,name)=>request('GET',`/api/c/${e(cid)}/r/${e(kind)}/${e(ns||'-')}/${e(name)}`),
  /** 변경 작업 (서버가 권한 판정·감사까지 한다) */
  mutate:{
    remove:(cid,kind,ns,name,b)=>request('DELETE',`/api/c/${e(cid)}/r/${e(kind)}/${e(ns||'-')}/${e(name)}`,b),
    post:(cid,kind,ns,name,sub,b)=>request('POST',`/api/c/${e(cid)}/r/${e(kind)}/${e(ns||'-')}/${e(name)}/${sub}`,b??{}),
    apply:(cid,kind,ns,name,yaml)=>request('PUT',`/api/c/${e(cid)}/r/${e(kind)}/${e(ns||'-')}/${e(name)}/yaml`,{yaml}),
    cordon:(cid,name,b)=>request('POST',`/api/c/${e(cid)}/r/nodes/${e(name)}/cordon`,b??{}),
  },
  /** 감사 조회 (관리자) */
  audit:{
    list:qs=>request('GET','/api/audit?'+qs),
    one:id=>request('GET','/api/audit/'+e(id)),
    csvUrl:qs=>'/api/audit.csv?'+qs,
  },
  /** 포트포워드: 서버는 터널을 열지 않고 권한·감사만 처리해 kubectl 명령을 돌려준다 */
  pfCommand:(cid,b)=>request('POST',`/api/c/${e(cid)}/pf-command`,b),
  xray:(cid,root)=>request('GET',`/api/c/${e(cid)}/xray?root=${e(root)}`),
  pulses:(cid,ns)=>request('GET',`/api/c/${e(cid)}/pulses?ns=${e(ns||'all')}`),
};
