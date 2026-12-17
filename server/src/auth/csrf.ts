// 변경 요청의 CSRF 검사 (Origin 일치 + X-K9s-Req: 1 헤더)
import type { IncomingMessage } from 'node:http';
import { CSRF_HEADER } from '../constants.ts';

export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** publicOrigin 이 있으면 Origin 이 그것과 같아야 하고, 없으면(개발) 요청 Host 와 같아야 한다. */
export function checkCsrf(req: IncomingMessage, publicOrigin: string | null): boolean {
  return req.headers[CSRF_HEADER] === '1' && checkOrigin(req, publicOrigin);
}

/** Origin 헤더만 검사한다 (WebSocket 업그레이드는 커스텀 헤더를 못 붙이므로 이것만 쓴다). */
export function checkOrigin(req: IncomingMessage, publicOrigin: string | null): boolean {
  const origin = req.headers.origin;
  if (typeof origin !== 'string') return false;
  if (publicOrigin) return origin === publicOrigin;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}
