// (계정, IP) 쌍별 로그인 실패 잠금 — 검증 전에 동기로 시도를 선점해 동시 요청 경쟁을 막고, 잠금은 지수 백오프로 늘린다
import { LOGIN_LOCK_DECAY_MS, LOGIN_LOCK_MAX_MS, LOGIN_LOCK_MS, LOGIN_MAX_FAILS } from '../constants.ts';

interface Entry { fail: number; until: number; locks: number; seen: number }

export type Reservation =
  | { ok: false; leftSec: number }
  | { ok: true; locked: false; remaining: number }
  | { ok: true; locked: true; lockMs: number };

// 저장소(Db)마다 상태를 따로 둔다. 존재하지 않는 아이디도 같은 맵에서 센다 (존재 여부가 드러나지 않게).
const states = new WeakMap<object, Map<string, Entry>>();
const keyOf = (id: string, ip: string): string => `${id}\u0000${ip}`;
const mapOf = (scope: object): Map<string, Entry> => {
  let m = states.get(scope);
  if (!m) { m = new Map(); states.set(scope, m); }
  return m;
};

/**
 * 비밀번호 검증 직전에 호출한다. await 없이 동기로 실행되므로 동시 요청이 몰려도 검증을 시작할 수 있는 횟수는
 * 잠금 한도(5)를 넘지 못한다. 잠금 중이면 ok=false.
 * 한도에 도달하는 시도는 그 자리에서 잠금을 걸고 locked=true 를 돌려준다 (정답이면 release 가 풀어 준다).
 */
export function reserveAttempt(scope: object, id: string, ip: string, now: number): Reservation {
  const m = mapOf(scope);
  const k = keyOf(id, ip);
  let e = m.get(k);
  if (!e) {
    if (m.size > 10_000) m.clear();
    e = { fail: 0, until: 0, locks: 0, seen: now };
    m.set(k, e);
  }
  if (e.until > now) return { ok: false, leftSec: Math.ceil((e.until - now) / 1000) };
  if (now - e.seen > LOGIN_LOCK_DECAY_MS) { e.fail = 0; e.locks = 0; }
  e.seen = now;
  e.fail += 1;
  if (e.fail < LOGIN_MAX_FAILS) return { ok: true, locked: false, remaining: LOGIN_MAX_FAILS - e.fail };
  const lockMs = Math.min(LOGIN_LOCK_MS * 2 ** e.locks, LOGIN_LOCK_MAX_MS);
  e.fail = 0;
  e.locks += 1;
  e.until = now + lockMs;
  return { ok: true, locked: true, lockMs };
}

/** 정답이 확인되면 그 (계정, IP) 의 실패·잠금 이력을 지운다. */
export function releaseAttempts(scope: object, id: string, ip: string): void {
  states.get(scope)?.delete(keyOf(id, ip));
}

/** 관리자 초기화·비밀번호 변경 때 그 계정의 모든 IP 잠금을 푼다. */
export function clearLocks(scope: object, id: string): void {
  const m = states.get(scope);
  if (!m) return;
  for (const k of m.keys()) if (k.startsWith(`${id}\u0000`)) m.delete(k);
}
