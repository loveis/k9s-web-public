// 상세 패널(describe·events)과 YAML 보기
import {$,ageS,esc,ic,nowM} from '../core/util.js';
import {EVENTS,NODES} from '../data/store.js';
import {sim} from '../data/sim.js';
import {age,fmtCpu,fmtMem,nodeUse,podOk,podReady,podSt,stChip,wPods,wReady} from '../core/calc.js';
import {GR,RES} from './res.js';
import {S,curRow,sing} from '../core/state.js';
import {renderKeys} from './render.js';
import {closeLogs,renderLogs,stopLogs} from './logs.js';
import {closeShell,renderShell} from './shell.js';
import {jumpTo} from '../core/nav.js';
import {api} from '../data/api.js';
import {curCl,yamlEditable} from '../auth/accounts.js';
/* ───────── 상세 패널 ───────── */
export function tabsFor(kind){return kind==='pods'?['describe','yaml','logs','shell','events']:kind==='jobs'?['describe','yaml','logs','events']:kind==='events'?['describe']:['describe','yaml','events']}

export function openDrawer(tab){
  const r=curRow();if(!r)return;
  if(S.view==='events'){const e=r;return jumpTo(e.kind==='Pod'?'pods':e.kind==='Job'?'jobs':e.kind==='Node'?'nodes':e.kind==='CronJob'?'cronjobs':e.kind==='Deployment'?'deploy':'ing',e.name,'describe')}
  openDrawerFor(S.view,r,tab);
}

export function openDrawerFor(kind,row,tab,ctn=0){
  const tabs=tabsFor(kind);
  S.dr={kind,row,tab:tabs.includes(tab)?tab:'describe',follow:true,ts:true,wrap:false,lf:'',ctn,edit:false,prev:false};
  layout();renderDrawer();
}

export function closeDrawer(){S.dr=null;stopLogs();closeLogs();closeShell();layout();renderKeys()}

export function layout(){$('#body').classList.toggle('dr',!!S.dr)}

export function objEvents(kind,r){const K={pods:'Pod',jobs:'Job',nodes:'Node',deploy:'Deployment',cronjobs:'CronJob',ing:'Ingress'}[kind];return EVENTS.filter(e=>e.kind===K&&e.name===r.name).sort((a,b)=>b.last-a.last)}

export function renderDrawer(){
  const d=S.dr;if(!d)return;
  ensureDetail(d);
  const R=RES[d.kind],r=d.row,tabs=tabsFor(d.kind),evs=objEvents(d.kind,r),nw=evs.filter(e=>e.type==='Warning').length;
  const st=d.kind==='pods'?stChip(r.status,podSt(r)):'';
  const A={pods:[['l','logs','Logs','term'],['s','shell','Shell','term'],['F','pf','포트포워드','plug'],['^d','delete','삭제','trash']],
    deploy:[['s','scale','스케일','scale'],['r','restart','재시작','refresh'],['enter','pods','파드 보기','cube'],['^d','delete','삭제','trash']],
    sts:[['s','scale','스케일','scale'],['r','restart','재시작','refresh'],['enter','pods','파드 보기','cube']],
    svc:[['F','pf','포트포워드','plug']],cronjobs:[['t','trigger','지금 실행','play']],nodes:[['c','cordon',r.unsched?'Uncordon':'Cordon','server'],['enter','pods','파드 보기','cube']]}[d.kind]||[];
  $('#drawer').innerHTML=`<div class="dh">
    <div class="t"><div class="ic ${GR[R.g][1]}">${ic(R.ic)}</div><div style="min-width:0"><b>${esc(r.name)}</b>
      <small><span class="chip">${sing(R.t)}</span>${r.ns&&!R.nons?`<span class="chip mo">${esc(r.ns)}</span>`:''}${st}${d.kind==='pods'?`<span class="m">${esc(r.node)}</span>`:''}</small></div>
      <button class="x" data-ctxdr title="더보기 (m)">${ic('more')}</button><button class="x" data-act="close" title="닫기 (Esc)" style="margin-left:0">${ic('x')}</button></div>
    ${A.length?`<div class="acts">${A.map(([k,a,l,i])=>`<button class="btn s ${a==='delete'?'':''}" data-act="${a}">${ic(i,'s')}${l}<kbd>${k==='^d'?'^D':k==='F'?'⇧F':k==='enter'?'↵':k}</kbd></button>`).join('')}</div>`:''}
    <div class="dtabs">${tabs.map(t=>`<div class="${d.tab===t?'on':''}" data-tab="${t}">${{describe:'Describe',yaml:'YAML',logs:'Logs',shell:'Shell',events:'Events'}[t]}${t==='events'&&nw?`<em>${nw}</em>`:''}${{describe:'<kbd>d</kbd>',yaml:'<kbd>y</kbd>',logs:'<kbd>l</kbd>',shell:'<kbd>s</kbd>'}[t]||''}</div>`).join('')}</div>
  </div><div class="dbody ${['logs','shell'].includes(d.tab)?'dark':''}" id="dbody"></div>`;
  renderTab();renderKeys();
}

