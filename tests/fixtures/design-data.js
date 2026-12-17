// 디자인 프로토타입의 가상 클러스터·계정·알림 데이터와 가짜 REST 서버 (K9SWEB_FIXTURE=1 일 때만 서버가 내려 준다)
import {$,D,DEF_PW,H,clamp,esc,nowM} from '/js/core/util.js';
import * as ST from '/js/data/store.js';
import {AUD_MAX,INB_MAX,hooks,loadDesign,loadExtras,nSentTo,nsCl,replaceClusters,replaceUsers} from '/js/data/store.js';
import {defaultNotify} from '/js/notify/defaults.js';
import {sim} from '/js/data/sim.js';
import {setFixtureBackend} from '/js/data/api.js';
import {S,curRow} from '/js/core/state.js';
import {closeModal,toast} from '/js/views/modals.js';
import {refresh} from '/js/core/nav.js';
import {audit} from '/js/admin/audit.js';
import {nPush,nResolve} from '/js/notify/inbox.js';
import {KN} from '/js/views/ctxmenu.js';
import {wPods} from '/js/core/calc.js';
import {closeDrawer,openDrawer,renderDrawer,renderTab} from '/js/views/drawer.js';
import {renderRail} from '/js/views/render.js';
import {SH,renderShell} from '/js/views/shell.js';

/* 화면 설정이 아닌 가짜 서버 상태는 브라우저에 두어 새로고침해도 이어진다 (디자인 프로토타입과 같은 동작) */
const LS={get:(k,d)=>{try{const v=localStorage.getItem('k9sweb.fx.'+k);return v==null?d:JSON.parse(v)}catch(e){return d}},set:(k,v)=>localStorage.setItem('k9sweb.fx.'+k,JSON.stringify(v))};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

let seed=20261216;
const rnd=()=>(seed=seed*16807%2147483647)/2147483647;

const pick=a=>a[Math.floor(rnd()*a.length)];

const hx=n=>{const c='bcdfghjklmnpqrstvwxz2456789';let s='';for(let i=0;i<n;i++)s+=c[Math.floor(rnd()*c.length)];return s};


/* ───────── 가상 클러스터 데이터 ───────── */
let NODES=[
 {name:'cp-01',roles:'control-plane',ip:'172.16.10.11',cpuCap:4000,memCap:16384,ageM:1440*212,unsched:false,zone:'zone-a'},
 {name:'wk-01',roles:'worker',ip:'172.16.10.21',cpuCap:8000,memCap:32768,ageM:1440*212,unsched:false,zone:'zone-a'},
 {name:'wk-02',roles:'worker',ip:'172.16.10.22',cpuCap:8000,memCap:32768,ageM:1440*188,unsched:false,zone:'zone-b'},
 {name:'wk-03',roles:'worker',ip:'172.16.10.23',cpuCap:8000,memCap:32768,ageM:1440*61,unsched:false,zone:'zone-b'}];

let NSL=['default','acme-prod','acme-dev','monitoring','ingress-nginx','kube-system'];

let NS_AGE={'default':1440*212,'kube-system':1440*212,'acme-prod':1440*140,'acme-dev':1440*96,'monitoring':1440*180,'ingress-nginx':1440*205};

// ns, name, kind, replicas, image, cpuReq(m), memReq(Mi), ports, sidecar
const APPS=[
 ['acme-prod','api-gateway','deploy',3,'acme/api-gateway:2.4.1',250,512,[8080]],
 ['acme-prod','agent-runtime','deploy',4,'acme/agent-runtime:1.9.0',500,1024,[9000],1],
 ['acme-prod','collector','deploy',2,'acme/collector:1.3.2',200,256,[8081]],
 ['acme-prod','risk-engine','deploy',2,'roadi-fun-012:v0.4.3',1000,2048,[8000]],
 ['acme-prod','web-portal','deploy',2,'acme/portal:3.1.0',100,256,[80]],
 ['acme-prod','postgres','sts',1,'postgres:16.3',500,2048,[5432]],
 ['acme-prod','opensearch','sts',3,'opensearchproject/opensearch:2.15.0',1000,4096,[9200,9300]],
 ['acme-dev','api-gateway','deploy',1,'acme/api-gateway:2.5.0-rc1',250,512,[8080]],
 ['acme-dev','agent-runtime','deploy',2,'acme/agent-runtime:2.0.0-beta.3',500,1024,[9000],1],
 ['acme-dev','udf-sandbox','deploy',1,'acme/udf-sandbox:latest',200,256,[7000]],
 ['acme-dev','risk-engine','deploy',1,'roadi-fun-012:v0.5.0-dev',6000,4096,[8000]],
 ['monitoring','prometheus','sts',1,'prom/prometheus:v2.53.0',500,2048,[9090]],
 ['monitoring','alertmanager','sts',1,'prom/alertmanager:v0.27.0',100,128,[9093]],
 ['monitoring','grafana','deploy',1,'grafana/grafana:11.1.0',100,256,[3000]],
 ['monitoring','node-exporter','ds',0,'prom/node-exporter:v1.8.1',50,64,[9100]],
 ['ingress-nginx','ingress-nginx-controller','deploy',1,'registry.k8s.io/ingress-nginx/controller:v1.11.1',100,90,[80,443]],
 ['kube-system','coredns','deploy',2,'registry.k8s.io/coredns/coredns:v1.11.1',100,70,[53]],
 ['kube-system','metrics-server','deploy',1,'registry.k8s.io/metrics-server/metrics-server:v0.7.1',100,200,[10250]],
 ['kube-system','kube-proxy','ds',0,'registry.k8s.io/kube-proxy:v1.30.4',0,0,[]],
 ['kube-system','calico-node','ds',0,'docker.io/calico/node:v3.28.0',250,0,[]],
 ['default','nginx-test','deploy',1,'nginx:1.27',0,0,[80]],
];

let W=[],PODS=[];

function makePod(w,i,st){
  const node=w.kind==='ds'?NODES[i]:w.ns==='kube-system'?pick(NODES):NODES[1+Math.floor(rnd()*3)];
  const name=w.kind==='sts'?`${w.name}-${i}`:w.kind==='deploy'?`${w.name}-${w.hash}-${hx(5)}`:`${w.name}-${hx(5)}`;
  const ctn=[{name:w.name.replace(/-controller$/,''),image:w.image,ports:w.ports}];
  if(w.sidecar)ctn.push({name:'otel-agent',image:'otel/opentelemetry-collector:0.104.0',ports:[4317]});
  const p={kind:'pod',ns:w.ns,name,w,node:node.name,ctn,restarts:rnd()<.8?0:1+Math.floor(rnd()*3),status:st||'Running',
    born:-(w.ageM*(.15+rnd()*.85)),ip:`10.244.${NODES.indexOf(node)}.${2+Math.floor(rnd()*250)}`,cpu:0,mem:0,lastTerm:null};
  p.cpu=Math.round((w.cr||40)*(.12+rnd()*.7));p.mem=Math.round((w.mr||64)*(.3+rnd()*.6));
  PODS.push(p);return p;
}

