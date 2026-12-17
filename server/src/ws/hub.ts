// /ws 다중화 허브: 업그레이드 검사(세션·Origin·tmp), sub/unsub/snap, up/del/cluster 푸시, 30초 ping. /ws/logs·/ws/exec 스트림 업그레이드도 여기서 검사한다
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Db } from '../db/db.ts';
import type { Config } from '../config.ts';
import { authorizeCluster, effectiveLevel, grantOf } from '../authz/perm.ts';
import { writeAudit } from '../audit/audit.ts';
import { clientIp } from '../app.ts';
import { NAME_RE } from '../api/resources.ts';
import { DEFAULT_TAIL, MAX_TAIL, serveLogs } from '../k8s/logs.ts';
import { serveExec } from '../k8s/exec.ts';
import { authenticate, mustChangePassword } from '../auth/guard.ts';
import { checkOrigin } from '../auth/csrf.ts';
import type { SessionUser } from '../auth/session.ts';
import type { ClusterRegistry } from '../clusters/registry.ts';
import { isKind } from '../k8s/kinds.ts';
import type { LwEvent } from '../k8s/listwatch.ts';
import { log } from '../log.ts';

export const PING_MS = 30_000;
const MAX_SUBS = 50;

interface Sub { cid: string; kind: string; ns: string; off: () => void; release: () => void }
interface Client { ws: WebSocket; user: SessionUser; idHash: string; subs: Map<string, Sub>; alive: boolean }
/** /ws/logs·/ws/exec 연결 (need 는 이 연결이 요구하는 권한 — 바뀌면 다시 검사해 끊는다) */
interface Stream { ws: WebSocket; user: SessionUser; idHash: string; cid: string; ns: string; pod: string; need: 'view' | 'edit'; alive: boolean }
const CONTAINER_RE = /^[A-Za-z0-9][-A-Za-z0-9_.]{0,62}$/;
const MAX_STREAMS_PER_USER = 20;
export const MAX_WS_PER_USER = 10;

const reject = (socket: Duplex, status: number, text: string): void => {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
};

export class WsHub {
  private db: Db;
  private config: Config;
  private registry: ClusterRegistry;
  private wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  private streamWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  private clients = new Set<Client>();
  private streams = new Set<Stream>();
  private ping: ReturnType<typeof setInterval>;
  private pingMs: number;

  constructor(db: Db, config: Config, registry: ClusterRegistry, o: { pingMs?: number } = {}) {
    this.db = db; this.config = config; this.registry = registry; this.pingMs = o.pingMs ?? PING_MS;
    registry.onChange((cid) => this.pushCluster(cid));
    this.ping = setInterval(() => {
      for (const c of [...this.clients, ...this.streams]) {
        if (!c.alive) { c.ws.terminate(); continue; }
        c.alive = false;
        try { c.ws.ping(); } catch { /* 닫히는 중 */ }
      }
      for (const t of this.streams) this.recheckStream(t);
    }, this.pingMs);
    this.ping.unref();
  }

  get size(): number { return this.clients.size; }

