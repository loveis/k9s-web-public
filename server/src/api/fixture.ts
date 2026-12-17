// fixture 모드 전용: 디자인의 가상 데이터 모듈(tests/fixtures/design-data.js)을 화면에 내려 주는 라우트
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_HEADERS } from './static.ts';

export const FIXTURE_PATH = '/api/fixture/design-data.js';
export const FIXTURE_FILE = normalize(fileURLToPath(new URL('../../../tests/fixtures/design-data.js', import.meta.url)));

/** 인증 없이 제공되므로 K9SWEB_FIXTURE=1 이고 production 이 아닐 때만 등록한다. */
export function createFixtureRoute(enabled: boolean, file = FIXTURE_FILE): ((req: IncomingMessage, res: ServerResponse, path: string) => boolean) | null {
  if (!enabled) return null;
  return (req, res, path) => {
    if (req.method !== 'GET' || path !== FIXTURE_PATH) return false;
    let body: Buffer;
    try { body = readFileSync(file); } catch { return false; }
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-store', ...SECURITY_HEADERS });
    res.end(body);
    return true;
  };
}