APPS.forEach(([ns,name,kind,rep,image,cr,mr,ports,side])=>{
  const w={kind,ns,name,rep:kind==='ds'?NODES.length:rep,image,cr,mr,ports,sidecar:!!side,ageM:1440*(3+Math.floor(rnd()*60)),hash:hx(10),gen:3+Math.floor(rnd()*9)};
  W.push(w);for(let i=0;i<w.rep;i++)makePod(w,i);
});

const wf=(ns,n)=>W.find(w=>w.ns===ns&&w.name===n);

const pf=(ns,n,i=0)=>PODS.filter(p=>p.w===wf(ns,n))[i];

// 문제 상태 만들기
(p=>{p.status='CrashLoopBackOff';p.restarts=217;p.cpu=2;p.mem=38;p.lastTerm={reason:'Error',code:1,at:6};p.born=-410})(pf('acme-dev','agent-runtime',1));

(p=>{p.status='ImagePullBackOff';p.restarts=0;p.cpu=0;p.mem=0;p.born=-95})(pf('acme-dev','udf-sandbox'));

(p=>{p.status='Pending';p.restarts=0;p.cpu=0;p.mem=0;p.node='<none>';p.ip='<none>';p.born=-52})(pf('acme-dev','risk-engine'));

(p=>{p.restarts=3;p.lastTerm={reason:'OOMKilled',code:137,at:1440*2}})(pf('acme-prod','collector',1));

pf('acme-prod','opensearch',2).cpu=1460;

// Job · CronJob
let JOBS=[],CRONS=[
 {ns:'acme-prod',name:'risk-run',sched:'0 1,5 * * *',suspend:false,last:212,ageM:1440*40,image:'roadi-fun-012:v0.4.3'},
 {ns:'acme-prod',name:'pg-backup',sched:'0 3 * * *',suspend:false,last:92,ageM:1440*120,image:'postgres:16.3'},
 {ns:'acme-dev',name:'batch-reindex',sched:'20 */6 * * *',suspend:false,last:38,ageM:1440*20,image:'acme/reindexer:0.9.1'},
 {ns:'monitoring',name:'report-mailer',sched:'0 9 * * 1',suspend:true,last:1440*3,ageM:1440*75,image:'acme/mailer:1.0.2'}];

function makeJob(c,status,agoM,durS){
  const j={kind:'job',ns:c.ns,name:`${c.name}-${29180400+Math.floor(rnd()*900)}`,cron:c,status,ageM:1440,durS,image:c.image,ports:[],born:-agoM};
  j.w={kind:'job',ns:c.ns,name:j.name,image:c.image,cr:200,mr:256,ports:[],ageM:agoM,rep:1,job:j};
  JOBS.push(j);
  const p=makePod(j.w,0,status==='Complete'?'Completed':status==='Failed'?'Error':'Running');
  p.born=-agoM;if(status!=='Running'){p.cpu=0;p.mem=0}
  return j;
}

makeJob(CRONS[0],'Complete',212,252);
makeJob(CRONS[0],'Complete',452,241);

makeJob(CRONS[1],'Complete',92,74);
makeJob(CRONS[2],'Failed',38,13);

// Service · Ingress · ConfigMap · Secret · PVC
let SVCS=[{ns:'default',name:'kubernetes',type:'ClusterIP',cip:'10.96.0.1',eip:'<none>',ports:'443/TCP',ageM:1440*212}];

W.filter(w=>w.kind!=='job'&&w.ports.length&&!['kube-proxy','calico-node'].includes(w.name)).forEach(w=>{
  const lb=w.name==='ingress-nginx-controller';
  SVCS.push({ns:w.ns,name:w.name==='coredns'?'kube-dns':w.name,w,type:lb?'LoadBalancer':'ClusterIP',cip:w.kind==='sts'&&w.name==='postgres'?'None':`10.96.${Math.floor(rnd()*250)}.${Math.floor(rnd()*250)}`,
    eip:lb?'172.16.10.50':'<none>',ports:w.ports.map(p=>lb?`${p}:${30000+Math.floor(rnd()*2700)}/TCP`:`${p}/TCP`).join(','),ageM:w.ageM});
});

let INGS=[
 {ns:'acme-prod',name:'web-portal',cls:'nginx',hosts:'portal.acme.local',addr:'172.16.10.50',ports:'80, 443',ageM:1440*130,tls:true},
 {ns:'acme-prod',name:'api-gateway',cls:'nginx',hosts:'api.acme.local',addr:'172.16.10.50',ports:'80, 443',ageM:1440*130,tls:true},
 {ns:'acme-dev',name:'api-gateway',cls:'nginx',hosts:'api.dev.acme.local',addr:'172.16.10.50',ports:'80',ageM:1440*90},
 {ns:'monitoring',name:'grafana',cls:'nginx',hosts:'grafana.acme.local',addr:'172.16.10.50',ports:'80, 443',ageM:1440*170,tls:true}];

let CMS=[];
NSL.forEach(ns=>CMS.push({ns,name:'kube-root-ca.crt',data:1,ageM:NS_AGE[ns]}));

[['acme-prod','api-gateway-config',4],['acme-prod','agent-runtime-env',12],['acme-prod','risk-engine-config',7],['acme-prod','opensearch-config',2],
 ['acme-dev','agent-runtime-env',12],['acme-dev','udf-sandbox-config',3],['monitoring','prometheus-rules',18],['monitoring','grafana-dashboards',9],
 ['kube-system','coredns',1],['kube-system','kube-proxy',2],['ingress-nginx','ingress-nginx-controller',5]].forEach(([ns,name,data])=>CMS.push({ns,name,data,ageM:1440*(5+Math.floor(rnd()*100))}));

let SECS=[['acme-prod','postgres-credentials','Opaque',3],['acme-prod','opensearch-admin','Opaque',2],['acme-prod','acme-tls','kubernetes.io/tls',2],
 ['acme-prod','regcred','kubernetes.io/dockerconfigjson',1],['acme-dev','regcred','kubernetes.io/dockerconfigjson',1],['acme-dev','udf-api-key','Opaque',1],
 ['monitoring','grafana-admin','Opaque',2],['monitoring','grafana-tls','kubernetes.io/tls',2],['ingress-nginx','ingress-nginx-admission','Opaque',3],
 ['kube-system','bootstrap-token-abcdef','bootstrap.kubernetes.io/token',6]].map(([ns,name,type,data])=>({ns,name,type,data,ageM:1440*(5+Math.floor(rnd()*100))}));

let PVCS=[['acme-prod','data-postgres-0','Bound','50Gi','RWO','nfs-csi'],['acme-prod','data-opensearch-0','Bound','100Gi','RWO','local-path'],
 ['acme-prod','data-opensearch-1','Bound','100Gi','RWO','local-path'],['acme-prod','data-opensearch-2','Bound','100Gi','RWO','local-path'],
 ['acme-prod','shared-nas','Bound','1Ti','RWX','nfs-csi'],['monitoring','prometheus-db-prometheus-0','Bound','200Gi','RWO','local-path'],
 ['monitoring','grafana','Bound','10Gi','RWO','nfs-csi'],['acme-dev','udf-cache','Pending','20Gi','RWX','nfs-fast']]
 .map(([ns,name,st,cap,acc,sc])=>({ns,name,st,cap,acc,sc,vol:st==='Bound'?'pvc-'+hx(8)+'-'+hx(4)+'-'+hx(4):'',ageM:1440*(3+Math.floor(rnd()*100))}));

