// API 핸들러 공통: 응답/본문 도우미와 요청 컨텍스트 타입
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Config } from '../config.ts';
import type { Db } from '../db/db.ts';
import type { Secretbox } from '../crypto/secretbox.ts';
import type { Authed } from '../auth/guard.ts';
import type { ClusterRegistry } from '../clusters/registry.ts';
import type { WsHub } from '../ws/hub.ts';
import { writeAudit, type AuditEntry } from '../audit/audit.ts';

export type Obj = Record<string, unknown>;

export function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', ...headers });
  res.end(JSON.stringify(body));
}

export async function readJson(req: IncomingMessage, maxBytes = 65_536): Promise<Obj | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > maxBytes) return null;
    chunks.push(c as Buffer);
  }
  try {
    const v: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
  } catch { return null; }
}

export interface ApiCtx {
  req: IncomingMessage; res: ServerResponse;
  db: Db; box: Secretbox; config: Config; registry: ClusterRegistry; hub: WsHub | null;
  auth: Authed; ip: string; reqId: string; method: string; path: string; url: URL;
  /** 본문 JSON (kubeconfig 때문에 256KB 까지) */
  body(): Promise<Obj | null>;
}

export const sendErr = (c: ApiCtx, status: number, error: string, message?: string, extra: Obj = {}): void =>
  send(c.res, status, { error, ...(message ? { message } : {}), ...extra });

/** 감사 기록 단축 (사용자·IP·요청 id 를 채운다) */
export function audit(c: ApiCtx, e: AuditEntry): void {
  writeAudit(c.db, { u: c.auth.user.id, ip: c.ip, reqId: c.reqId, ...e });
}

/** 관리자가 아니면 403 을 보내고 false. */
export function requireAdmin(c: ApiCtx): boolean {
  if (c.auth.user.role === 'admin') return true;
  sendErr(c, 403, 'forbidden', '관리자만 사용할 수 있습니다.');
  return false;
}
