// kubeconfig 의 클라이언트 인증서·토큰(JWT) 만료 시각을 계산한다 (cred 규칙 입력, clusters.cred_not_after)
import { X509Certificate } from 'node:crypto';
import type { SanitizedKc } from '../clusters/kubeconfig.ts';

/** 인증서 notAfter 와 JWT exp 중 빠른 쪽 (ms). 알 수 없으면 null. */
export function credNotAfter(kc: Pick<SanitizedKc, 'certData' | 'token'>): number | null {
  const ts: number[] = [];
  if (kc.certData) {
    try { const t = Date.parse(new X509Certificate(Buffer.from(kc.certData, 'base64')).validTo); if (Number.isFinite(t)) ts.push(t); } catch { /* 인증서가 아님 */ }
  }
  if (kc.token) {
    try {
      const exp = JSON.parse(Buffer.from(kc.token.split('.')[1] ?? '', 'base64url').toString('utf8')).exp;
      if (typeof exp === 'number') ts.push(exp * 1000);
    } catch { /* JWT 가 아닌 토큰 */ }
  }
  return ts.length ? Math.min(...ts) : null;
}