// 이벤트
let EVENTS=[];

const ev=(type,reason,kind,ns,name,msg,count,last)=>EVENTS.push({type,reason,kind,ns,name,msg,count,last:-last});

(()=>{const c=pf('acme-dev','agent-runtime',1),u=pf('acme-dev','udf-sandbox'),r=pf('acme-dev','risk-engine');
ev('Warning','BackOff','Pod',c.ns,c.name,`Back-off restarting failed container agent-runtime in pod ${c.name}_acme-dev`,1893,1);
ev('Normal','Pulled','Pod',c.ns,c.name,'Container image "acme/agent-runtime:2.0.0-beta.3" already present on machine',217,6);
ev('Warning','Failed','Pod',u.ns,u.name,'Failed to pull image "acme/udf-sandbox:latest": rpc error: code = NotFound desc = failed to pull and unpack image: not found',27,2);
ev('Warning','Failed','Pod',u.ns,u.name,'Error: ImagePullBackOff',402,2);
ev('Warning','FailedScheduling','Pod',r.ns,r.name,'0/4 nodes are available: 1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }, 3 Insufficient cpu. preemption: 0/4 nodes are available: 1 Preemption is not helpful for scheduling, 3 No preemption victims found for incoming pod.',48,3);
const j=JOBS.find(j=>j.status==='Failed');ev('Warning','BackoffLimitExceeded','Job',j.ns,j.name,'Job has reached the specified backoff limit',1,37);
const pr=pf('monitoring','prometheus');ev('Warning','Unhealthy','Pod',pr.ns,pr.name,'Readiness probe failed: Get "http://10.244.2.31:9090/-/ready": context deadline exceeded',3,14);
const co=pf('acme-prod','collector',1);ev('Warning','OOMKilling','Node','',co.node,`Memory cgroup out of memory: Killed process 28104 (collector) in pod ${co.name}`,1,2880);
ev('Normal','ScalingReplicaSet','Deployment','acme-prod','agent-runtime',`Scaled up replica set agent-runtime-${wf('acme-prod','agent-runtime').hash} to 4 from 3`,1,180);
ev('Normal','SuccessfulCreate','Job','acme-prod',JOBS[0].name,'Created pod: '+PODS.find(p=>p.w.job===JOBS[0]).name,1,212);
ev('Normal','Completed','Job','acme-prod',JOBS[0].name,'Job completed',1,208);
ev('Normal','SawCompletedJob','CronJob','acme-prod','risk-run','Saw completed job: '+JOBS[0].name+', status: Complete',1,208);
ev('Normal','Sync','Ingress','acme-prod','web-portal','Scheduled for sync',3,64);
})();

const OLD=LS.get('account',null);
   /* 이전 버전(관리자 하나) 데이터가 있으면 이어받음 */
let USERS=LS.get('users',[
 {id:'admin',name:'관리자',email:'admin@acme.local',role:'admin',pw:OLD?.pw||DEF_PW,tmp:OLD?OLD.pw===DEF_PW:true,pwAt:OLD?.pwAt||null,last:OLD?.last||null,prev:OLD?.prev||null,on:true,g:{}},
 {id:'lee.ops',name:'이운영',email:'lee.ops@acme.local',role:'user',pw:'ops12345!',tmp:false,pwAt:Date.now()-40*D,last:Date.now()-0.6*H,prev:Date.now()-26*H,on:true,g:{c1:'edit',c2:'edit',c3:'view'}},
 {id:'kim.dev',name:'김개발',email:'kim.dev@acme.local',role:'user',pw:'dev12345!',tmp:false,pwAt:Date.now()-12*D,last:Date.now()-3*H,prev:Date.now()-2*D,on:true,g:{c1:'view',c2:'edit'}},
 {id:'park.qa',name:'박검증',email:'park.qa@acme.local',role:'user',pw:'Tmp-qa8241!',tmp:true,pwAt:null,last:null,prev:null,on:true,g:{c2:'view'}},
 {id:'choi.intern',name:'최인턴',email:'',role:'user',pw:'intern1234!',tmp:false,pwAt:Date.now()-60*D,last:Date.now()-31*D,prev:null,on:false,g:{c2:'view'}}]);

const saveUsers=()=>LS.set('users',USERS);
   /* 지금 로그인한 사용자 (USERS 안의 객체) */
const DEMO=[['admin',DEF_PW,'관리자'],['kim.dev','dev12345!','일반 사용자']];

let CL=LS.get('clusters',[
 {id:'c1',name:'acme-prod-cluster',env:'prod',desc:'ACME 운영 — 작업장 안전관리 Agent 등',auth:'kubeconfig',server:'https://172.16.10.10:6443',ctx:'acme-prod',ns:'acme-prod',ver:'v1.30.4',nodes:4,status:'ok',checked:Date.now()-0.2*H,ro:false,def:true},
 {id:'c2',name:'acme-dev-cluster',env:'dev',desc:'개발·검증용',auth:'token',server:'https://172.16.20.10:6443',ns:'acme-dev',ver:'v1.30.2',nodes:3,status:'ok',checked:Date.now()-3*H,ro:false,def:false},
 {id:'c3',name:'local-kind',env:'local',desc:'개인 PC kind 클러스터',auth:'kubeconfig',server:'https://127.0.0.1:50443',ctx:'kind-local',ns:'default',ver:'',nodes:null,status:'fail',err:'dial tcp 127.0.0.1:50443: connect: connection refused',checked:Date.now()-26*H,ro:false,def:false}]);

const saveCl=()=>LS.set('clusters',CL);


let AUD=LS.get('audit',null)||seedAudit();

const saveAud=()=>LS.set('audit',AUD.slice(0,AUD_MAX));