export function renderTab(){
  const d=S.dr,b=$('#dbody');stopLogs();if(d.tab!=='logs')closeLogs();if(d.tab!=='shell')closeShell();
  if(d.tab==='describe')b.innerHTML=describe(d.kind,d.row)+descText(d);
  else if(d.tab==='yaml')b.innerHTML=d.edit?`<div class="edbar"><span class="chip run">편집 중</span><span>${d.kind==='secrets'?'값이 평문(stringData)으로 보입니다. 저장하면 클러스터에 바로 적용됩니다.':'저장하면 클러스터에 바로 적용됩니다.'}</span><div class="sp"></div><button class="btn s" data-act="cancelEdit">취소</button><button class="btn s p" data-act="apply">적용 <kbd style="background:#243145;color:#fff;border-color:#475467">Ctrl+S</kbd></button></div><textarea class="yed" id="yed" spellcheck="false">${esc(d.kind==='secrets'&&d.edYaml?d.edYaml:yamlOf(d))}</textarea>`
    :`<div class="edbar"><span>${d.kind==='secrets'?'data 값은 가려서 보여줍니다. <kbd>x</kbd> 로 디코딩해서 봅니다.':'managedFields 는 숨겼습니다.'}</span><div class="sp"></div><button class="btn s" data-act="copy">복사</button>${yamlEditable(d.kind)?`<button class="btn s" data-act="edit">${ic('edit','s')}편집 <kbd>e</kbd></button>`:''}</div><pre class="yaml">${hlYaml(yamlOf(d))}</pre>`;
  else if(d.tab==='events'){const evs=evsOf(d);b.innerHTML=evs.length?`<div class="dcard"><table class="tb2"><tr><th>TYPE</th><th>REASON</th><th>AGE</th><th>MESSAGE</th></tr>${evs.map(e=>`<tr><td>${stChip(e.type,e.type==='Warning'?'warn':'wait')}</td><td><b>${esc(e.reason)}</b><br><span class="chip mo">×${e.count}</span></td><td class="m">${ageS(nowM()-e.last)}</td><td class="evm">${esc(e.msg)}</td></tr>`).join('')}</table></div>`:'<div class="none"><b>이벤트 없음</b>최근 1시간 동안 이 리소스에 기록된 이벤트가 없습니다.</div>'}
  else if(d.tab==='logs')renderLogs();
  else if(d.tab==='shell')renderShell();
}

/* ───────── 실제 서버: 상세(GET detail) — YAML 은 서버가 이미 가려서(managedFields·Secret 값 제거) 준다 ───────── */
export function ensureDetail(d,force=false){
  if(sim.fixture)return;
  const r=d.row,key=`${d.kind}|${r.ns||''}|${r.name}`;
  if(d.detKey===key&&!force)return;
  d.detKey=key;d.det=null;d.detErr='';
  api.resource(curCl().id,d.kind,r.ns,r.name).then(x=>{
    if(S.dr!==d||d.detKey!==key)return;
    if(x.status===200)d.det=x.json;else d.detErr=x.json?.message||'상세를 불러오지 못했습니다 ('+(x.json?.error||x.status)+')';
    if(['describe','yaml','events'].includes(d.tab)&&!d.edit)renderTab();
  });
}

