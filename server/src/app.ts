// HTTP 요청 라우터 (ops 엔드포인트 + 인증 API). 프레임워크 없이 node:http 만 사용한다.
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import type { Config } from './config.ts';
import type { Db } from './db/db.ts';
import type { Secretbox } from './crypto/secretbox.ts';
import { checkPasswordPolicy, verifyPassword } from './crypto/password.ts';
import { writeAudit } from './audit/audit.ts';
import { checkCsrf, SAFE_METHODS } from './auth/csrf.ts';
import { allowedWhileTmp, authenticate, mustChangePassword, type Authed } from './auth/guard.ts';
import { login } from './auth/login.ts';
import { setPassword } from './auth/password-service.ts';
import { TokenBuckets } from './auth/ratelimit.ts';
import { clearCookie, revokeSession, sessionCookie } from './auth/session.ts';
import { countHttp, readiness } from './api/health.ts';
import { routeLabel } from './api/routes.ts';
import { log } from './log.ts';
import { readJson, send, type ApiCtx } from './api/http.ts';
import { handleClusters } from './api/clusters.ts';
import { handleUsers } from './api/users.ts';
import { handleResources } from './api/resources.ts';
import { handleMutations } from './api/mutations.ts';
import { handlePf } from './api/pf.ts';
import { handleAudit } from './api/audit.ts';
import { createStatic } from './api/static.ts';
import { createFixtureRoute } from './api/fixture.ts';
import { ClusterRegistry } from './clusters/registry.ts';
import type { WsHub } from './ws/hub.ts';

export interface AppDeps { db: Db; box: Secretbox; config: Config; registry?: ClusterRegistry; hub?: WsHub | null; buckets?: TokenBuckets; /** 추가 API 핸들러 (알림 설정·알림함 등). true 를 돌려주면 처리된 것 */ handlers?: ((c: ApiCtx) => Promise<boolean>)[] }

export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    const last = (Array.isArray(xff) ? xff.join(',') : xff)?.split(',').pop()?.trim();
    if (last) return last;
  }
  return req.socket.remoteAddress ?? '';
}

