// 기본 web/ 루트가 /shared/*.js 를 읽기 전용으로 내려 주고 경로 탈출은 막는지 확인
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createStatic } from '../../server/src/api/static.ts';

test('/shared/email-tpl.js 는 200, 상위 경로 탈출·없는 파일은 404', async () => {
  const st = createStatic();
  const srv = createServer((req, res) => { if (!st.handle(req, res, new URL(req.url!, 'http://x').pathname)) { res.writeHead(404); res.end(); } });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const ok = await fetch(base + '/shared/email-tpl.js');
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('content-type')!, /javascript/);
    assert.match(await ok.text(), /emModel/);
    for (const p of ['/shared/../package.json', '/shared/%2e%2e/server/src/main.ts', '/shared/nope.js', '/shared/email-tpl.d.ts']) assert.equal((await fetch(base + p)).status, 404, p);
  } finally { srv.close(); }
});
