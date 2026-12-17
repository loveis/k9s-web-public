// 로그·셸용 /ws/logs·/ws/exec 연결 도우미 (같은 출처, 쿠키 세션)
export function openWs(path,params){
  const u=new URL(path,location.href);
  u.protocol=location.protocol==='https:'?'wss:':'ws:';
  for(const [k,v] of Object.entries(params))if(v!==''&&v!=null)u.searchParams.set(k,String(v));
  const s=new WebSocket(u);s.binaryType='arraybuffer';
  return s;
}
