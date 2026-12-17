// 정적 파일 서빙 단위 테스트 (CSP 해시, Referrer-Policy, 경로 탈출 차단)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCsp, createStatic, inlineScriptHashes, WEB_ROOT } from '../../server/src/api/static.ts';

const INLINE = "document.documentElement.dataset.theme='light'";

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'k9sweb-static-'));
  mkdirSync(join(dir, 'js'));
  writeFileSync(join(dir, 'index.html'), `<!DOCTYPE html><script>${INLINE}</script><script type="module" src="js/main.js"></script>`);
  writeFileSync(join(dir, 'js/main.js'), 'export {};');
  writeFileSync(join(dir, '.secret.js'), 'x');
  const web = createStatic(dir);
  const server = createServer((req, res) => { if (!web.handle(req, res, (req.url ?? '/').split('?')[0]!)) { res.statusCode = 404; res.end(); } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, close: () => { server.close(); server.closeAllConnections(); rmSync(dir, { recursive: true, force: true }); } };
}

test('index.html 은 CSP(인라인 스크립트 해시)와 Referrer-Policy 와 함께 나가고 script-src 에 unsafe-inline 이 없다', async () => {
  const s = await setup();
  try {
    const r = await fetch(s.origin + '/');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('referrer-policy'), 'same-origin');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    const csp = r.headers.get('content-security-policy')!;
    const hash = `'sha256-${createHash('sha256').update(INLINE).digest('base64')}'`;
    assert.ok(csp.includes(hash), csp);
    const scriptSrc = csp.split('; ').find((d) => d.startsWith('script-src '))!;
    assert.ok(!scriptSrc.includes('unsafe-inline') && !scriptSrc.includes('unsafe-eval'));
    assert.ok(!csp.split('; ').find((d) => d.startsWith('style-src '))!.includes('unsafe-inline'));
    assert.ok(csp.includes("default-src 'self'") && csp.includes("connect-src 'self'"));
    assert.equal((await fetch(s.origin + '/js/main.js')).headers.get('content-type'), 'text/javascript; charset=utf-8');
  } finally { s.close(); }
});

test('경로 탈출·점 파일·알 수 없는 확장자는 404', async () => {
  const s = await setup();
  try {
    for (const p of ['/.secret.js', '/%2e%2e/package.json', '/js/../../package.json', '/js/%00', '/nope.js', '/index.html.bak']) {
      const r = await fetch(s.origin + p);
      assert.equal(r.status, 404, p);
    }
  } finally { s.close(); }
});

test('실제 web/index.html 의 인라인 스크립트는 하나(테마)이고 해시가 CSP 에 들어간다', async () => {
  const { readFileSync } = await import('node:fs');
  const hashes = inlineScriptHashes(readFileSync(join(WEB_ROOT, 'index.html'), 'utf8'));
  assert.equal(hashes.length, 1);
  assert.ok(buildCsp(hashes).includes(hashes[0]!));
});