/** YAML 탭 본문: 실제 서버는 상세 응답의 yaml, fixture 는 디자인의 매니페스트 생성기 */
export const yamlOf=d=>sim.fixture?toYaml(manifest(d.kind,d.row)):d.det?d.det.yaml:(d.detErr||'불러오는 중…');

/** Events 탭 본문: 실제 서버는 상세 응답의 이벤트(이 객체 것만), fixture 는 디자인 이벤트 */
export function evsOf(d){
  if(sim.fixture||!d.det)return sim.fixture?objEvents(d.kind,d.row):[];
  return d.det.events.map(e=>({type:e.type,reason:e.reason,count:e.count,msg:e.message,last:nowM()-(Date.now()-(e.last||Date.now()))/60000}));
}

/** Describe 탭 아래에 붙이는 서버 describe 원문 (Secret 은 키 이름·바이트 수만) */
export const descText=d=>sim.fixture||!d.det||!d.det.describe?'':`<div class="dcard"><h4>Describe</h4><pre class="m" style="white-space:pre-wrap;margin:0;font-size:12px">${esc(d.det.describe)}</pre></div>`;

export const kv=(k,v)=>`<div class="kv"><b>${k}</b><span>${v}</span></div>`;

export function labels(r){const app=r.w?.name||r.name;return {'app.kubernetes.io/name':app,'app.kubernetes.io/part-of':r.ns?.startsWith('acme')?'acme':app,...(r.w?.kind==='deploy'?{'pod-template-hash':r.w.hash}:{})}}

export const lbHtml=o=>Object.entries(o).map(([k,v])=>`<span class="chip mo">${esc(k)}=${esc(v)}</span>`).join('');

