// 메트릭 라우트 라벨 단위 테스트 (알려진 라우트 표 밖은 전부 unmatched) + audit 테이블에 REPLACE/UPSERT 금지 검사
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../server/src/app.ts';
import { renderMetrics } from '../../server/src/api/health.ts';
import { routeLabel } from '../../server/src/api/routes.ts';
import { loadConfig } from '../../server/src/config.ts';
import { tempDb, testBox } from './helpers.ts';

test('routeLabel: 알려진 라우트는 템플릿, 나머지는 unmatched', () => {
  assert.equal(routeLabel('/api/auth/login'), '/api/auth/login');
  assert.equal(routeLabel('/api/clusters/abc_1'), '/api/clusters/:id');
  assert.equal(routeLabel('/api/clusters/test'), '/api/clusters/test');
  assert.equal(routeLabel('/api/clusters/abc/switch'), '/api/clusters/:id/:action');
  assert.equal(routeLabel('/api/users/kim/grants/c1'), '/api/users/:id/grants/:cid');
  assert.equal(routeLabel('/api/c/c1/r/pods/default/web-1'), '/api/c/:cid/r/:kind/:ns/:name');
  for (const p of ['/', '/index.html', '/api/', '/api/nope', '/api/clusters/a/b/c', '/api/x"}\ninjected 1\n#', '/healthz/', '/foo.z']) assert.equal(routeLabel(p), 'unmatched', p);
});

test('임의 경로를 많이 호출해도 /metrics 라벨은 고정 집합에 머문다', async () => {
  const t = tempDb();
  const server = createServer(createApp({ db: t.db, box: testBox(), config: loadConfig({}) }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (let i = 0; i < 30; i++) await fetch(`${origin}/api/rand-${i}/${i}`);
    await fetch(`${origin}/api/x%22%7D%0Ainjected`);
    await fetch(`${origin}/something${'z'}`);
    await fetch(`${origin}/healthz`);
    const routes = new Set([...renderMetrics().matchAll(/k9sweb_http_requests_total\{route="([^"]*)"/g)].map((m) => m[1]!));
    assert.ok(routes.has('unmatched') && routes.has('/healthz'));
    for (const r of routes) assert.ok(r === 'unmatched' || routeLabel(r) === r || /^\/api\/[a-z/:]+$/.test(r), r);
    assert.ok(![...routes].some((r) => /rand-|injected|something/.test(r)));
  } finally { server.close(); server.closeAllConnections(); t.cleanup(); }
});

test('서버 코드·마이그레이션에 audit 테이블 REPLACE/UPSERT 가 없다', () => {
  const files: string[] = [];
  const walk = (d: string): void => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|sql)$/.test(f)) files.push(p); } };
  walk(new URL('../../server/src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  assert.ok(files.length > 10);
  const bad = /(REPLACE\s+INTO\s+audit|INSERT\s+OR\s+REPLACE\s+INTO\s+audit|INTO\s+audit\b[^;]*ON\s+CONFLICT)/i;
  for (const f of files) assert.ok(!bad.test(readFileSync(f, 'utf8')), `${f} 에 audit REPLACE/UPSERT 사용`);
});
