// 알림함 저장소: notifications 행 읽기·쓰기, 300건 상한, 읽음 표시, 목록 필터, 화면용 모양
import type { Db } from '../db/db.ts';
import { INBOX_MAX } from '../../../shared/rules.js';
import type { Notification } from './types.ts';

interface Raw {
  id: number; t: number; first_t: number; rule: string; sev: Notification['sev']; cl: string; tgt: string; ns: string; title: string; body: string;
  actor: string; state: 'firing' | 'resolved'; resolved_t: number | null; cnt: number; sent_to: string; dedup_key: string; last_sent_t: number | null;
}

export const toNotif = (r: Raw): Notification => ({
  id: r.id, t: r.t, firstT: r.first_t, rule: r.rule, sev: r.sev, cl: r.cl, tgt: r.tgt, ns: r.ns, title: r.title, body: r.body, actor: r.actor,
  state: r.state, resolvedT: r.resolved_t, cnt: r.cnt, sentTo: JSON.parse(r.sent_to) as string[], dedupKey: r.dedup_key, lastSentT: r.last_sent_t,
});

export const getNotif = (db: Db, id: number): Notification | null => {
  const r = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) as Raw | undefined;
  return r ? toNotif(r) : null;
};

export const firingOf = (db: Db, rule: string, cl: string): Notification[] =>
  (db.prepare("SELECT * FROM notifications WHERE rule = ? AND cl = ? AND state = 'firing'").all(rule, cl) as Raw[]).map(toNotif);

export const firingByKey = (db: Db, key: string): Notification | null => {
  const r = db.prepare("SELECT * FROM notifications WHERE dedup_key = ? AND state = 'firing' ORDER BY t DESC LIMIT 1").get(key) as Raw | undefined;
  return r ? toNotif(r) : null;
};

export function insertNotif(db: Db, n: Omit<Notification, 'id'>): Notification {
  const info = db.prepare(
    'INSERT INTO notifications (t,first_t,rule,sev,cl,tgt,ns,title,body,actor,state,resolved_t,cnt,sent_to,dedup_key,last_sent_t) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(n.t, n.firstT, n.rule, n.sev, n.cl, n.tgt, n.ns, n.title, n.body, n.actor, n.state, n.resolvedT, n.cnt, JSON.stringify(n.sentTo), n.dedupKey, n.lastSentT);
  capInbox(db);
  return { ...n, id: Number(info.lastInsertRowid) };
}

type Patch = Partial<Pick<Notification, 't' | 'body' | 'cnt' | 'sentTo' | 'lastSentT' | 'state' | 'resolvedT' | 'sev'>>;
const COLS: Record<keyof Patch, string> = { t: 't', body: 'body', cnt: 'cnt', sentTo: 'sent_to', lastSentT: 'last_sent_t', state: 'state', resolvedT: 'resolved_t', sev: 'sev' };

export function updateNotif(db: Db, id: number, patch: Patch): Notification | null {
  const keys = Object.keys(patch) as (keyof Patch)[];
  if (keys.length) {
    const vals = keys.map((k) => (k === 'sentTo' ? JSON.stringify(patch[k]) : patch[k]));
    db.prepare(`UPDATE notifications SET ${keys.map((k) => `${COLS[k]} = ?`).join(', ')} WHERE id = ?`).run(...(vals as (string | number | null)[]), id);
  }
  return getNotif(db, id);
}

/** 전체 300건 상한. 해결된 것부터, 오래된 것부터 지운다 (활성 알림은 마지막까지 남긴다). */
export function capInbox(db: Db, max: number = INBOX_MAX): number {
  const n = (db.prepare('SELECT COUNT(*) AS n FROM notifications').get() as { n: number }).n;
  if (n <= max) return 0;
  return db.prepare("DELETE FROM notifications WHERE id IN (SELECT id FROM notifications ORDER BY (state = 'firing'), t ASC, id ASC LIMIT ?)").run(n - max).changes;
}

export const clearReads = (db: Db, id: number): void => { db.prepare('DELETE FROM notification_reads WHERE notification_id = ?').run(id); };

export const readSet = (db: Db, userId: string): Set<number> =>
  new Set((db.prepare('SELECT notification_id AS id FROM notification_reads WHERE user_id = ?').all(userId) as { id: number }[]).map((r) => r.id));

export const markRead = (db: Db, id: number, userId: string): void => { db.prepare('INSERT OR IGNORE INTO notification_reads (notification_id, user_id) VALUES (?, ?)').run(id, userId); };
export const markUnread = (db: Db, id: number, userId: string): void => { db.prepare('DELETE FROM notification_reads WHERE notification_id = ? AND user_id = ?').run(id, userId); };

/** 클라이언트가 보는 모양 (디자인 INB 항목: f=처음, u=작업자, st=상태, rt=해결 시각, ch=보낸 곳, rd=내가 읽음) */
export const view = (n: Notification, read: boolean): Record<string, unknown> => ({
  id: n.id, t: n.t, f: n.firstT, rule: n.rule, sev: n.sev, cl: n.cl, tgt: n.tgt, ns: n.ns, title: n.title, body: n.body, u: n.actor,
  st: n.state, rt: n.resolvedT, cnt: n.cnt, ch: n.sentTo, rd: read,
});

export interface InboxFilter { f?: 'all' | 'unread'; st?: string; sev?: string; q?: string; cl?: string; rule?: string }

/** 내가 볼 수 있는 알림만, 최신순. visible 은 makeVisibility(db) 에 사용자를 묶은 함수. */
export function listFor(db: Db, userId: string, visible: (n: Notification) => boolean, f: InboxFilter = {}): { items: Record<string, unknown>[]; unread: number } {
  const reads = readSet(db, userId);
  const rows = (db.prepare('SELECT * FROM notifications ORDER BY t DESC, id DESC LIMIT ?').all(INBOX_MAX) as Raw[]).map(toNotif).filter(visible);
  const unread = rows.filter((n) => !reads.has(n.id)).length;
  const q = f.q?.trim().toLowerCase();
  const items = rows
    .filter((n) => (!f.st || n.state === f.st) && (!f.sev || n.sev === f.sev) && (!f.cl || n.cl === f.cl) && (!f.rule || n.rule === f.rule) && (f.f !== 'unread' || !reads.has(n.id)))
    .filter((n) => !q || `${n.title} ${n.tgt} ${n.body} ${n.ns}`.toLowerCase().includes(q))
    .map((n) => view(n, reads.has(n.id)));
  return { items, unread };
}
