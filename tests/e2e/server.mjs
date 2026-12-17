// E2E 용 서버 기동 도우미: 임시 DB 로 server/src/main.ts 를 띄우고 /healthz 가 열릴 때까지 기다린다
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

/** @param {{fixture?:boolean, env?:Record<string,string>, reuse?:{dir:string,port:number,metricsPort:number,key:string}}} o  reuse 는 재기동(재연결 시험)에 쓴다 */
export async function startServer(o = {}) {
  const dir = o.reuse?.dir ?? mkdtempSync(join(tmpdir(), 'k9sweb-e2e-'));
  const port = o.reuse?.port ?? await freePort(), metricsPort = o.reuse?.metricsPort ?? await freePort();
  const key = o.reuse?.key ?? randomBytes(32).toString('base64');
  const initialPw = 'Init-Admin-1234!';
  const env = {
    ...process.env, NODE_ENV: 'development', PORT: String(port), METRICS_PORT: String(metricsPort), HOST: '127.0.0.1',
    DB_PATH: join(dir, 'e2e.db'), K9SWEB_MASTER_KEY: key, INITIAL_ADMIN_PW: initialPw,
    ...(o.fixture ? { K9SWEB_FIXTURE: '1', K9SWEB_TEST_MODE: '1' } : {}), ...o.env,
  };
  delete env.PUBLIC_ORIGIN;
  const child = spawn(process.execPath, ['server/src/main.ts'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise((r) => child.once('exit', r));
  let log = '';
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try { if ((await fetch(origin + '/readyz')).ok) break; } catch { /* 기동 중 */ }
    if (child.exitCode !== null || i > 120) throw new Error('서버가 뜨지 않았습니다\n' + log);
    await new Promise((r) => setTimeout(r, 250));
  }
  return { origin, port, initialPw, dir, reuse: { dir, port, metricsPort, key }, log: () => log, async kill() { child.kill(); await exited; }, stop() { child.kill(); setTimeout(() => rmSync(dir, { recursive: true, force: true }), 500); } };
}