  /** HTTP 서버의 'upgrade' 이벤트에 연결한다. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const path = (req.url ?? '').split('?')[0];
    if (path === '/ws/logs' || path === '/ws/exec') return this.upgradeStream(req, socket, head, path === '/ws/exec' ? 'exec' : 'logs');
    if (path !== '/ws') return reject(socket, 404, 'Not Found');
    const a = authenticate(this.db, req, this.config.secureCookie);
    if (!a) return reject(socket, 401, 'Unauthorized');
    if (mustChangePassword(a.user)) return reject(socket, 409, 'Conflict');
    if (!checkOrigin(req, this.config.publicOrigin)) return reject(socket, 403, 'Forbidden');
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      let n = 0; for (const o of this.clients) if (o.user.id === a.user.id) n++;
      if (n >= MAX_WS_PER_USER) { ws.close(1008, 'too many connections'); return; }
      const c: Client = { ws, user: a.user, idHash: a.idHash, subs: new Map(), alive: true };
      this.clients.add(c);
      ws.on('pong', () => { c.alive = true; });
      ws.on('message', (data) => { void this.onMessage(c, data.toString()).catch((e) => log('error', 'ws 처리 오류', { err: e instanceof Error ? e.message : String(e) })); });
      ws.on('close', () => { this.dropAll(c); this.clients.delete(c); });
      ws.on('error', () => ws.terminate());
      this.send(c, { t: 'hello', user: a.user.id });
    });
  }

  /** /ws/logs(view 이상)·/ws/exec(edit) 업그레이드: 세션·tmp·Origin·파라미터·권한을 모두 통과해야 연결한다. */
  private upgradeStream(req: IncomingMessage, socket: Duplex, head: Buffer, kind: 'logs' | 'exec'): void {
    const a = authenticate(this.db, req, this.config.secureCookie);
    if (!a) return reject(socket, 401, 'Unauthorized');
    if (mustChangePassword(a.user)) return reject(socket, 409, 'Conflict');
    if (!checkOrigin(req, this.config.publicOrigin)) return reject(socket, 403, 'Forbidden');
    const q = new URL(req.url ?? '', 'http://x').searchParams;
    const cid = q.get('cid') ?? '', ns = q.get('ns') ?? '', pod = q.get('pod') ?? '', container = q.get('c') ?? '';
    if (!NAME_RE.test(ns) || !NAME_RE.test(pod) || (container && !CONTAINER_RE.test(container))) return reject(socket, 400, 'Bad Request');
    const tail = Math.min(MAX_TAIL, Math.max(1, Math.floor(Number(q.get('tail') ?? DEFAULT_TAIL)) || DEFAULT_TAIL));
    const ip = clientIp(req, this.config.trustProxy);
    const az = authorizeCluster(this.db, a.user, cid, kind === 'exec' ? 'exec' : null, { ip, ns, tgt: `pod/${pod}`, protectedNs: this.config.protectedNs });
    if (!az.ok) return reject(socket, az.status, az.error);
    const rt = this.registry.runtime(cid);
    if (!rt) return reject(socket, 502, 'Bad Gateway');
    let n = 0; for (const t of this.streams) if (t.user.id === a.user.id) n++;
    if (n >= MAX_STREAMS_PER_USER) return reject(socket, 429, 'Too Many Requests');
    this.streamWss.handleUpgrade(req, socket, head, (ws) => {
      const t: Stream = { ws, user: a.user, idHash: a.idHash, cid, ns, pod, need: kind === 'exec' ? 'edit' : 'view', alive: true };
      this.streams.add(t);
      ws.on('pong', () => { t.alive = true; });
      ws.on('close', () => this.streams.delete(t));
      if (kind === 'logs') return serveLogs(ws, rt.client, { ns, pod, container, follow: q.get('follow') === '1' || q.get('follow') === 'true', previous: q.get('previous') === '1' || q.get('previous') === 'true', tail });
      serveExec(ws, rt.client, { ns, pod, container }, (phase, msg, res, detail) =>
        writeAudit(this.db, { act: 'exec', u: a.user.id, tgt: `pod/${pod}`, ns, cl: az.cluster.name, res, msg, ip, detail: { ...detail, phase } }));
    });
  }

  /** 스트림 연결의 세션·권한을 다시 확인해 어긋나면 끊는다. */
  private recheckStream(t: Stream): void {
    if (!this.sessionOk(t)) return t.ws.close(4401, 'session');
    const az = authorizeCluster(this.db, t.user, t.cid, t.need === 'edit' ? 'exec' : null, { ns: t.ns, tgt: `pod/${t.pod}`, protectedNs: this.config.protectedNs });
    if (!az.ok) t.ws.close(4403, 'forbidden');
  }