export function describe(kind,r){
  const evs=objEvents(kind,r);
  const evCard=evs.length?`<div class="dcard"><h4>Events ${stChip(evs.length,'wait')}</h4><table class="tb2"><tr><th>TYPE</th><th>REASON</th><th>AGE</th><th>MESSAGE</th></tr>${evs.slice(0,6).map(e=>`<tr><td>${stChip(e.type,e.type==='Warning'?'warn':'wait')}</td><td>${esc(e.reason)}</td><td class="m">${ageS(nowM()-e.last)}</td><td class="evm">${esc(e.msg)}</td></tr>`).join('')}</table></div>`:'';
  if(kind==='pods'){
    const [rd,tt]=podReady(r),own=r.w.kind==='deploy'?`ReplicaSet/${r.w.name}-${r.w.hash}`:r.w.kind==='sts'?`StatefulSet/${r.w.name}`:r.w.kind==='ds'?`DaemonSet/${r.w.name}`:`Job/${r.w.name}`;
    const cond=[['PodScheduled',r.status!=='Pending'],['Initialized',r.status!=='Pending'],['ContainersReady',rd===tt],['Ready',rd===tt]];
    const hint={CrashLoopBackOff:['컨테이너가 시작 직후 계속 종료됩니다.','이전 컨테이너 로그(<kbd>l</kbd> → 「이전 컨테이너」)에서 마지막 오류를 확인하세요.'],
      ImagePullBackOff:['이미지를 받지 못했습니다.','이미지 이름·태그와 imagePullSecrets(regcred)를 확인하세요.'],
      Pending:['파드를 올릴 노드가 없습니다.','요청한 CPU 6 cores 를 받을 수 있는 노드가 없습니다. requests 를 줄이거나 노드를 늘리세요.'],
      Error:['잡 컨테이너가 오류로 끝났습니다.','로그에서 종료 원인을 확인하세요.']}[r.status];
    return `${hint?`<div class="dcard alert"><h4>${ic('bell','s')}${hint[0]}</h4><div>${hint[1]}</div></div>`:''}
    <div class="dcard"><h4>기본 정보</h4>${kv('Name',`<span class="m">${esc(r.name)}</span>`)}${kv('Namespace',esc(r.ns))}${kv('Node',`<span class="m">${esc(r.node)}${r.node!=='<none>'?' / '+esc(NODES.find(n=>n.name===r.node)?.ip):''}</span>`)}
      ${kv('Start Time',r.status==='Pending'?'<span class="t">-</span>':age(r)+' 전')}${kv('Status',stChip(r.status,podSt(r)))}${kv('IP',`<span class="m">${esc(r.ip)}</span>`)}
      ${kv('Controlled By',`<span class="m">${esc(own)}</span>`)}${kv('QoS Class',r.w.cr?'Burstable':'BestEffort')}${kv('Labels',lbHtml(labels(r)))}</div>
    <div class="dcard"><h4>Containers ${stChip(rd+'/'+tt+' ready',rd===tt?'ok':'bad')}</h4>${r.ctn.map((c,i)=>{const bad=i===0&&!['Running','Completed'].includes(r.status);
      return `<div class="ctn"><div class="h"><span class="dot ${bad?'bad':podSt(r)==='ok'||i>0&&r.status==='CrashLoopBackOff'?'ok':'wait'}"></span><b>${esc(c.name)}</b>${i===0?stChip(bad?'Waiting: '+r.status:r.status==='Completed'?'Terminated: Completed':'Running',bad?'bad':'ok'):stChip('Running','ok')}</div>
      ${kv('Image',`<span class="m">${esc(c.image)}</span>`)}${kv('Ports',c.ports?.map(p=>`<span class="chip mo">${esc(p)}/TCP</span>`).join('')||'<span class="t">없음</span>')}
      ${i===0?kv('Restart Count',`<b>${r.restarts}</b>`)+(r.lastTerm?kv('Last State',`${stChip('Terminated: '+r.lastTerm.reason,'bad')}<span class="m">exit ${r.lastTerm.code} · ${ageS(r.lastTerm.at)} 전</span>`):'')+kv('Requests',r.w.cr?`<span class="m">cpu ${r.w.cr}m · memory ${r.w.mr}Mi</span>`:'<span class="t">없음</span>')+kv('Limits',r.w.mr?`<span class="m">memory ${r.w.mr*2}Mi</span>`:'<span class="t">없음</span>'):''}</div>`}).join('')}</div>
    <div class="dcard"><h4>Conditions</h4><table class="tb2"><tr><th>TYPE</th><th>STATUS</th></tr>${cond.map(([t,v])=>`<tr><td>${t}</td><td>${stChip(v?'True':'False',v?'ok':'bad')}</td></tr>`).join('')}</table></div>
    <div class="dcard"><h4>Volumes</h4>${kv('kube-api-access',`<span class="m">Projected (token · ca.crt · namespace)</span>`)}${r.w.kind==='sts'?kv('data',`<span class="m">PVC data-${esc(r.name)}</span>`):''}</div>${evCard}`;
  }
  if(['deploy','sts','ds'].includes(kind)){const k=wReady(r);
    return `<div class="dcard"><h4>기본 정보</h4>${kv('Name',`<span class="m">${esc(r.name)}</span>`)}${kv('Namespace',esc(r.ns))}${kv('Created',age(r)+' 전')}${kv('Labels',lbHtml({'app.kubernetes.io/name':r.name}))}
      ${kv('Selector',`<span class="chip mo">app.kubernetes.io/name=${esc(r.name)}</span>`)}${kv('Replicas',`${r.rep} desired · ${r.rep} updated · ${wPods(r).length} total · ${stChip(k+' available',k===r.rep?'ok':'bad')}`)}
      ${kind==='deploy'?kv('Strategy','RollingUpdate (25% max unavailable, 25% max surge)')+kv('Revision',r.gen):''}</div>
      <div class="dcard"><h4>Pod Template</h4>${kv('Image',`<span class="m">${esc(r.image)}</span>`)}${kv('Ports',r.ports.map(p=>`<span class="chip mo">${esc(p)}/TCP</span>`).join('')||'-')}${kv('Requests',r.cr?`<span class="m">cpu ${r.cr}m · memory ${r.mr}Mi</span>`:'-')}</div>
      <div class="dcard"><h4>Pods ${stChip(wPods(r).length,'wait')}</h4>${wPods(r).map(p=>`<div class="prow" data-pod="${esc(p.name)}"><span class="dot ${podSt(p)}"></span><div><b>${esc(p.name)}</b><small>${esc(p.node)} · ${age(p)}</small></div>${stChip(p.status,podSt(p))}</div>`).join('')}</div>${evCard}`;
  }
  if(kind==='nodes'){const u=nodeUse(r);
    return `<div class="dcard"><h4>기본 정보</h4>${kv('Name',`<span class="m">${esc(r.name)}</span>`)}${kv('Roles',esc(r.roles))}${kv('Internal IP',`<span class="m">${esc(r.ip)}</span>`)}${kv('Zone',esc(r.zone))}${kv('OS Image','Ubuntu 22.04.4 LTS')}${kv('Kernel','5.15.0-117-generic')}${kv('Runtime','containerd://1.7.19')}${kv('Kubelet','v1.30.4')}
      ${kv('Taints',r.roles==='control-plane'?'<span class="chip mo">node-role.kubernetes.io/control-plane:NoSchedule</span>':r.unsched?'<span class="chip mo">node.kubernetes.io/unschedulable:NoSchedule</span>':'<span class="t">없음</span>')}</div>
      <div class="dcard"><h4>Allocated resources</h4>${kv('CPU',`<span class="m">요청 ${fmtCpu(u.rcpu)} (${Math.round(u.rcpu/r.cpuCap*100)}%) · 사용 ${fmtCpu(u.cpu)} / ${r.cpuCap/1000} cores</span>`)}${kv('Memory',`<span class="m">요청 ${fmtMem(u.rmem)} (${Math.round(u.rmem/r.memCap*100)}%) · 사용 ${fmtMem(u.mem)} / ${r.memCap/1024}Gi</span>`)}${kv('Pods',`${u.pods} / 110`)}</div>
      <div class="dcard"><h4>Conditions</h4><table class="tb2"><tr><th>TYPE</th><th>STATUS</th><th>REASON</th></tr>${[['MemoryPressure','False','KubeletHasSufficientMemory'],['DiskPressure','False','KubeletHasNoDiskPressure'],['PIDPressure','False','KubeletHasSufficientPID'],['Ready','True','KubeletReady']].map(([a,b,c])=>`<tr><td>${a}</td><td>${stChip(b,a==='Ready'?'ok':'wait')}</td><td class="m t">${c}</td></tr>`).join('')}</table></div>${evCard}`;
  }
  if(kind==='secrets')return `<div class="dcard"><h4>기본 정보</h4>${kv('Name',`<span class="m">${esc(r.name)}</span>`)}${kv('Namespace',esc(r.ns))}${kv('Type',`<span class="m">${esc(r.type)}</span>`)}</div>
    <div class="dcard"><h4>Data ${stChip(r.data+' keys','wait')}</h4>${secretKeys(r).map(k=>kv(`<span class="m">${esc(k)}</span>`,`<span class="m t">${S.dr?.decoded?esc(secretVal(k)):'•••••••• '+(r.keys?.find(x=>x.name===k)?.len??8+k.length*3)+' bytes'}</span>`)).join('')}
    <div style="margin-top:8px"><button class="btn s" data-act="decode">${S.dr?.decoded?'다시 가리기':'값 디코딩해서 보기'} <kbd>x</kbd></button></div></div>`;
  if(kind==='events')return `<div class="dcard"><h4>이벤트</h4>${kv('Type',stChip(r.type,r.type==='Warning'?'warn':'wait'))}${kv('Reason',esc(r.reason))}${kv('Object',`<span class="m">${esc(r.kind)}/${esc(r.name)}</span>`)}${kv('Count',esc(r.count))}${kv('Message',esc(r.msg))}</div>`;
  // 그 외 리소스: 공통 표
  const cols=RES[kind].cols.filter(c=>c.h!=='NAME');
  return `<div class="dcard"><h4>기본 정보</h4>${kv('Name',`<span class="m">${esc(r.name)}</span>`)}${cols.map(c=>kv(c.h,c.html?c.v(r):esc(c.v(r)))).join('')}</div>${kind==='svc'&&r.w?`<div class="dcard"><h4>Endpoints</h4>${wPods(r.w).filter(podOk).map(p=>`<span class="chip mo" style="margin:2px">${esc(p.ip)}:${esc(r.w.ports[0])}</span>`).join('')||'<span class="t">준비된 엔드포인트 없음</span>'}</div>`:''}${kind==='cm'?`<div class="dcard"><h4>Data</h4>${cmData(r).map(([k,v])=>kv(`<span class="m">${esc(k)}</span>`,`<span class="m">${esc(v)}</span>`)).join('')}</div>`:''}${evCard}`;
}