export function createApp(deps: AppDeps): RequestListener {
  const { db, box, config } = deps;
  const registry = deps.registry ?? new ClusterRegistry(db, box);
  const hub = deps.hub ?? null;
  const buckets = deps.buckets ?? new TokenBuckets();
  const fixtureOn = config.fixture && config.nodeEnv !== 'production';
  const web = createStatic(undefined, { fixture: fixtureOn });
  const fixtureRoute = createFixtureRoute(fixtureOn);
  const pwBuckets = new TokenBuckets(5, 1 / 12); // 비밀번호 변경: 사용자별, 현재 비밀번호 대입 방지

  async function handle(req: IncomingMessage, res: ServerResponse, ctx: { reqId: string; route: string; user: string }): Promise<void> {
    const method = req.method ?? 'GET';
    const path = (req.url ?? '/').split('?')[0]!;
    const ip = clientIp(req, config.trustProxy);
    ctx.route = path;

    if (method === 'GET' && path === '/healthz') return send(res, 200, { ok: true });
    if (method === 'GET' && path === '/readyz') {
      const r = readiness(db, box);
      return send(res, r.ready ? 200 : 503, r);
    }
    if (!path.startsWith('/api/')) {
      if (web.handle(req, res, path)) return;
      return send(res, 404, { error: 'not_found' });
    }

    if (fixtureRoute?.(req, res, path)) return;

    if (!SAFE_METHODS.has(method) && !checkCsrf(req, config.publicOrigin)) return send(res, 403, { error: 'csrf' });

    if (method === 'POST' && path === '/api/auth/login') {
      if (!buckets.take(ip)) return send(res, 429, { error: 'rate_limited', message: '시도가 너무 많습니다. 잠시 후 다시 시도하세요.' }, { 'retry-after': '10' });
      const body = await readJson(req);
      if (!body) return send(res, 400, { error: 'bad_json' });
      const id = typeof body.id === 'string' ? body.id : '', pw = typeof body.pw === 'string' ? body.pw : '';
      const r = await login(db, { id, pw, keep: body.keep === true, ip, ua: String(req.headers['user-agent'] ?? ''), reqId: ctx.reqId });
      if (!r.ok) return send(res, r.status, { error: r.error, message: r.message, left: r.left }, r.retryAfter ? { 'retry-after': String(r.retryAfter) } : {});
      ctx.user = id.trim();
      return send(res, 200, { ok: true, tmp: r.tmp }, { 'set-cookie': sessionCookie(r.token, { keep: body.keep === true, secure: config.secureCookie }) });
    }

    const a: Authed | null = authenticate(db, req, config.secureCookie);
    if (!a) return send(res, 401, { error: 'unauthenticated' });
    ctx.user = a.user.id;
    if (mustChangePassword(a.user) && !allowedWhileTmp(method, path)) {
      return send(res, 409, { error: 'must_change_password', message: '임시 비밀번호를 쓰고 있습니다. 비밀번호를 먼저 바꾸세요.' });
    }

    if (method === 'GET' && path === '/api/me') {
      const u = a.user;
      const grants: Record<string, string> = {};
      for (const g of db.prepare('SELECT cluster_id, level FROM grants WHERE user_id = ?').all(u.id) as { cluster_id: string; level: string }[]) grants[g.cluster_id] = g.level;
      return send(res, 200, { id: u.id, name: u.name, email: u.email, role: u.role, tmp: !!u.tmp, mute: JSON.parse(u.mute), grants, protectedNs: config.protectedNs, pwAt: u.pw_at, lastLoginAt: u.last_login_at, prevLoginAt: u.prev_login_at });
    }

    if (method === 'POST' && path === '/api/auth/logout') {
      revokeSession(db, a.idHash);
      writeAudit(db, { act: 'logout', u: a.user.id, ip, reqId: ctx.reqId });
      return send(res, 200, { ok: true }, { 'set-cookie': clearCookie(config.secureCookie) });
    }

    if (method === 'POST' && path === '/api/me/password') {
      if (!pwBuckets.take(a.user.id)) return send(res, 429, { error: 'rate_limited', message: '시도가 너무 많습니다. 잠시 후 다시 시도하세요.' }, { 'retry-after': '12' });
      const body = await readJson(req);
      const cur = typeof body?.cur === 'string' ? body.cur : '', next = typeof body?.next === 'string' ? body.next : '';
      if (!body || !cur || !next) return send(res, 400, { error: 'missing_fields' });
      const row = db.prepare('SELECT pw_hash FROM users WHERE id = ?').get(a.user.id) as { pw_hash: string };
      if (!(await verifyPassword(cur, row.pw_hash))) {
        writeAudit(db, { act: 'password', u: a.user.id, res: 'fail', msg: '현재 비밀번호 틀림', ip, reqId: ctx.reqId });
        return send(res, 400, { error: 'invalid_current', message: '현재 비밀번호가 맞지 않습니다.' });
      }
      const rules = checkPasswordPolicy(next, cur);
      if (!rules.every((r) => r.ok)) return send(res, 400, { error: 'weak_password', rules });
      await setPassword(db, a.user.id, next, { tmp: false, keepHash: a.idHash });
      writeAudit(db, { act: 'password', u: a.user.id, ip, reqId: ctx.reqId });
      return send(res, 200, { ok: true });
    }

    const actx: ApiCtx = {
      req, res, db, box, config, registry, hub, auth: a, ip, reqId: ctx.reqId, method, path, url: new URL(req.url ?? '/', 'http://x'),
      body: () => readJson(req, 262_144),
    };
    for (const h of [handleClusters, handleUsers, handleResources, handleMutations, handlePf, handleAudit, ...(deps.handlers ?? [])]) if (await h(actx)) return;

    return send(res, 404, { error: 'not_found' });
  }

  return (req, res) => {
    const t0 = Date.now();
    const ctx = { reqId: randomUUID().slice(0, 8), route: '', user: '' };
    handle(req, res, ctx).catch((e: unknown) => {
      log('error', 'unhandled', { req_id: ctx.reqId, err: e instanceof Error ? e.message : String(e) });
      if (!res.headersSent) send(res, 500, { error: 'internal' });
      else res.end();
    }).finally(() => {
      const route = routeLabel(ctx.route);
      countHttp(route, res.statusCode);
      if (route !== '/healthz' && route !== '/readyz') {
        log('info', 'req', { req_id: ctx.reqId, user: ctx.user, route, method: req.method, status: res.statusCode, ms: Date.now() - t0 });
      }
    });
  };
}