  private send(c: Client, msg: unknown): void {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(msg));
  }

  /** 세션이 아직 유효한가 (폐기·만료·비활성·tmp 전환 모두 포함) */
  private sessionOk(c: { user: SessionUser; idHash: string }): boolean {
    const r = this.db.prepare('SELECT u.role, u.enabled, u.tmp FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ? AND s.expires_at > ?')
      .get(c.idHash, Date.now()) as { role: 'admin' | 'user'; enabled: number; tmp: number } | undefined;
    if (!r || !r.enabled || r.tmp) return false;
    c.user = { ...c.user, role: r.role };
    return true;
  }

  private dropAll(c: Client): void { for (const s of c.subs.values()) { s.off(); s.release(); } c.subs.clear(); }

  private async onMessage(c: Client, raw: string): Promise<void> {
    let m: any;
    try { m = JSON.parse(raw); } catch { return this.send(c, { t: 'err', error: 'bad_json' }); }
    if (!m || typeof m.op !== 'string') return this.send(c, { t: 'err', error: 'bad_msg' });
    if (!this.sessionOk(c)) { this.send(c, { t: 'session-expired' }); c.ws.close(4401, 'session'); return; }
    const cid = String(m.cid ?? ''), kind = String(m.kind ?? ''), ns = typeof m.ns === 'string' && m.ns ? m.ns : 'all';
    const key = `${cid}|${kind}|${ns}`;
    if (m.op === 'unsub') {
      const s = c.subs.get(key);
      if (s) { s.off(); s.release(); c.subs.delete(key); }
      return;
    }
    if (m.op !== 'sub' && m.op !== 'snap') return this.send(c, { t: 'err', error: 'unknown_op', op: m.op });
    // sub 마다 grant 를 다시 확인한다 (권한이 바뀐 뒤에도 남은 연결로 읽지 못하게)
    const a = authorizeCluster(this.db, c.user, cid, null, { protectedNs: this.config.protectedNs });
    if (!a.ok) return this.send(c, { t: 'err', op: m.op, cid, kind, ns, status: a.status, error: a.error });
    if (!isKind(kind)) return this.send(c, { t: 'err', op: m.op, cid, kind, ns, status: 404, error: 'unknown_kind' });
    if (m.op === 'sub' && !c.subs.has(key) && c.subs.size >= MAX_SUBS) return this.send(c, { t: 'err', op: 'sub', cid, kind, ns, status: 429, error: 'too_many_subs' });
    const rt = this.registry.runtime(cid);
    if (!rt) return this.send(c, { t: 'err', op: m.op, cid, kind, ns, status: 502, error: 'cluster_unavailable' });
    if (m.op === 'sub' && c.subs.has(key)) return;

    const { lw, release } = rt.store.acquire(kind);
    const state = await lw.whenSettled();
    if (c.ws.readyState !== c.ws.OPEN || !this.sessionOk(c) || (m.op === 'sub' && c.subs.has(key))) { release(); return; }
    // snap 과 리스너 등록 사이에 await 가 없어 이벤트 누락이 없다.
    this.send(c, { t: 'snap', cid, kind, ns, state, scope: lw.scope, rows: state === 'ready' ? lw.snapshot(ns) : [] });
    if (m.op === 'snap') { release(); return; }
    const off = lw.on((e: LwEvent) => {
      if (e.type === 'state') return this.send(c, { t: 'state', cid, kind, state: e.state });
      if (lw.kind.namespaced && ns !== 'all' && e.row.ns !== ns) return;
      this.send(c, e.type === 'up' ? { t: 'up', cid, kind, row: e.row } : { t: 'del', cid, kind, row: { uid: e.row.uid, ns: e.row.ns, name: e.row.name } });
    });
    c.subs.set(key, { cid, kind, ns, off, release });
  }

  private pushCluster(cid: string): void {
    const row = this.registry.row(cid);
    if (!row) return;
    for (const c of this.clients) {
      const g = grantOf(this.db, c.user, cid);
      if (g) this.send(c, { t: 'cluster', cluster: this.registry.view(row, effectiveLevel(g, row.ro)!) });
    }
  }

  /** 사용자의 구독을 grant 기준으로 다시 검사해 권한 없는 것은 끊는다. */
  recheckUser(userId: string): void {
    for (const c of this.clients) if (c.user.id === userId) this.recheck(c);
    for (const t of this.streams) if (t.user.id === userId) this.recheckStream(t);
  }
  recheckAll(): void { for (const c of this.clients) this.recheck(c); for (const t of this.streams) this.recheckStream(t); }
  private recheck(c: Client): void {
    if (!this.sessionOk(c)) { this.send(c, { t: 'session-expired' }); c.ws.close(4401, 'session'); return; }
    for (const [k, s] of [...c.subs]) {
      const a = authorizeCluster(this.db, c.user, s.cid, null, { protectedNs: this.config.protectedNs });
      if (!a.ok) { s.off(); s.release(); c.subs.delete(k); this.send(c, { t: 'err', op: 'sub', cid: s.cid, kind: s.kind, ns: s.ns, status: a.status, error: a.error }); }
    }
  }

  /** 알림함 푸시: build 가 null 이 아닌 값을 돌려준 사용자에게만 {t:'inbox', n} 을 보낸다. */
  pushInbox(build: (user: SessionUser) => unknown): void {
    for (const c of this.clients) { const n = build(c.user); if (n) this.send(c, { t: 'inbox', n }); }
  }

  /** 사용자 연결을 모두 끊는다 (비밀번호 초기화·사용 중지·삭제). */
  kickUser(userId: string): void {
    for (const c of this.clients) if (c.user.id === userId) { this.send(c, { t: 'session-expired' }); c.ws.close(4401, 'session'); }
    for (const t of this.streams) if (t.user.id === userId) t.ws.close(4401, 'session');
  }

  close(): void {
    clearInterval(this.ping);
    for (const c of this.clients) { this.dropAll(c); c.ws.terminate(); }
    this.clients.clear();
    for (const t of this.streams) t.ws.terminate();
    this.streams.clear();
    this.wss.close(); this.streamWss.close();
  }
}