export const secretKeys=r=>r.keys?r.keys.map(k=>k.name):r.type.includes('tls')?['tls.crt','tls.key']:r.type.includes('docker')?['.dockerconfigjson']:r.name.includes('credentials')?['username','password','database']:r.type.includes('bootstrap')?['token-id','token-secret','usage-bootstrap-authentication','usage-bootstrap-signing','auth-extra-groups','expiration']:['username','password','api-key'].slice(0,r.data);

export const secretVal=k=>S.dr?.decVals?(S.dr.decVals[k]?S.dr.decVals[k].binary?'(binary) '+S.dr.decVals[k].value:S.dr.decVals[k].value:''):({username:'acme_admin',password:'s3cr3t-•예시값',database:'acme','api-key':'sk-demo-1234abcd','tls.crt':'-----BEGIN CERTIFICATE----- …','tls.key':'-----BEGIN PRIVATE KEY----- …','.dockerconfigjson':'{"auths":{"harbor.acme.local":{…}}}'}[k]||'example-'+k);

export const cmData=r=>r.name==='kube-root-ca.crt'?[['ca.crt','-----BEGIN CERTIFICATE----- …']]:Array.from({length:Math.min(r.data,6)},(_,i)=>[['LOG_LEVEL','HTTP_PORT','UPSTREAM_URL','TIMEOUT_MS','OPENSEARCH_URL','DB_HOST'][i],['info','8080','http://agent-runtime:9000','30000','http://opensearch:9200','postgres.acme-prod.svc'][i]]);


