// 정적 web/ 서빙과 보안 헤더 (CSP: 인라인 스크립트는 해시로만 허용, Referrer-Policy)
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

export const WEB_ROOT = normalize(fileURLToPath(new URL('../../../web', import.meta.url)));
/** 서버 발송과 웹 미리보기가 함께 쓰는 순수 모듈(shared/*.js)은 /shared/ 아래로 읽기 전용 서빙한다 */
export const SHARED_ROOT = normalize(fileURLToPath(new URL('../../../shared', import.meta.url)));

/** index.html 의 인라인 <script> 본문을 sha256 으로 해시해 CSP 에 넣는다 (테마 선적용 스크립트). */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) out.push(`'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`);
  return out;
}

export function buildCsp(hashes: string[]): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(' ')}`.trim(),
    "style-src 'self'",
    "style-src-attr 'unsafe-inline'", // 디자인의 진행 막대 폭 등 style 속성. <style> 요소와 스크립트에는 unsafe-inline 을 허용하지 않는다.
    "img-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ');
}

export const SECURITY_HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' } as const;

export interface StaticServer { handle(req: IncomingMessage, res: ServerResponse, path: string): boolean }

/** fixture 모드이면 index.html 머리에 표시를 넣어 화면이 가짜 데이터를 불러오게 한다 (요청을 실패시켜 알아내지 않는다). */
export const FIXTURE_META = '<meta name="k9sweb-fixture" content="1">';

export function createStatic(root = WEB_ROOT, opts: { fixture?: boolean } = {}): StaticServer {
  let csp: string | null = null;
  const cspHeader = (): string => {
    if (csp) return csp;
    let hashes: string[] = [];
    try { hashes = inlineScriptHashes(readFileSync(join(root, 'index.html'), 'utf8')); } catch { /* web/ 가 없으면 빈 CSP 로 둔다 */ }
    return (csp = buildCsp(hashes));
  };
  return {
    handle(req, res, path) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return false;
      let rel: string;
      try { rel = decodeURIComponent(path); } catch { return false; }
      if (rel.includes('\0') || rel.includes('\\')) return false;
      if (rel === '/') rel = '/index.html';
      const shared = root === WEB_ROOT && rel.startsWith('/shared/');
      const base = shared ? SHARED_ROOT : root; // 점 파일 검사는 서빙 루트 안쪽 경로만 본다 (루트 자체가 .claude 같은 점 폴더 밑이어도 동작)
      const file = shared ? normalize(join(SHARED_ROOT, rel.slice(8))) : normalize(join(root, rel));
      if (!file.startsWith(base + sep) || file.slice(base.length + 1).split(sep).some((p) => p.startsWith('.'))) return false;
      const type = MIME[extname(file)];
      if (!type) return false;
      let body: Buffer;
      try { if (!statSync(file).isFile()) return false; body = readFileSync(file); } catch { return false; }
      if (opts.fixture && file === join(root, 'index.html')) body = Buffer.from(body.toString('utf8').replace('<head>', '<head>' + FIXTURE_META));
      res.writeHead(200, { 'content-type': type, 'content-length': body.length, 'cache-control': 'no-cache', 'content-security-policy': cspHeader(), ...SECURITY_HEADERS });
      res.end(req.method === 'HEAD' ? undefined : body);
      return true;
    },
  };
}
