// 통합 테스트 공용 도우미: 임시 DB 로 앱+WS 를 띄우고 docker-desktop 에 fixture 와 테스트 전용 SA kubeconfig 를 준비한다
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { createApp } from '../../server/src/app.ts';
import { TokenBuckets } from '../../server/src/auth/ratelimit.ts';
import { ClusterRegistry } from '../../server/src/clusters/registry.ts';
import { loadConfig } from '../../server/src/config.ts';
import { openDb, type Db } from '../../server/src/db/db.ts';
import { migrate } from '../../server/src/db/migrate.ts';
import { WsHub } from '../../server/src/ws/hub.ts';
import { handleXray } from '../../server/src/api/xray.ts';
import { createInboxHandler } from '../../server/src/api/inbox.ts';
import { createNotifyHandler, type ChannelsApi } from '../../server/src/api/notify.ts';
import { NotifyEngine, type EngineDeps } from '../../server/src/notify/engine.ts';
import type { Deliverer } from '../../server/src/notify/types.ts';
import { addUser, testBox } from '../unit/helpers.ts';

export const KUBE_CTX = process.env.K9SWEB_KUBE_CONTEXT ?? 'docker-desktop';
const root = (p: string): string => new URL(`../../${p}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

export const kubectl = (...args: string[]): string => execFileSync('kubectl', ['--context', KUBE_CTX, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** fixture 를 적용하고 테스트 전용 SA 토큰 kubeconfig 텍스트를 돌려준다 */
export function prepareCluster(): string {
  kubectl('apply', '-f', root('tests/fixtures/k8s/00-namespace.yaml'));
  kubectl('apply', '-f', root('tests/fixtures/k8s'));
  return execFileSync('node', [root('tests/support/mk-kubeconfig.mjs')], { encoding: 'utf8', env: { ...process.env, K9SWEB_KUBE_CONTEXT: KUBE_CTX } });
}
/** 변경 작업 시험용: 쓰기 권한이 있는 별도 SA(k9sweb-e2e-write) kubeconfig. 시험은 자기 네임스페이스에서만 변경한다. */
export const writableKubeconfig = (): string => execFileSync('node', [root('tests/support/mk-kubeconfig.mjs')], { encoding: 'utf8', env: { ...process.env, K9SWEB_KUBE_CONTEXT: KUBE_CTX, K9SWEB_E2E_WRITE: '1' } });
export const tokenOf = (kubeconfig: string): string => /token: (\S+)/.exec(kubeconfig)![1]!;

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export async function until<T>(f: () => T | undefined | false | Promise<T | undefined | false>, ms = 30_000, what = 'condition'): Promise<T> {
  const t = Date.now();
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() - t > ms) throw new Error(`timeout waiting for ${what}`);
    await sleep(200);
  }
}

export interface App {
  db: Db; dbPath: string; dir: string; origin: string; registry: ClusterRegistry; hub: WsHub; server: Server;
  /** startApp({ notify }) 로 켠 알림 엔진 (없으면 null) */
  engine: NotifyEngine | null;
  call(method: string, path: string, o?: { body?: unknown; cookie?: string; csrf?: boolean }): Promise<{ status: number; json: any; setCookie: string }>;
  login(id: string, pw: string): Promise<string>;
  ws(cookie: string | null, o?: { origin?: string }): Promise<WsClient>;
  /** 서버를 멈추고 DB 를 닫는다 (파일은 남긴다) */
  stop(): Promise<void>;
  cleanup(): void;
}

export interface WsClient { sock: WebSocket; msgs: any[]; send(m: unknown): void; wait(pred: (m: any) => boolean, ms?: number): Promise<any>; close(): void }

export interface StartOpts {
  /** K9SWEB_PROTECTED_NS 값 (쉼표 목록). 없으면 기본(kube-system) */
  protectedNs?: string;
  /** 알림 엔진·API 를 켠다 (deliver 는 가짜 발송기). tickMs 기본 0 = tick() 직접 호출 */
  notify?: { deliver: Deliverer; channelsApi?: ChannelsApi } & Partial<Pick<EngineDeps, 'tickMs' | 'graceMs' | 'resolveDelayMs' | 'statsMs'>>;
}

export async function startApp(o: StartOpts = {}): Promise<App> {
  const dir = mkdtempSync(join(tmpdir(), 'k9sweb-int-'));
  const dbPath = join(dir, 'int.db');
  const db = openDb(dbPath);
  migrate(db);
  const box = testBox();
  const config = loadConfig(o.protectedNs ? { K9SWEB_PROTECTED_NS: o.protectedNs } : {});
  const registry = new ClusterRegistry(db, box, { alwaysOn: !!o.notify });
  const hub = new WsHub(db, config, registry);
  const engine = o.notify ? new NotifyEngine({ db, registry, hub, publicOrigin: null, tickMs: 0, graceMs: 0, resolveDelayMs: 0, ...o.notify }) : null;
  const handlers = engine ? [createNotifyHandler(engine, o.notify!.channelsApi), createInboxHandler(engine), handleXray] : [handleXray];
  const server = createServer(createApp({ db, box, config, registry, hub, handlers, buckets: new TokenBuckets(1000, 1000) }));
  server.on('upgrade', (req, socket, head) => hub.handleUpgrade(req, socket, head));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  await addUser(db, 'admin', 'Admin-pass1!', { role: 'admin' });
  engine?.start();
  let stopped = false;
  const app: App = {
    db, dbPath, dir, origin, registry, hub, server, engine,
    async call(method, path, o = {}) {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (o.csrf !== false) { headers['x-k9s-req'] = '1'; headers.origin = origin; }
      if (o.cookie) headers.cookie = o.cookie;
      const r = await fetch(origin + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
      const text = await r.text();
      return { status: r.status, json: text ? JSON.parse(text) : null, setCookie: r.headers.get('set-cookie') ?? '' };
    },
    async login(id, pw) {
      const r = await app.call('POST', '/api/auth/login', { body: { id, pw } });
      if (r.status !== 200) throw new Error(`login ${id} -> ${r.status} ${JSON.stringify(r.json)}`);
      return r.setCookie.split(';')[0]!;
    },
    ws(cookie, o = {}) {
      return new Promise((resolve, reject) => {
        const sock = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { ...(cookie ? { cookie } : {}), origin: o.origin ?? origin } });
        const msgs: any[] = [];
        const c: WsClient = {
          sock, msgs, send: (m) => sock.send(JSON.stringify(m)), close: () => sock.close(),
          wait: (pred, ms = 20_000) => until(() => msgs.find(pred), ms, 'ws message'),
        };
        sock.on('message', (d) => msgs.push(JSON.parse(d.toString())));
        sock.on('open', () => resolve(c));
        sock.on('unexpected-response', (_req, res) => reject(Object.assign(new Error(`upgrade ${res.statusCode}`), { status: res.statusCode })));
        sock.on('error', () => undefined);
      });
    },
    async stop() {
      if (stopped) return; stopped = true;
      engine?.stop(); hub.close(); registry.stop();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      db.close();
    },
    cleanup() { rmSync(dir, { recursive: true, force: true }); },
  };
  return app;
}

/** 관리자 쿠키로 클러스터를 등록하고 id 를 돌려준다 */
export async function registerCluster(app: App, adminCookie: string, kubeconfig: string, name = 'docker-desktop-it'): Promise<string> {
  const r = await app.call('POST', '/api/clusters', { cookie: adminCookie, body: { name, env: 'local', desc: '통합 테스트', kubeconfig, context: 'k9sweb-e2e' } });
  if (r.status !== 201) throw new Error(`register -> ${r.status} ${JSON.stringify(r.json)}`);
  return r.json.cluster.id as string;
}

/** 사용자를 만들고 임시 비밀번호를 바꾼 상태(tmp=0)로 로그인한 쿠키를 돌려준다 */
export async function userCookie(app: App, id: string, grants: Record<string, 'view' | 'edit'> = {}): Promise<string> {
  await addUser(app.db, id, 'User-pass1!');
  for (const [cid, level] of Object.entries(grants)) app.db.prepare('INSERT INTO grants VALUES (?,?,?)').run(id, cid, level);
  return app.login(id, 'User-pass1!');
}

/** grant 가 있는 상태로 로그인한 뒤 grant 를 지운 사용자 (로그인 거부 no_cluster 를 피하면서 "grant 없음" 을 시험) */
export async function userCookieWithoutGrant(app: App, id: string, cid: string): Promise<string> {
  const c = await userCookie(app, id, { [cid]: 'view' });
  app.db.prepare('DELETE FROM grants WHERE user_id = ?').run(id);
  return c;
}