/* 처음 열 때 보여 줄 지난 7일 가상 기록 */
function seedAudit(){
  let sd=7741;const r=()=>(sd=sd*16807%2147483647)/2147483647,pk=a=>a[Math.floor(r()*a.length)];
  const P=['prod','dev'],L=[];
  const ip={admin:'10.20.1.15','lee.ops':'10.20.1.32','kim.dev':'10.20.3.11','choi.intern':'10.20.3.40'};
  const add=(h,u,act,tgt,o={})=>L.push({id:'s'+L.length,t:Date.now()-h*H,u,act,tgt,ns:o.ns||'',cl:o.cl??'acme-prod-cluster',res:o.res||'ok',msg:o.msg||'',ip:ip[u]||'10.20.9.'+Math.floor(r()*200)});
  const pods=['api-gateway-swndmfwhwp-9zbwv','agent-runtime-gvm6rh64p9-bmmgq','risk-engine-bdbvc49kbh-2jn2v','collector-7fwv2jxmzb-qqknb','web-portal-57j97drjhp-qb2wx'];
  for(let d=0;d<7;d++){
    const b=d*24;
    add(b+9.1+r(),'lee.ops','login','',{cl:''});add(b+9.2+r(),'lee.ops','switch','acme-prod-cluster');
    if(r()<.6)add(b+10+r()*3,'lee.ops','restart','deployment/'+pk(['api-gateway','risk-engine','collector']),{ns:'acme-prod'});
    if(r()<.5)add(b+11+r()*3,'lee.ops','delete','pod/'+pk(pods),{ns:pk(['acme-prod','acme-dev']),msg:'CrashLoopBackOff 재생성'});
    add(b+9.6+r(),'kim.dev','login','',{cl:''});
    add(b+10+r()*4,'kim.dev','exec','pod/'+pk(pods),{ns:'acme-dev',cl:'acme-dev-cluster',msg:pk(['ls -al','env','cat /app/config.yaml','ps aux'])});
    if(r()<.7)add(b+12+r()*3,'kim.dev','scale','deployment/'+pk(['agent-runtime','web-portal']),{ns:'acme-dev',cl:'acme-dev-cluster',msg:pk(['1 → 2','2 → 3','3 → 2'])});
    if(r()<.5)add(b+13+r()*2,'kim.dev','delete','pod/'+pk(pods),{ns:'acme-prod',res:'deny',msg:'보기 권한만'});
    if(r()<.4)add(b+14+r()*2,'kim.dev','apply','configmap/'+pk(['agent-config','gateway-routes']),{ns:'acme-dev',cl:'acme-dev-cluster'});
    if(r()<.3)add(b+15+r(),'lee.ops','decode','secret/'+pk(['db-credentials','jwt-signing-key']),{ns:'acme-prod'});
    if(r()<.3)add(b+16+r(),'lee.ops','port-forward','svc/'+pk(['postgres','opensearch']),{ns:'acme-prod',msg:'localhost:5432 → 5432'});
    add(b+17.5+r(),'lee.ops','logout','',{cl:''});
  }
  add(26.2,'unknown','login-fail','',{cl:'',res:'fail',msg:'없는 아이디'});add(26.1,'admin','login-fail','',{cl:'',res:'fail',msg:'비밀번호 틀림'});
  add(31*24,'choi.intern','login','',{cl:''});add(30.9*24,'admin','user-onoff','choi.intern',{cl:'',msg:'사용 중지'});
  add(5*24+2,'admin','user-add','park.qa',{cl:'',msg:'일반 사용자 · acme-dev-cluster 읽기 전용'});
  add(5*24+1.9,'admin','user-grant','kim.dev',{cl:'',msg:'acme-prod-cluster: 없음 → 읽기 전용'});
  add(3*24+4,'admin','cluster-edit','acme-dev-cluster',{cl:'',msg:'API 서버 + 토큰'});
  add(2*24+3,'kim.dev','cordon','node/wk-03',{cl:'acme-dev-cluster',msg:'cordoned'});
  add(1.5,'lee.ops','trigger','cronjob/report-daily',{ns:'acme-prod',msg:'job/report-daily-manual-x8k2 생성'});
  return L.filter(e=>e.t<Date.now()).sort((a,b)=>b.t-a.t);
}

let NT=LS.get('notify',null)||defaultNotify();
if(!LS.get('notify',null))Object.assign(NT.ch.slack,{on:true,url:'https://hooks.slack.com/services/T0ACME/B07K9S/9fK2mQx7Lr',chan:'#acme-k8s-alerts',ok:Date.now()-2*D});
loadExtras({NT});NT=ST.NT;
const saveNt=()=>LS.set('notify',NT);
let INB=LS.get('inbox',null)||seedInbox();

const saveInb=()=>LS.set('inbox',INB.slice(0,INB_MAX));

/* 처음 열 때 보여 줄 지난 며칠 치 알림 (지금 가상 데이터의 실제 파드 이름을 씀) */
function seedInbox(){
  const m=60000,L=[],pod=st=>PODS.find(p=>p.status===st),cl=nsCl,all=['admin','lee.ops','kim.dev','park.qa','choi.intern'];
  const add=(min,rule,o={})=>{const r=NT.rules.find(x=>x.id===rule);const t=Date.now()-min*m;
    L.push({id:'n'+L.length,t,f:t-(o.dur||0)*m,rule,sev:r.sev,cl:o.cl||'',tgt:o.tgt||'',ns:o.ns||'',title:r.name,body:o.body||r.ex,u:o.u||'',st:o.rt?'resolved':'firing',rt:o.rt?t+o.rt*m:null,cnt:o.cnt||1,rd:o.rd||[],ch:o.ch||nSentTo(r)})};
  const cr=pod('CrashLoopBackOff'),ip=pod('ImagePullBackOff'),pe=pod('Pending');
  if(cr)add(4,'crash',{cl:cl(cr.ns),tgt:'pod/'+cr.name,ns:cr.ns,cnt:6,dur:21,body:`pod/${cr.name} CrashLoopBackOff · 10분 안에 6번 재시작`});
  add(24,'roll',{cl:'c2',tgt:'deployment/agent-runtime',ns:'acme-dev',body:'deployment/agent-runtime 준비 1/2 · 10분째 진행 안 됨'});
  if(pe)add(37,'pend',{cl:cl(pe.ns),tgt:'pod/'+pe.name,ns:pe.ns,body:`pod/${pe.name} 12분째 Pending — 0/4 nodes available: Insufficient memory`});
  if(ip)add(72,'img',{cl:cl(ip.ns),tgt:'pod/'+ip.name,ns:ip.ns,body:`pod/${ip.name} ImagePullBackOff — 이미지를 받을 수 없음`,rd:['lee.ops']});
  add(130,'mem',{cl:'c1',tgt:'pod/postgres-0',ns:'acme-prod',body:'pod/postgres-0 메모리 limit 의 93% · 10분째',rt:16,rd:all});
  add(185,'pvc',{cl:'c1',tgt:'pvc/data-opensearch-0',ns:'acme-prod',rd:['admin','lee.ops']});
  add(300,'prodw',{cl:'c1',tgt:'pod/collector-7fwv2jxmzb-qqknb',ns:'acme-prod',rd:['admin']});
  add(420,'secret',{cl:'c1',tgt:'secret/db-credentials',ns:'acme-prod',rd:['admin']});
  add(540,'oom',{cl:'c1',tgt:'pod/opensearch-2',ns:'acme-prod',rt:9,rd:all});
  add(1210,'cert',{cl:'c1',tgt:'secret/portal-tls',ns:'acme-prod',rd:all});
  add(1440+130,'lfail',{tgt:'user/admin',rd:['admin']});
  add(1560,'conn',{cl:'c3',tgt:'cluster/local-kind',dur:30,cnt:3,rd:['admin']});
  add(1600,'node',{cl:'c1',tgt:'node/wk-03',rt:8,rd:all});
  add(1700,'deny',{tgt:'user/kim.dev',rd:['admin']});
  add(1820,'job',{cl:'c1',tgt:'job/report-daily-29038120',ns:'acme-prod',rd:all});
  add(2900,'mine',{u:'admin',cl:'c1',tgt:'deployment/collector',ns:'acme-prod',body:'deployment/collector 스케일 2 → 3 완료',rd:['admin']});
  add(2950,'mine',{u:'lee.ops',cl:'c1',tgt:'deployment/api-gateway',ns:'acme-prod',body:'deployment/api-gateway 롤링 재시작 완료 (3/3 준비)',rd:['lee.ops']});
  add(7200,'perm',{tgt:'user/kim.dev',rd:['admin']});
  return L.sort((a,b)=>b.t-a.t);
}

