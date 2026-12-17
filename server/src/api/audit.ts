// 감사 조회 API (관리자 전용, 읽기 전용): 목록(필터·커서)·상세·CSV 스트리밍. 쓰기·삭제 라우트는 없다
import { csvHeader, csvRow } from '../audit/csv.ts';
import { auditStats, getAudit, iterateAudit, queryAudit, type AuditFilter } from '../audit/query.ts';
import { requireAdmin, send, sendErr, type ApiCtx } from './http.ts';

const num = (v: string | null): number | undefined => {
  if (v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

export function filterOf(url: URL): AuditFilter {
  const p = url.searchParams, f: AuditFilter = {};
  const s = (k: string): string | undefined => p.get(k) || undefined;
  Object.assign(f, { cat: s('cat'), u: s('u'), cl: s('cl'), q: s('q'), from: num(p.get('from')), to: num(p.get('to')), bad: p.get('bad') === '1' || p.get('bad') === 'true' });
  return f;
}

export async function handleAudit(c: ApiCtx): Promise<boolean> {
  const { method, path, db, res } = c;
  if (!path.startsWith('/api/audit')) return false;
  const one = /^\/api\/audit\/(\d{1,15})$/.exec(path);
  if (path !== '/api/audit' && path !== '/api/audit.csv' && !one) return false;
  if (method !== 'GET') { sendErr(c, 405, 'method_not_allowed'); return true; } // 쓰기·삭제 경로 없음
  if (!requireAdmin(c)) return true;

  if (one) {
    const d = getAudit(db, Number(one[1]));
    if (!d) sendErr(c, 404, 'not_found'); else send(res, 200, d);
    return true;
  }
  const f = filterOf(c.url);
  if (path === '/api/audit') {
    const cursor = num(c.url.searchParams.get('cursor'));
    const r = queryAudit(db, f, { limit: num(c.url.searchParams.get('limit')), cursor });
    send(res, 200, { ...r, ...(cursor === undefined ? { stats: auditStats(db, f) } : {}) });
    return true;
  }
  res.writeHead(200, {
    'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'content-disposition': `attachment; filename="k9sweb-audit-${new Date().toISOString().slice(0, 10)}.csv"`,
  });
  res.write(csvHeader());
  for (const rows of iterateAudit(db, f)) {
    if (!res.write(rows.map(csvRow).join(''))) await new Promise<void>((ok) => res.once('drain', ok));
    if (res.destroyed) return true;
  }
  res.end();
  return true;
}
