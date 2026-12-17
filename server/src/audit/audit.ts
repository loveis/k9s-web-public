// 감사 로그 기록기 (INSERT 전용 — 수정·삭제 경로는 만들지 않는다)
import type { Db } from '../db/db.ts';

export interface AuditEntry {
  act: string;
  u?: string;
  tgt?: string;
  ns?: string;
  cl?: string;
  res?: 'ok' | 'deny' | 'fail';
  msg?: string;
  ip?: string;
  reqId?: string;
  detail?: unknown;
}

export const auditCounter = { writes: 0 };

/** 기록된 감사 행 (INSERT 직후 리스너에 전달) */
export interface AuditRecord { id: number; t: number; u: string; act: string; tgt: string; ns: string; cl: string; res: 'ok' | 'deny' | 'fail'; msg: string; ip: string; detail?: unknown }
type AuditListener = (rec: AuditRecord, db: Db) => void;
const listeners = new Set<AuditListener>();

/** 감사 행이 기록될 때마다 부른다 (알림 엔진용). 해제 함수를 반환한다. 리스너 오류는 감사 기록에 영향을 주지 않는다. */
export function onAudit(fn: AuditListener): () => void { listeners.add(fn); return () => listeners.delete(fn); }

export function writeAudit(db: Db, e: AuditEntry, now: number = Date.now()): void {
  const info = db.prepare(
    'INSERT INTO audit (t, u, act, tgt, ns, cl, res, msg, ip, req_id, detail) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
  ).run(now, e.u ?? '', e.act, e.tgt ?? '', e.ns ?? '', e.cl ?? '', e.res ?? 'ok', e.msg ?? '', e.ip ?? '', e.reqId ?? '',
    e.detail === undefined ? null : JSON.stringify(e.detail));
  auditCounter.writes++;
  if (listeners.size) {
    const rec: AuditRecord = { id: Number(info.lastInsertRowid), t: now, u: e.u ?? '', act: e.act, tgt: e.tgt ?? '', ns: e.ns ?? '', cl: e.cl ?? '', res: e.res ?? 'ok', msg: e.msg ?? '', ip: e.ip ?? '', detail: e.detail };
    for (const fn of listeners) { try { fn(rec, db); } catch { /* 리스너 오류는 감사 기록에 영향을 주지 않는다 */ } }
  }
}
