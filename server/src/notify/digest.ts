// 하루 요약 메일: 설정한 시각(서버 TZ)에 높음을 뺀 최근 24시간 알림을 하루 한 번만 보낸다 (digest_runs 로 중복 방지)
import type { EmItem } from '../../../shared/email-tpl.js';
import { emDigest } from '../../../shared/email-tpl.js';
import type { Db } from '../db/db.ts';
import { log } from '../log.ts';
import type { Channels } from './channels/index.ts';
import { loadChannel } from './channels/store.ts';
import type { Secretbox } from '../crypto/secretbox.ts';

export type DigestOutcome = 'sent' | 'not-yet' | 'already' | 'disabled' | 'empty' | 'failed';

/** 서버 TZ(환경변수 TZ) 기준 날짜 YYYY-MM-DD */
export const localDay = (t: number): string => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

interface Row { id: number; t: number; sev: 'mid' | 'low'; state: 'firing' | 'resolved'; title: string; body: string; cnt: number; cl: string; cname: string | null; cenv: string | null }

/** 최근 24시간의 높음 아닌 알림 (최신순) */
export function digestItems(db: Db, now: number): EmItem[] {
  const rows = db.prepare(`SELECT n.id, n.t, n.sev, n.state, n.title, n.body, n.cnt, n.cl, c.name AS cname, c.env AS cenv
    FROM notifications n LEFT JOIN clusters c ON c.id = n.cl WHERE n.sev <> 'high' AND n.t >= ? AND n.t <= ? ORDER BY n.t DESC`).all(now - 24 * 3600_000, now) as Row[];
  const items: EmItem[] = rows.map((r) => ({ sev: r.sev, t: r.t, title: r.title, body: r.body, cnt: r.cnt, state: r.state, cluster: r.cname ?? '', clusterEnv: r.cenv ?? '' }));
  return emDigest(items, now).filter((n) => now - n.t < 24 * 3600_000); // 디자인 emDigest 의 "없으면 최근 6건" 대체 규칙은 쓰지 않는다
}

/** 한 번 판단하고 보낸다. 오늘 이미 보냈거나 시각 전이면 보내지 않는다. */
export async function runDigestOnce(db: Db, box: Secretbox, ch: Channels, now = Date.now()): Promise<DigestOutcome> {
  const s = loadChannel(db, box, 'email');
  if (!s.on || !s.config.digest) return 'disabled';
  if (new Date(now).getHours() < Number(s.config.digestHour ?? 9)) return 'not-yet';
  const day = localDay(now);
  // 먼저 오늘 몫을 선점해 동시 실행이 두 번 보내지 못하게 한다. 실패하면 되돌려 다음 틱에 재시도한다.
  if (db.prepare('INSERT OR IGNORE INTO digest_runs (day, sent_at) VALUES (?, ?)').run(day, now).changes === 0) return 'already';
  const items = digestItems(db, now);
  if (!items.length) return 'empty';
  const r = await ch.sendDigest(items, now);
  if (!r.ok) {
    db.prepare('DELETE FROM digest_runs WHERE day = ?').run(day);
    log('warn', 'digest failed', { err: r.err });
    return 'failed';
  }
  return 'sent';
}

/** 1분마다 확인하는 스케줄러. 실패 뒤에는 15분 쉬었다가 다시 시도한다. 반환값은 중지 함수. */
export function startDigest(db: Db, box: Secretbox, ch: Channels, o: { tickMs?: number; backoffMs?: number } = {}): () => void {
  let pause = 0;
  const t = setInterval(() => {
    const now = Date.now();
    if (now < pause) return;
    runDigestOnce(db, box, ch, now).then((r) => { if (r === 'failed') pause = now + (o.backoffMs ?? 15 * 60_000); })
      .catch((e: unknown) => log('error', 'digest error', { err: e instanceof Error ? e.message : String(e) }));
  }, o.tickMs ?? 60_000);
  t.unref();
  return () => clearInterval(t);
}
