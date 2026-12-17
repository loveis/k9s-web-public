// 감사 로그 조회: 필터(cat·u·cl·from·to·bad·q) + id 커서 페이지 + 기간 통계 + 단건 상세 (읽기 전용)
import type { Db } from '../db/db.ts';
import { AACT, actsOf, audCat, audLbl } from '../../../shared/audit-acts.js';

export interface AuditFilter { cat?: string; u?: string; cl?: string; from?: number; to?: number; bad?: boolean; q?: string }
export interface AuditItem { id: number; t: number; u: string; act: string; tgt: string; ns: string; cl: string; res: 'ok' | 'deny' | 'fail'; msg: string; ip: string }
export interface AuditStats { events: number; loginFail: number; deny: number; resChange: number; admin: number }

export const AUDIT_PAGE_DEFAULT = 100;
export const AUDIT_PAGE_MAX = 500;

const esc = (s: string): string => s.replace(/[\\%_]/g, (c) => '\\' + c);
const marks = (n: number): string => Array(n).fill('?').join(',');

/** WHERE 절 + 바인딩. 필터 값은 모두 바인딩이고 SQL 에 문자열로 넣지 않는다. */
export function buildWhere(f: AuditFilter, extra?: { before?: number }): { sql: string; args: (string | number)[] } {
  const w: string[] = [], args: (string | number)[] = [];
  if (f.cat) {
    if (f.cat === 'access') { // 표에 없는 act 도 access 로 본다 (디자인 audCat)
      const others = Object.keys(AACT).filter((a) => audCat(a) !== 'access');
      w.push(`act NOT IN (${marks(others.length)})`); args.push(...others);
    } else {
      const acts = actsOf(f.cat);
      if (!acts.length) w.push('0'); else { w.push(`act IN (${marks(acts.length)})`); args.push(...acts); }
    }
  }
  if (f.u) { w.push('u = ?'); args.push(f.u); }
  if (f.cl) { w.push('cl = ?'); args.push(f.cl); }
  if (f.from !== undefined) { w.push('t >= ?'); args.push(f.from); }
  if (f.to !== undefined) { w.push('t <= ?'); args.push(f.to); }
  if (f.bad) w.push("res != 'ok'");
  const q = f.q?.trim().toLowerCase();
  if (q) {
    const like = `%${esc(q)}%`;
    const byLabel = Object.keys(AACT).filter((a) => audLbl(a).toLowerCase().includes(q));
    const cols = ['u', 'act', 'tgt', 'ns', 'cl', 'msg', 'ip'].map((c) => `lower(${c}) LIKE ? ESCAPE '\\'`);
    args.push(...cols.map(() => like));
    w.push(`(${cols.join(' OR ')}${byLabel.length ? ` OR act IN (${marks(byLabel.length)})` : ''})`);
    args.push(...byLabel);
  }
  if (extra?.before !== undefined) { w.push('id < ?'); args.push(extra.before); }
  return { sql: w.length ? 'WHERE ' + w.join(' AND ') : '', args };
}

const COLS = 'id, t, u, act, tgt, ns, cl, res, msg, ip';

export function queryAudit(db: Db, f: AuditFilter, o: { limit?: number; cursor?: number } = {}): { items: AuditItem[]; next: number | null; total: number } {
  const limit = Math.min(Math.max(o.limit ?? AUDIT_PAGE_DEFAULT, 1), AUDIT_PAGE_MAX);
  const { sql, args } = buildWhere(f, o.cursor === undefined ? undefined : { before: o.cursor });
  const items = db.prepare(`SELECT ${COLS} FROM audit ${sql} ORDER BY id DESC LIMIT ?`).all(...args, limit + 1) as AuditItem[];
  const more = items.length > limit;
  if (more) items.pop();
  const base = buildWhere(f);
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM audit ${base.sql}`).get(...base.args) as { n: number }).n;
  return { items, next: more ? items[items.length - 1]!.id : null, total };
}

/** 기간(from·to)만 적용한 KPI 숫자 (디자인 admAudit 의 kpi 5개) */
export function auditStats(db: Db, f: Pick<AuditFilter, 'from' | 'to'>): AuditStats {
  const { sql, args } = buildWhere(f);
  const resActs = actsOf('res'), adminActs = actsOf('admin');
  const r = db.prepare(`SELECT COUNT(*) AS events,
      COALESCE(SUM(act IN ('login-fail','locked')),0) AS loginFail,
      COALESCE(SUM(res = 'deny'),0) AS deny,
      COALESCE(SUM(act IN (${marks(resActs.length)}) AND res = 'ok'),0) AS resChange,
      COALESCE(SUM(act IN (${marks(adminActs.length)})),0) AS admin
    FROM audit ${sql}`).get(...resActs, ...adminActs, ...args) as AuditStats;
  return r;
}

export interface AuditDetail extends AuditItem { time: string; cat: string; label: string; reqId: string; detail: unknown }

export function getAudit(db: Db, id: number): AuditDetail | null {
  const r = db.prepare('SELECT id, t, u, act, tgt, ns, cl, res, msg, ip, req_id AS reqId, detail FROM audit WHERE id = ?').get(id) as (AuditItem & { reqId: string; detail: string | null }) | undefined;
  if (!r) return null;
  let detail: unknown = null;
  if (r.detail) { try { detail = JSON.parse(r.detail); } catch { detail = r.detail; } }
  return { ...r, time: new Date(r.t).toISOString(), cat: audCat(r.act), label: audLbl(r.act), detail };
}

/** CSV 용: 같은 필터로 id 내림차순 배치 순회 (한 번에 메모리에 올리지 않는다) */
export function* iterateAudit(db: Db, f: AuditFilter, batch = 500): Generator<AuditItem[]> {
  let cursor: number | undefined;
  for (;;) {
    const { sql, args } = buildWhere(f, cursor === undefined ? undefined : { before: cursor });
    const rows = db.prepare(`SELECT ${COLS} FROM audit ${sql} ORDER BY id DESC LIMIT ?`).all(...args, batch) as AuditItem[];
    if (!rows.length) return;
    yield rows;
    if (rows.length < batch) return;
    cursor = rows[rows.length - 1]!.id;
  }
}
