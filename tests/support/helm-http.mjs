// helm.sh 가 쓰는 작은 HTTP/WS 클라이언트 (비밀번호·쿠키 값은 출력하지 않는다). 사용법: node helm-http.mjs <명령> <origin> ...
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';

const [cmd, origin, ...a] = process.argv.slice(2);
const call = async (method, path, { body, cookie } = {}) => {
  const r = await fetch(origin + path, { method, headers: { 'content-type': 'application/json', 'x-k9s-req': '1', origin, ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t ? (() => { try { return JSON.parse(t); } catch { return t; } })() : null, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] };
};
const need = (cond, msg) => { if (!cond) { console.error(msg); process.exit(1); } };

if (cmd === 'readyz') { // readyz <origin>  -> 200 이면 0
  const r = await fetch(origin + '/readyz').catch(() => null);
  process.exit(r?.status === 200 ? 0 : 1);
} else if (cmd === 'login') { // login <origin> <id> <pw> [newpw] -> stdout: 쿠키 (임시 비밀번호면 newpw 로 바꾼 뒤 다시 로그인)
  const [id, pw, next] = a;
  let r = await call('POST', '/api/auth/login', { body: { id, pw } });
  need(r.status === 200, `login ${r.status} ${JSON.stringify(r.json)}`);
  if (r.json.tmp && next) {
    const c = await call('POST', '/api/me/password', { cookie: r.cookie, body: { cur: pw, next } });
    need(c.status === 200, `password ${c.status} ${JSON.stringify(c.json)}`);
    r = await call('POST', '/api/auth/login', { body: { id, pw: next } });
    need(r.status === 200 && !r.json.tmp, `relogin ${r.status}`);
  }
  console.log(r.cookie);
} else if (cmd === 'register') { // register <origin> <cookie> <kubeconfig 파일> <이름> -> stdout: 클러스터 id
  const [cookie, file, name] = a;
  const r = await call('POST', '/api/clusters', { cookie, body: { name, env: 'local', desc: 'helm.sh', kubeconfig: readFileSync(file, 'utf8'), context: 'k9sweb-e2e' } });
  need(r.status === 201, `register ${r.status} ${JSON.stringify(r.json)}`);
  console.log(r.json.cluster.id);
} else if (cmd === 'cluster-ok') { // cluster-ok <origin> <cookie> <이름> -> 목록에 있고 연결 시험이 ok 이면 0
  const [cookie, name] = a;
  const l = await call('GET', '/api/clusters', { cookie });
  const c = l.json?.clusters?.find((x) => x.name === name);
  need(c, `클러스터 ${name} 없음 (${l.status})`);
  const t = await call('POST', `/api/clusters/${c.id}/test`, { cookie });
  need(t.status === 200 && t.json?.ok !== false, `test ${t.status} ${JSON.stringify(t.json)}`);
} else if (cmd === 'ws') { // ws <origin> <cookie> -> hello 를 받으면 0
  const [cookie] = a;
  const sock = new WebSocket(origin.replace(/^http/, 'ws') + '/ws', { headers: { cookie, origin } });
  const t = setTimeout(() => { console.error('ws timeout'); process.exit(1); }, 15000);
  sock.on('message', (d) => { if (JSON.parse(d.toString()).t === 'hello') { clearTimeout(t); sock.close(); process.exit(0); } });
  sock.on('unexpected-response', (_q, res) => { console.error(`upgrade ${res.statusCode}`); process.exit(1); });
  sock.on('error', (e) => { console.error(String(e)); process.exit(1); });
} else need(false, `알 수 없는 명령 ${cmd}`);
