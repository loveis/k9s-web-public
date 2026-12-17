// IP 별 토큰 버킷 (로그인 시도 폭주 방어)
import { LOGIN_IP_BUCKET } from '../constants.ts';

export class TokenBuckets {
  private m = new Map<string, { tokens: number; t: number }>();
  private capacity: number;
  private refillPerSec: number;
  constructor(capacity = LOGIN_IP_BUCKET, refillPerSec = 1 / 6) { this.capacity = capacity; this.refillPerSec = refillPerSec; }

  /** 토큰 1개를 소비한다. 없으면 false. */
  take(key: string, now: number = Date.now()): boolean {
    let b = this.m.get(key);
    if (!b) {
      if (this.m.size > 10_000) this.prune(now);
      b = { tokens: this.capacity, t: now };
      this.m.set(key, b);
    }
    b.tokens = Math.min(this.capacity, b.tokens + ((now - b.t) / 1000) * this.refillPerSec);
    b.t = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  private prune(now: number): void {
    for (const [k, b] of this.m) if ((now - b.t) / 1000 * this.refillPerSec >= this.capacity) this.m.delete(k);
  }
}