/* 서버가 주는 것과 같은 자리에 store 배열을 채운다 */
replaceUsers(USERS);replaceClusters(CL);loadExtras({AUD,INB});AUD=ST.AUD;INB=ST.INB;

/* ───────── 디자인이 화면 코드 안에 두었던 시뮬레이션 ───────── */
function doDelete(kind,r){
  closeModal();audit('delete',`${KN[kind]||kind}/${r.name}`,{ns:r.ns});
  if(kind==='pods'){r.status='Terminating';toast(`pod/${r.name} 삭제 중…`);
    setTimeout(()=>{const i=PODS.indexOf(r);if(i>=0)PODS.splice(i,1);
      if(['deploy','sts','ds'].includes(r.w.kind)){const n=makePod(r.w,r.w.kind==='ds'?NODES.findIndex(x=>x.name===r.node):r.w.kind==='sts'?+r.name.split('-').pop():0,'ContainerCreating');
        if(r.w.kind==='ds'){n.node=r.node}n.born=nowM();n.cpu=0;n.mem=0;n._new=Date.now();if(r.w.kind==='sts')n.name=r.name;
        setTimeout(()=>{n.status=r.w.name==='udf-sandbox'?'ImagePullBackOff':'Running';if(n.status==='Running'){n.cpu=Math.round((n.w.cr||40)*.3);n.mem=Math.round((n.w.mr||64)*.4)}refresh()},2600)}
      if(S.dr?.row===r)closeDrawer();refresh()},1400)}
  else{const L={deploy:W,sts:W,ds:W,jobs:JOBS,cronjobs:CRONS,svc:SVCS,ing:INGS,cm:CMS,secrets:SECS,pvc:PVCS}[kind];
    if(L){L.splice(L.indexOf(r),1);if(['deploy','sts','ds'].includes(kind))for(let i=PODS.length-1;i>=0;i--)if(PODS[i].w===r)PODS.splice(i,1)}
    toast(`${kind}/${r.name} 삭제됨`);if(S.dr)closeDrawer()}
  refresh();
}

function doScale(r){
  const v=clamp(+$('#scv').value||0,0,20);closeModal();if(v===r.rep)return;
  const old=r.rep;r.rep=v;
  if(v>old)for(let i=old;i<v;i++){const p=makePod(r,i,'ContainerCreating');p.born=nowM();p.cpu=0;p.mem=0;p._new=Date.now();setTimeout(()=>{p.status='Running';p.cpu=Math.round((r.cr||40)*.3);p.mem=Math.round((r.mr||64)*.4);refresh()},1800+i*500)}
  else{const ps=wPods(r).sort((a,b)=>b.born-a.born).slice(0,old-v);ps.forEach(p=>p.status='Terminating');setTimeout(()=>{ps.forEach(p=>PODS.splice(PODS.indexOf(p),1));refresh()},1500)}
  audit('scale',`${KN[r.kind]||r.kind}/${r.name}`,{ns:r.ns,msg:`${old} → ${v}`});toast(`${r.name} 레플리카 ${old} → ${v}`);refresh();
}

function restart(){
  const r=S.dr?.row||curRow(),kind=S.dr?.kind||S.view;if(!['deploy','sts','ds'].includes(kind)||!r)return;
  r.gen++;const old=wPods(r);if(kind==='deploy')r.hash=hx(10);
  old.forEach((p,i)=>setTimeout(()=>{p.status='Terminating';refresh();setTimeout(()=>{PODS.splice(PODS.indexOf(p),1);const n=makePod(r,kind==='ds'?NODES.findIndex(x=>x.name===p.node):i,'ContainerCreating');if(kind==='sts')n.name=p.name;if(kind==='ds')n.node=p.node;n.born=nowM();n.cpu=0;n.mem=0;n._new=Date.now();refresh();
    setTimeout(()=>{n.status=r.name==='agent-runtime'&&r.ns==='acme-dev'&&i===1?'CrashLoopBackOff':'Running';if(n.status==='CrashLoopBackOff')nPush('crash',{cl:nsCl(n.ns),tgt:'pod/'+n.name,ns:n.ns,body:`pod/${n.name} CrashLoopBackOff · 재시작 직후 다시 실패`});n.cpu=Math.round((r.cr||40)*.35);n.mem=Math.round((r.mr||64)*.45);refresh()},1500)},900)},i*1100));
  audit('restart',`${KN[kind]}/${r.name}`,{ns:r.ns});toast(`${kind}/${r.name} 롤링 재시작 시작 (kubectl rollout restart)`);
}

function doPf(kind,r){const f={target:(kind==='pods'?'pod/':'svc/')+r.name,local:+$('#pfl').value,remote:+$('#pfr').value};closeModal();S.pfw.push(f);audit('port-forward',f.target,{ns:r.ns,msg:`localhost:${f.local} → ${f.remote}`});renderRail();toast(`Forwarding localhost:${f.local} → ${f.remote}`)}

const LOGS={};
const LT={
 'api-gateway':[['I','GET /v1/agents 200 {n}ms'],['I','POST /v1/risk/review 202 {n}ms trace={t}'],['I','GET /healthz 200 1ms'],['W','upstream agent-runtime slow response {n}ms (threshold 800ms)'],['I','GET /v1/projects/FUN-012/flows 200 {n}ms']],
 'agent-runtime':[['I','agent=FUN-012 step=collect items=24 elapsed={n}ms'],['I','agent=FUN-012 step=process module=risk-score ok'],['D','opensearch bulk index docs=128 took={n}ms'],['W','retry 1/3 calling udf http://udf-sandbox:7000/run'],['I','trace={t} done status=OK']],
 'otel-agent':[['I','Exporting spans count={n} endpoint=tempo:4317'],['D','batch processor flushed']],
 'collector':[['I','pulled source=csi-accidents rows={n}'],['I','written _collection.item_id={t}'],['W','source pdf-reduction slow: {n}ms']],
 'risk-engine':[['I','risk-run batch=01:00 sites=42 scored={n}'],['I','model=fun012-risk-review v0.4.3 loaded'],['D','cache hit ratio 0.{n}']],
 'opensearch':[['I','[gc][young][{n}] duration [12ms], collections [1]/[1.1s]'],['I','[o.o.c.r.a.AllocationService] Cluster health status changed from [YELLOW] to [GREEN]'],['W','[o.o.m.j.JvmGcMonitorService] [gc][{n}] overhead, spent [312ms] collecting in the last [1s]']],
 'postgres':[['I','checkpoint complete: wrote {n} buffers (0.4%)'],['I','connection authorized: user=acme database=acme'],['D','autovacuum: processing table "public.collection_item"']],
 _:[['I','GET / 200 {n}ms'],['I','health check ok'],['D','tick {n}']]};

