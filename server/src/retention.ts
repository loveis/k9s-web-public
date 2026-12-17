// 감사 로그 보존 정리: 매일 03:00(서버 TZ)에 보존 일수보다 오래된 행만 지운다 (일수는 constants.ts 한 곳)
import type { Db } from './db/db.ts';
import { AUDIT_RETENTION_DAYS } from './constants.ts';
import { log } from './log.ts';

const DAY = 86_400_000;
/** 트리거는 strftime('%s') 로 초 단위 내림한 시각을 쓰므로 그보다 안전하게 2초 더 오래된 것만 지운다 */
const MARGIN_MS = 2000;

/** 보존 기간이 지난 감사 행을 지우고 지운 개수를 돌려준다. */
export function purgeAudit(db: Db, now: number = Date.now()): number {
  const cutoff = now - AUDIT_RETENTION_DAYS * DAY - MARGIN_MS;
  return db.prepare('DELETE FROM audit WHERE t < ?').run(cutoff).changes;
}

/** now 이후의 가장 가까운 로컬(TZ) 03:00 의 epoch ms */
export function nextRun(now: number, hour = 3): number {
  const d = new Date(now);
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** 정리 작업을 예약한다. 해제 함수를 돌려준다. */
export function startRetention(db: Db): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined, stopped = false;
  const arm = (): void => {
    const wait = Math.min(nextRun(Date.now()) - Date.now(), 2 ** 31 - 1);
    timer = setTimeout(() => {
      try {
        const n = purgeAudit(db);
        if (n) log('info', '감사 로그 보존 정리', { deleted: n, days: AUDIT_RETENTION_DAYS });
      } catch (e) { log('error', '감사 로그 보존 정리 실패', { err: e instanceof Error ? e.message : String(e) }); }
      if (!stopped) arm();
    }, wait);
    timer.unref();
  };
  arm();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}
