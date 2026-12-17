// 화면 상태 S 와 현재 행 계산
import {RES} from '../views/res.js';
/* ───────── 상태 ───────── */
export const S={xr:{root:'deploy',tog:{},sel:0,prob:false,all:null},view:'pulses',ns:'all',filter:'',sel:0,sort:null,dir:1,drill:null,hist:[],dr:null,pfw:[],live:true,favNs:['all','default','acme-prod','acme-dev','monitoring','kube-system']};


export function curRows(v=S.view){
  const R=RES[v];if(!R)return[];
  let rs=R.rows();
  if(!R.nons&&S.ns!=='all')rs=rs.filter(r=>r.ns===S.ns);
  if(S.drill&&S.drill.view===v)rs=rs.filter(S.drill.fn);
  if(S.filter){let re;try{re=new RegExp(S.filter,'i')}catch(e){re=null}
    rs=rs.filter(r=>re?re.test(r.name):r.name.includes(S.filter))}
  const so=S.sort??R.sort?.i,dir=S.sort!=null?S.dir:R.sort?.dir||1;
  if(so!=null){const c=visCols(v)[so];if(c){const f=c.s||c.v;rs=[...rs].sort((a,b)=>{const x=f(a),y=f(b);return(x>y?1:x<y?-1:0)*dir})}}
  return rs;
}

export const visCols=v=>RES[v].cols.filter(c=>!(c.all&&S.ns!=='all'));

export const sing=t=>t.endsWith('sses')?t.slice(0,-2):t.replace(/s$/,'');

export const curRow=()=>curRows()[S.sel];