function logLine(p,cn){const t=LT[cn]||LT[p.w.name]||LT._,[lv,m]=pick(t);return{ts:new Date(),lv,msg:m.replace('{n}',Math.floor(rnd()*900+3)).replace('{t}',hx(16))}}

function logsFor(p,ci,prev){
  const key=p.name+'/'+ci+(prev?'/prev':'');if(LOGS[key])return LOGS[key];
  const cn=p.ctn[ci].name;let ls=[];
  if(p.status==='CrashLoopBackOff'&&ci===0){
    const base=['I starting agent-runtime 2.0.0-beta.3','I loading config from /etc/agent/env','I connecting to opensearch http://opensearch.acme-dev:9200','W opensearch index template "agent-trace-v2" not found, creating','E failed to create index template: illegal_argument_exception: unknown setting [index.knn.algo_param]','E panic: agent bootstrap failed: index template','E goroutine 1 [running]:','E main.main() /src/cmd/agent/main.go:88 +0x2b4'];
    ls=base.map((s,i)=>({ts:new Date(Date.now()-60000+i*120),lv:s[0],msg:s.slice(2)}));
  }else if(['Pending','ImagePullBackOff'].includes(p.status)&&ci===0)ls=[];
  else{const n=40;for(let i=0;i<n;i++){const l=logLine(p,cn);l.ts=new Date(Date.now()-(n-i)*2300);ls.push(l)}}
  return LOGS[key]=ls;
}

const prevLogs=p=>p.status==='CrashLoopBackOff'?logsFor(p,0):[{ts:new Date(Date.now()-(p.lastTerm?.at||5)*60000),lv:'I',msg:'starting collector 1.3.2'},{ts:new Date(),lv:'W',msg:'heap usage 97% (248Mi / 256Mi)'},{ts:new Date(),lv:'E',msg:'fatal: runtime: out of memory'}];
function shExec(cmd){
  const p=S.dr.row,h=SH[p.name],c=p.ctn[0];audit('exec',`pod/${p.name}`,{ns:p.ns,msg:cmd});h.push(`<span class="pr">${c.name}:/app$</span> ${esc(cmd)}`);
  const a=cmd.trim().split(/\s+/),o={
    ls:'bin  config  data  entrypoint.sh  lib  logs',pwd:'/app',whoami:'app',hostname:p.name,
    env:`HOSTNAME=${p.name}\nKUBERNETES_SERVICE_HOST=10.96.0.1\nKUBERNETES_SERVICE_PORT=443\nPOD_NAMESPACE=${p.ns}\nLOG_LEVEL=info\nHTTP_PORT=${c.ports?.[0]||''}`,
    ps:'PID   USER     TIME  COMMAND\n    1 app       2:14 /app/bin/'+c.name+'\n   48 app       0:00 /bin/sh\n   55 app       0:00 ps',
    df:'Filesystem      Size  Used Avail Use% Mounted on\noverlay          98G   41G   57G  42% /\ntmpfs            64M     0   64M   0% /dev',
    date:new Date().toUTCString(),uname:'Linux',help:'ls pwd whoami hostname env ps df date uname cat clear exit'}[a[0]];
  if(a[0]==='clear')h.length=0;
  else if(a[0]==='exit'){h.push('<span style="color:#64748B">세션 종료</span>');S.dr.tab='describe';return renderDrawer()}
  else if(a[0]==='cat')h.push(a[1]?`cat: ${esc(a[1])}: Permission denied`:'');
  else if(a[0])h.push(o!=null?esc(o):`sh: ${esc(a[0])}: not found`);
  renderShell();
}

/* ───────── 시뮬레이션 (서버가 아직 만들지 않는 동작을 디자인의 가짜 동작으로) ───────── */
function decodeSim(){const v=S.dr?.kind||S.view;if(v!=='secrets')return;if(!S.dr)openDrawer('describe');S.dr.decoded=!S.dr.decoded;if(S.dr.decoded)audit('decode',`secret/${S.dr.row.name}`,{ns:S.dr.row.ns});S.dr.tab='describe';renderDrawer()}

function triggerSim(){const c=S.dr?.row||curRow();const j=makeJob(c,'Running',0);j.born=nowM();const p=PODS.find(x=>x.w.job===j);p.born=nowM();p._new=Date.now();audit('trigger',`cronjob/${c.name}`,{ns:c.ns,msg:`job/${j.name} 생성`});toast(`job/${j.name} 생성 (cronjob/${c.name} 수동 실행)`);
  setTimeout(()=>{j.status='Complete';j.durS=Math.round((nowM()-j.born)*60);p.status='Completed';p.cpu=0;p.mem=0;refresh()},5000);refresh()}

function suspendSim(){const c=S.dr?.row||curRow();c.suspend=!c.suspend;audit('suspend',`cronjob/${c.name}`,{ns:c.ns,msg:c.suspend?'중지':'재개'});toast(`cronjob/${c.name} ${c.suspend?'중지':'재개'}`);refresh()}

function cordonSim(){const n=S.dr?.row||curRow();n.unsched=!n.unsched;audit('cordon',`node/${n.name}`,{cl:undefined,msg:n.unsched?'cordoned':'uncordoned'});toast(`node/${n.name} ${n.unsched?'cordoned':'uncordoned'}`);refresh();if(S.dr)renderDrawer()}

function applySim(){const v=S.dr?.kind||S.view;S.dr.edit=false;audit('apply',`${KN[v]||v}/${S.dr.row.name}`,{ns:S.dr.row.ns});toast(`${v}/${S.dr.row.name} configured (kubectl apply)`);renderTab()}

function tickSim(){
  PODS.forEach(p=>{if(p.status==='Running'){p.cpu=Math.max(1,Math.round(p.cpu*(.9+rnd()*.2)));p.mem=Math.max(4,Math.round(p.mem*(.97+rnd()*.06)))}});
  if(rnd()<.15){const e=EVENTS.find(e=>e.reason==='BackOff');if(e){e.count++;e.last=nowM();nPush('crash',{cl:nsCl(e.ns),tgt:'pod/'+e.name,ns:e.ns,body:`pod/${e.name} CrashLoopBackOff · 누적 재시작 ${e.count}번`})}}
}

