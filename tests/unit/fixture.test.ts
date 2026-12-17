// fixture 모드 전용 라우트와 index.html 표시가 꺼져 있을 때는 존재하지 않는지, 켜면 동작하는지 확인
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFixtureRoute, FIXTURE_PATH } from '../../server/src/api/fixture.ts';
import { createStatic, FIXTURE_META } from '../../server/src/api/static.ts';
import { assertFixtureSafe } from '../../server/src/config.ts';

test('fixture 가 꺼져 있으면 라우트 자체가 만들어지지 않는다', () => {
  assert.equal(createFixtureRoute(false), null);
});

test('fixture 가 켜지면 design-data.js 를 인증 없이 내려 준다', async () => {
  const route = createFixtureRoute(true)!;
  const server = createServer((req, res) => { if (!route(req, res, (req.url ?? '/').split('?')[0]!)) { res.statusCode = 404; res.end(); } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const ok = await fetch(origin + FIXTURE_PATH);
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('content-type') ?? '', /javascript/);
    assert.match(await ok.text(), /export function install\(/);
    assert.equal((await fetch(origin + FIXTURE_PATH + 'x')).status, 404);
  } finally { server.close(); server.closeAllConnections(); }
});

test('index.html 의 fixture 표시는 fixture 옵션이 있을 때만 들어간다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'k9sweb-fxmeta-'));
  writeFileSync(join(dir, 'index.html'), '<!DOCTYPE html><html><head><title>x</title></head><body></body></html>');
  const get = async (fixture: boolean) => {
    const web = createStatic(dir, { fixture });
    const server = createServer((req, res) => { if (!web.handle(req, res, '/')) { res.statusCode = 404; res.end(); } });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try { return await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)).text(); } finally { server.close(); server.closeAllConnections(); }
  };
  try {
    assert.ok((await get(true)).includes(FIXTURE_META));
    assert.ok(!(await get(false)).includes(FIXTURE_META));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('production 에서는 K9SWEB_FIXTURE 를 켜면 설정 단계에서 거부한다', () => {
  assert.throws(() => assertFixtureSafe({ NODE_ENV: 'production', K9SWEB_FIXTURE: '1' }), /K9SWEB_FIXTURE/);
});
