// 발송 재시도 일정 (1분 → 5분 → 15분). 타이머는 unref 해서 프로세스 종료를 막지 않는다.
import type { SendResult } from './types.ts';

export const RETRY_DELAYS_MS: readonly number[] = [60_000, 300_000, 900_000];

/**
 * attempt(1) 을 지금 실행하고 결과를 돌려준다. 실패하면 delays 만큼 뒤에 attempt(2..) 를 이어서 시도한다 (돌려주는 값과 별개로 백그라운드에서).
 * onAttempt 는 시도마다 (재시도 포함) 호출된다.
 */
export async function runWithRetry(
  attempt: (n: number) => Promise<SendResult>,
  onAttempt: (n: number, r: SendResult) => void,
  delays: readonly number[] = RETRY_DELAYS_MS,
  timers: Set<NodeJS.Timeout> = new Set(),
  from = 1,
): Promise<SendResult> {
  const run = async (n: number): Promise<SendResult> => {
    let r: SendResult;
    try { r = await attempt(n); } catch (e) { r = { ok: false, err: e instanceof Error ? e.message : String(e) }; }
    onAttempt(n, r);
    if (!r.ok && n <= delays.length) {
      const t = setTimeout(() => { timers.delete(t); void run(n + 1); }, delays[n - 1]);
      t.unref();
      timers.add(t);
    }
    return r;
  };
  return run(from);
}