/* ───────── 가짜 REST 서버 ───────── */
const SKEY='k9sweb.fx.session';
const sess=()=>{try{return JSON.parse(sessionStorage.getItem(SKEY)||localStorage.getItem(SKEY)||'null')}catch(e){return null}};
const cur=()=>{const s=sess();return s&&USERS.find(u=>u.id===s.id&&u.on)||null};
const uview=u=>{const {pw,...v}=u;return {...v,g:{...u.g}}};
const perm=(c,u)=>u.role==='admin'?'edit':(u.g[c.id]||'');
const PL={'':'없음',view:'읽기 전용',edit:'읽기·쓰기'};
const ok=(json,status=200)=>({status,json});
const err=(status,error,message,extra={})=>({status,json:{error,message,...extra}});
let fails=0,until=0;
const genPw=()=>{const rc=t=>t[crypto.getRandomValues(new Uint32Array(1))[0]%t.length],A='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';let p='';for(let i=0;i<9;i++)p+=rc(A);return p.slice(0,4)+rc('!@#$%^*')+p.slice(4)+rc('23456789')};
const grantMsg=(g,on)=>(Object.entries(g).map(([k,v])=>`${CL.find(c=>c.id===k)?.name}: ${v==='edit'?'읽기·쓰기':'읽기 전용'}`).join(', ')||'클러스터 없음')+(on?'':' · 사용 중지');