/* ───────── YAML ───────── */
export function manifest(kind,r){
  const meta={name:r.name,...(RES[kind].nons?{}:{namespace:r.ns}),labels:labels(r),uid:r._uid||'7f3c'+sim.hx(4)+'-'+sim.hx(4)+'-'+sim.hx(4)+'-'+sim.hx(12)};
  if(kind==='pods')return {apiVersion:'v1',kind:'Pod',metadata:meta,spec:{nodeName:r.node,containers:r.ctn.map(c=>({name:c.name,image:c.image,ports:(c.ports||[]).map(p=>({containerPort:p,protocol:'TCP'})),
    resources:r.w.cr?{requests:{cpu:r.w.cr+'m',memory:r.w.mr+'Mi'},limits:{memory:r.w.mr*2+'Mi'}}:{}})),restartPolicy:r.w.kind==='job'?'Never':'Always',serviceAccountName:'default'},
    status:{phase:['Running','CrashLoopBackOff'].includes(r.status)?'Running':r.status==='Completed'?'Succeeded':r.status==='Error'?'Failed':'Pending',podIP:r.ip,qosClass:r.w.cr?'Burstable':'BestEffort'}};
  if(['deploy','sts','ds'].includes(kind))return {apiVersion:'apps/v1',kind:{deploy:'Deployment',sts:'StatefulSet',ds:'DaemonSet'}[kind],metadata:{...meta,labels:{'app.kubernetes.io/name':r.name}},
    spec:{...(kind!=='ds'?{replicas:r.rep}:{}),selector:{matchLabels:{'app.kubernetes.io/name':r.name}},template:{metadata:{labels:{'app.kubernetes.io/name':r.name}},spec:{containers:[{name:r.name,image:r.image,ports:r.ports.map(p=>({containerPort:p}))}]}}},
    status:{replicas:wPods(r).length,readyReplicas:wReady(r),observedGeneration:r.gen}};
  if(kind==='secrets')return {apiVersion:'v1',kind:'Secret',metadata:meta,type:r.type,data:Object.fromEntries(secretKeys(r).map(k=>[k,'<hidden>']))};
  if(kind==='cm')return {apiVersion:'v1',kind:'ConfigMap',metadata:meta,data:Object.fromEntries(cmData(r))};
  if(kind==='svc')return {apiVersion:'v1',kind:'Service',metadata:meta,spec:{type:r.type,clusterIP:r.cip,ports:r.ports.split(',').map(p=>({port:+p.split(/[:/]/)[0],protocol:'TCP'})),selector:{'app.kubernetes.io/name':r.w?.name||r.name}}};
  if(kind==='nodes')return {apiVersion:'v1',kind:'Node',metadata:{name:r.name,labels:{'kubernetes.io/hostname':r.name,'topology.kubernetes.io/zone':r.zone,...(r.roles==='control-plane'?{'node-role.kubernetes.io/control-plane':''}:{})}},spec:{unschedulable:r.unsched},status:{capacity:{cpu:String(r.cpuCap/1000),memory:r.memCap*1024+'Ki',pods:'110'},nodeInfo:{kubeletVersion:'v1.30.4',containerRuntimeVersion:'containerd://1.7.19'}}};
  if(kind==='cronjobs')return {apiVersion:'batch/v1',kind:'CronJob',metadata:meta,spec:{schedule:r.sched,suspend:r.suspend,concurrencyPolicy:'Forbid',jobTemplate:{spec:{backoffLimit:2,template:{spec:{containers:[{name:r.name,image:r.image}],restartPolicy:'Never'}}}}}};
  if(kind==='jobs')return {apiVersion:'batch/v1',kind:'Job',metadata:meta,spec:{backoffLimit:2,template:{spec:{containers:[{name:r.cron?.name||r.name,image:r.image}],restartPolicy:'Never'}}},status:{succeeded:r.status==='Complete'?1:0,failed:r.status==='Failed'?3:0}};
  if(kind==='pvc')return {apiVersion:'v1',kind:'PersistentVolumeClaim',metadata:meta,spec:{accessModes:[{RWO:'ReadWriteOnce',RWX:'ReadWriteMany'}[r.acc]],storageClassName:r.sc,resources:{requests:{storage:r.cap}},volumeName:r.vol},status:{phase:r.st}};
  if(kind==='ing')return {apiVersion:'networking.k8s.io/v1',kind:'Ingress',metadata:meta,spec:{ingressClassName:r.cls,...(r.tls?{tls:[{hosts:[r.hosts],secretName:'acme-tls'}]}:{}),rules:[{host:r.hosts,http:{paths:[{path:'/',pathType:'Prefix',backend:{service:{name:r.name,port:{number:80}}}}]}}]}};
  if(kind==='ns')return {apiVersion:'v1',kind:'Namespace',metadata:{name:r.name,labels:{'kubernetes.io/metadata.name':r.name}},status:{phase:'Active'}};
  return {metadata:meta};
}

export function toYaml(o,ind=0){
  const p='  '.repeat(ind),f=v=>typeof v==='string'?(v===''||/[:#{}\[\],&*?|<>=!%@`'"]|^\s|\s$|^\d/.test(v)?JSON.stringify(v):v):String(v);
  if(Array.isArray(o))return o.map(v=>v&&typeof v==='object'?p+'- '+toYaml(v,ind+1).trimStart():p+'- '+f(v)).join('\n');
  return Object.entries(o).map(([k,v])=>v&&typeof v==='object'?(Object.keys(v).length?`${p}${k}:\n${toYaml(v,ind+1)}`:`${p}${k}: ${Array.isArray(v)?'[]':'{}'}`):`${p}${k}: ${f(v)}`).join('\n');
}

export const hlYaml=y=>esc(y).split('\n').map(l=>l.replace(/^(\s*(?:- )?)([^\s:][^:]*?):(?=\s|$)(.*)$/,(m,a,k,v)=>`${a}<span class="yk">${k}</span>:${v.replace(/^\s(&quot;.*&quot;|[^\s].*)$/,(m2,s)=>' '+(/^\d+$|^true$|^false$/.test(s)?`<span class="yn">${s}</span>`:`<span class="ys">${s}</span>`))}`)).join('\n');
