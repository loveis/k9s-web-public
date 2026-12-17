// 감사 보존 정리: 365 상수 공유, 경계 여유, 03:00 예약 계산 (AC-S4)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AUDIT_RETENTION_DAYS } from '../../server/src/constants.ts';
import { nextRun, purgeAudit } from '../../server/src/retention.ts';
import { tempDb } from './helpers.ts';

const DAY = 86_400_000;

test('상수는 365 하나이고 서버 코드 어디에도 365 가 따로 박혀 있지 않다', () => {
  assert.equal(AUDIT_RETENTION_DAYS, 365);
  const src = readFileSync(new URL('../../server/src/retention.ts', import.meta.url), 'utf8');
  assert.ok(!/\b365\b/.test(src.replace(/\/\/.*$/gm, '')), 'retention.ts 에 365 리터럴 없음');
  assert.ok(src.includes('AUDIT_RETENTION_DAYS'));
});

test('purgeAudit: 보존 기간이 지난 행만 지우고 트리거와 충돌하지 않는다', () => {
  const t = tempDb();
  try {
    const ins = t.db.prepare("INSERT INTO audit (t,act,res) VALUES (?, 'login', 'ok')");
    const now = Date.now();
    ins.run(now - (AUDIT_RETENTION_DAYS + 30) * DAY);
    ins.run(now - (AUDIT_RETENTION_DAYS + 1) * DAY);
    ins.run(now - AUDIT_RETENTION_DAYS * DAY + 500); // 경계 안쪽: 남아야 한다
    ins.run(now - AUDIT_RETENTION_DAYS * DAY - 1000); // 경계 근처(트리거 초 단위 내림 구간): 안전 여유 때문에 남는다
    ins.run(now);
    assert.equal(purgeAudit(t.db, now), 2);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS n FROM audit').get() as { n: number }).n, 3);
    assert.equal(purgeAudit(t.db, now), 0);
  } finally { t.cleanup(); }
});

test('nextRun: 다음 03:00(로컬 TZ)', () => {
  const at = (y: number, mo: number, d: number, h: number, mi = 0): number => new Date(y, mo, d, h, mi).getTime();
  assert.equal(nextRun(at(2026, 5, 10, 1)), at(2026, 5, 10, 3));
  assert.equal(nextRun(at(2026, 5, 10, 3)), at(2026, 5, 11, 3), '정각이면 다음 날');
  assert.equal(nextRun(at(2026, 5, 10, 23, 59)), at(2026, 5, 11, 3));
  assert.equal(nextRun(at(2026, 11, 31, 12)), at(2027, 0, 1, 3), '연말');
});