export function probe(c){
  const fail=/127\.0\.0\.1|localhost/.test(c.server||'')?'dial tcp '+(c.server||'').replace(/^https?:\/\//,'')+': connect: connection refused'
    :c.auth==='token'&&!c.token&&!c.id?'401 Unauthorized — 토큰이 비어 있습니다'
    :!/^https:\/\//.test(c.server||'')?'API 서버 주소는 https:// 로 시작해야 합니다':'';
  return fail?{ok:false,err:fail}:{ok:true,ver:c.ver||'v1.30.4',nodes:c.nodes||3,ms:40+Math.floor(Math.random()*120),role:c.ro?'view (읽기 전용으로 쓰기)':'cluster-admin'};
}

async function request(method,path,body={}){
  const me=cur();
  if(method==='POST'&&path==='/api/auth/login'){
    const {id,pw,keep}=body;
    if(until>Date.now())return err(429,'locked','비밀번호를 5번 틀려서 30초 동안 로그인을 막았습니다.',{left:Math.ceil((until-Date.now())/1000)});
    if(!id||!pw)return err(400,'missing_fields','아이디와 비밀번호를 모두 입력하세요.');
    const u=USERS.find(x=>x.id===id);
    if(!u||pw!==u.pw){
      fails++;audit(fails>=5?'locked':'login-fail','',{u:id,cl:'',res:'fail',msg:(u?'비밀번호 틀림':'없는 아이디')+(fails>=5?' · 5번 실패, 30초 잠금':'')});
      if(fails>=5){fails=0;until=Date.now()+30000;return err(429,'locked','비밀번호를 5번 틀려서 30초 동안 로그인을 막았습니다.',{left:30})}
      return err(401,'invalid_credentials',`아이디 또는 비밀번호가 맞지 않습니다. (남은 시도 ${5-fails}번)`,{left:5-fails});
    }
    if(!u.on){audit('login-fail','',{u:id,cl:'',res:'deny',msg:'사용 중지된 계정'});fails=0;return err(403,'disabled','사용이 중지된 계정입니다. 관리자에게 문의하세요.')}
    if(!CL.some(c=>perm(c,u))){audit('login-fail','',{u:id,cl:'',res:'deny',msg:'할당된 클러스터 없음'});fails=0;return err(403,'no_cluster','이 계정에 할당된 클러스터가 없습니다. 관리자에게 요청하세요.')}
    fails=0;(keep?localStorage:sessionStorage).setItem(SKEY,JSON.stringify({id,at:Date.now(),keep:!!keep}));
    u.prev=u.last;u.last=Date.now();saveUsers();audit('login','',{u:id,cl:'',msg:keep?'로그인 유지':''});
    return ok({ok:true,tmp:u.tmp});
  }
  if(method==='GET'&&path==='/api/me'){
    if(!me)return err(401,'unauthenticated','로그인이 필요합니다.');
    return ok({id:me.id,name:me.name,email:me.email,role:me.role,tmp:me.tmp,mute:[],grants:{...me.g},pwAt:me.pwAt,lastLoginAt:me.last,prevLoginAt:me.prev,initPw:me.pw===DEF_PW,keep:!!sess()?.keep});
  }
  if(!me)return err(401,'unauthenticated','로그인이 필요합니다.');
  if(method==='POST'&&path==='/api/auth/logout'){audit('logout','',{u:me.id,cl:''});sessionStorage.removeItem(SKEY);localStorage.removeItem(SKEY);return ok({ok:true})}
  if(method==='POST'&&path==='/api/me/password'){
    if(body.cur!==me.pw)return err(400,'invalid_current','지금 비밀번호가 맞지 않습니다.');
    me.pw=body.next;me.pwAt=Date.now();me.tmp=false;saveUsers();audit('password',me.id,{u:me.id,cl:''});return ok({ok:true});
  }
  if(method==='GET'&&path==='/api/clusters')return ok({clusters:CL.filter(c=>perm(c,me))}); // 같은 객체를 돌려줘야 동시에 진행 중인 테스트의 상태가 유지된다
  if(me.role!=='admin'&&!(method==='POST'&&/^\/api\/clusters\/[^/]+\/switch$/.test(path)))return err(403,'forbidden','관리자만 사용할 수 있습니다.');
  if(method==='GET'&&path==='/api/users')return ok({users:USERS.slice()}); // 같은 객체를 돌려줘야 가짜 DB 의 비밀번호가 유지된다
  if(method==='POST'&&path==='/api/users'){
    if(USERS.some(u=>u.id===body.id))return err(409,'id_taken','이미 있는 아이디입니다.');
    const pw=body.pw||genPw(),g={...(body.grants||{})},on=body.on!==false;
    const u={id:body.id,name:body.name,email:body.email||'',role:body.role,on,g,pw,tmp:true,pwAt:null,last:null,prev:null};USERS.push(u);
    audit('user-add',u.id,{u:me.id,cl:'',msg:(u.role==='admin'?'관리자':'일반 사용자 · '+grantMsg(g,true))+(on?'':' · 사용 중지')});
    saveUsers();return ok({user:uview(u),tempPassword:pw},201);
  }
  let m=/^\/api\/users\/([^/]+)(?:\/(reset)|\/grants\/([^/]+))?$/.exec(path);
  if(m){
    const u=USERS.find(x=>x.id===decodeURIComponent(m[1]));if(!u)return err(404,'not_found','없는 사용자입니다.');
    if(method==='PUT'&&m[3]){
      const c=CL.find(x=>x.id===m[3]);if(!c)return err(404,'cluster_not_found','없는 클러스터입니다.');
      const old=u.g[c.id]||'',v=body.level==='none'?'':body.level;if(v)u.g[c.id]=v;else delete u.g[c.id];saveUsers();
      audit('user-grant',u.id,{u:me.id,cl:'',msg:`${c.name}: ${PL[old]} → ${PL[v]}`});return ok({user:uview(u)});
    }
    if(method==='POST'&&m[2]){u.pw=body.pw||genPw();u.tmp=true;u.pwAt=null;saveUsers();audit('user-reset',u.id,{u:me.id,cl:''});return ok({tempPassword:u.pw,user:uview(u)})}
    if(method==='PATCH'){
      const wasAdm=u.role==='admin',wasOn=u.on;
      if(body.name!==undefined)u.name=body.name;if(body.email!==undefined)u.email=body.email;
      if(body.role!==undefined)u.role=body.role;if(body.on!==undefined)u.on=body.on;if(body.g!==undefined)u.g={...body.g};
      saveUsers();
      if(body.g!==undefined)audit('user-edit',u.id,{u:me.id,cl:'',msg:(u.role==='admin'?'관리자':'일반 사용자 · '+grantMsg(u.g,true))+(u.on?'':' · 사용 중지')});
      else if(body.role!==undefined&&(u.role==='admin')!==wasAdm)audit('user-role',u.id,{u:me.id,cl:'',msg:u.role==='admin'?'일반 사용자 → 관리자':'관리자 → 일반 사용자'});
      else if(body.on!==undefined&&u.on!==wasOn)audit('user-onoff',u.id,{u:me.id,cl:'',msg:u.on?'다시 사용':'사용 중지'});
      return ok({user:uview(u)});
    }
    if(method==='DELETE'){USERS.splice(USERS.indexOf(u),1);saveUsers();audit('user-delete',u.id,{u:me.id,cl:''});return ok({ok:true})}
  }
  if(method==='POST'&&path==='/api/clusters/test'){await sleep(1100);const r=probe(body.draft||{});return ok(r.ok?{ok:true,version:r.ver,nodes:r.nodes,ms:r.ms,role:r.role}:{ok:false,err:r.err})}
  if(method==='POST'&&path==='/api/clusters'){
    const d=body.draft,t=d.test;
    const c={id:'c'+Date.now(),name:d.name.trim(),env:d.env,desc:d.desc,auth:d.auth,server:d.server,ctx:d.auth==='kubeconfig'?d.ctx:'',ns:d.ns||'default',ro:d.ro,def:d.def,
      ver:t?.ok?t.ver:'',nodes:t?.ok?t.nodes:null,status:t?(t.ok?'ok':'fail'):'unk',err:t&&!t.ok?t.err:'',checked:t?Date.now():null};
    if(c.def)CL.forEach(x=>x.def=false);CL.push(c);if(!CL.some(x=>x.def))CL[0].def=true;
    audit('cluster-add',c.name,{u:me.id,cl:'',msg:`${c.env.toUpperCase()} · ${c.auth==='token'?'API 서버 + 토큰':'kubeconfig'}${c.ro?' · 읽기 전용':''}${c.def?' · 기본':''}`});
    saveCl();return ok({cluster:{...c}},201);
  }
  m=/^\/api\/clusters\/([^/]+)(?:\/(test|switch))?$/.exec(path);
  if(m){
    const c=CL.find(x=>x.id===m[1]);if(!c)return err(404,'not_found','없는 클러스터입니다.');
    if(method==='POST'&&m[2]==='switch'){audit('switch',c.name,{u:me.id,cl:c.name});return ok({cluster:{...c}})}
    if(method==='POST'&&m[2]==='test'){
      await sleep(1200);const r=probe(c);c.checked=Date.now();
      if(r.ok){c.status='ok';c.ver=r.ver;c.nodes=r.nodes;c.err=''}else{c.status='fail';c.err=r.err}
      r.ok?nResolve('conn','cluster/'+c.name,c.id):nPush('conn',{cl:c.id,tgt:'cluster/'+c.name,body:`${c.name} 연결 실패 — ${r.err}`});
      saveCl();return ok({ok:r.ok,version:r.ver,nodes:r.nodes,err:r.err,ms:r.ms,cluster:{...c}});
    }
    if(method==='PATCH'){
      if(body.draft){
        const d=body.draft,t=d.test,i=CL.indexOf(c);
        const n={id:c.id,name:d.name.trim(),env:d.env,desc:d.desc,auth:d.auth,server:d.server,ctx:d.auth==='kubeconfig'?d.ctx:'',ns:d.ns||'default',ro:d.ro,def:d.def,
          ver:t?.ok?t.ver:d.ver||'',nodes:t?.ok?t.nodes:d.nodes??null,status:t?(t.ok?'ok':'fail'):d.status,err:t&&!t.ok?t.err:d.err,checked:t?Date.now():d.checked||null};
        if(n.def)CL.forEach(x=>x.def=false);CL[i]=n;if(!CL.some(x=>x.def))CL[0].def=true;
        audit('cluster-edit',n.name,{u:me.id,cl:'',msg:`${n.env.toUpperCase()} · ${n.auth==='token'?'API 서버 + 토큰':'kubeconfig'}${n.ro?' · 읽기 전용':''}${n.def?' · 기본':''}`});
        saveCl();return ok({cluster:{...n}});
      }
      if(body.def===true){CL.forEach(x=>x.def=x===c);audit('cluster-default',c.name,{u:me.id,cl:''})}
      if(body.ro!==undefined){c.ro=body.ro;audit('cluster-ro',c.name,{u:me.id,cl:'',msg:c.ro?'켬':'끔'})}
      saveCl();return ok({cluster:{...c}});
    }
    if(method==='DELETE'){
      if(body.confirm!==c.name)return err(400,'confirm_mismatch','클러스터 이름이 일치하지 않습니다.');
      CL.splice(CL.indexOf(c),1);if(!CL.some(x=>x.def))CL[0].def=true;
      USERS.forEach(u=>delete u.g[c.id]);saveUsers();audit('cluster-delete',c.name,{u:me.id,cl:''});saveCl();return ok({ok:true});
    }
  }
  return err(404,'not_found','fixture 에 없는 요청입니다.');
}

/** 화면이 가짜 데이터로 시작하도록 store 와 sim 을 채운다 */
export function install(){
  loadDesign({NODES,NSL,W,PODS,JOBS,CRONS,SVCS,INGS,CMS,SECS,PVCS,EVENTS,NS_AGE});
  NODES=ST.NODES;NSL=ST.NSL;W=ST.W;PODS=ST.PODS;JOBS=ST.JOBS;CRONS=ST.CRONS;SVCS=ST.SVCS;INGS=ST.INGS;CMS=ST.CMS;SECS=ST.SECS;PVCS=ST.PVCS;EVENTS=ST.EVENTS;NS_AGE=ST.NS_AGE;
  Object.assign(hooks,{saveUsers,saveCl,saveAud,saveInb,saveNt});
  Object.assign(sim,{fixture:true,resetNote:'프로토타입 데이터 — 계정·클러스터·사용자 설정은 이 브라우저(localStorage)에만 저장됩니다.',demoAccounts:DEMO,doDelete,doScale,restart,doPf,
    decode:decodeSim,trigger:triggerSim,suspend:suspendSim,cordon:cordonSim,apply:applySim,
    logsFor,prevLogs,logLine,shExec,tick:tickSim,
    resetData(){Object.keys(localStorage).filter(k=>k.startsWith('k9sweb.')).forEach(k=>localStorage.removeItem(k));sessionStorage.removeItem(SKEY);location.reload()}});
  setFixtureBackend({request});
}
