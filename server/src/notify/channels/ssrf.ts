// 아웃바운드 SSRF 가드 (웹훅·Slack·Telegram·SMTP 공용)
// 정책: 관리자 전용 기능이고 사내 도구라 사설망(10/8, 172.16/12, 192.168/16, loopback)은 허용한다.
//       링크 로컬(169.254/16, fe80::/10)과 클라우드 메타데이터 주소·호스트는 막는다.
//       이름은 DNS 로 풀어 본 뒤(연결 시점의 lookup 훅) 주소를 검사하므로 DNS 리바인딩·우회 표기를 막는다. 리다이렉트는 따라가지 않는다.
import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import type { Env } from './types.ts';

export class SsrfError extends Error {}

const BLOCKED_HOSTS = new Set([
  'metadata', 'metadata.google.internal', 'metadata.goog', 'instance-data', 'instance-data.ec2.internal',
  'metadata.azure.com', 'metadata.tencentyun.com',
]);
const BLOCKED_V4 = new Set(['100.100.100.200']); // Alibaba 메타데이터 (169.254.169.254 는 링크 로컬 대역으로 막힘)

function v6Bytes(ip: string): number[] | null {
  let s = ip.split('%')[0]!;
  const m = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m) {
    const q = m[2]!.split('.').map(Number);
    s = m[1]! + ((q[0]! << 8) | q[1]!).toString(16) + ':' + ((q[2]! << 8) | q[3]!).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const a = halves[0] ? halves[0].split(':') : [];
  const b = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - a.length - b.length : 0;
  if (fill < 0 || (halves.length === 1 && a.length !== 8)) return null;
  const words = [...a, ...Array(fill).fill('0'), ...b].map((w) => parseInt(w, 16));
  if (words.length !== 8 || words.some((w) => !Number.isInteger(w) || w < 0 || w > 0xffff)) return null;
  return words.flatMap((w) => [w >> 8, w & 255]);
}

/** IP 리터럴이 막힌 주소인가 */
export function isBlockedIp(ip: string): boolean {
  const addr = ip.replace(/^\[|\]$/g, '');
  const f = isIP(addr.split('%')[0]!);
  if (f === 4) {
    if (BLOCKED_V4.has(addr)) return true;
    const [a, b] = addr.split('.').map(Number);
    return a === 0 || (a === 169 && b === 254); // 0.0.0.0/8 은 연결 시 로컬호스트로 해석될 수 있다
  }
  if (f === 6) {
    const by = v6Bytes(addr);
    if (!by) return true; // 해석 못 하는 표기는 거절
    if (by[0] === 0xfe && (by[1]! & 0xc0) === 0x80) return true; // fe80::/10
    if (by[0] === 0xfd && by[1] === 0x00 && by[2] === 0x0e && by[3] === 0xc2) return true; // fd00:ec2::/32 (AWS IMDS IPv6)
    const mapped = by.slice(0, 10).every((x) => x === 0) && by[10] === 0xff && by[11] === 0xff; // ::ffff:a.b.c.d
    if (mapped) return isBlockedIp(by.slice(12).join('.'));
    if (by[0] === 0x00 && by[1] === 0x64 && by[2] === 0xff && by[3] === 0x9b && by.slice(4, 12).every((x) => x === 0)) return true; // 64:ff9b::/96 (NAT64)
    if (by.slice(0, 12).every((x) => x === 0) && !(by[12] === 0 && by[13] === 0 && by[14] === 0 && by[15] === 1)) return true; // IPv4 호환 ::a.b.c.d (폐기된 표기, :: 포함). ::1 은 loopback 이라 허용
    return false;
  }
  return false;
}

/** 이름 없이 판정 가능한 검사 (설정 저장 시 검증용). 막혀야 하면 이유 문자열 */
export function blockedHostReason(host: string): string | null {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (BLOCKED_HOSTS.has(h)) return '클라우드 메타데이터 주소는 쓸 수 없습니다.';
  if (isIP(h) && isBlockedIp(h)) return '링크 로컬·메타데이터 주소(169.254.0.0/16, fe80::/10)는 쓸 수 없습니다.';
  return null;
}

type LookupAddr = { address: string; family: number };

/** DNS 로 풀어 모든 주소를 검사하고 연결할 첫 주소를 돌려준다 */
export function resolveSafe(host: string): Promise<LookupAddr> {
  const why = blockedHostReason(host);
  if (why) return Promise.reject(new SsrfError(why));
  const lit = host.replace(/^\[|\]$/g, '');
  if (isIP(lit)) return Promise.resolve({ address: lit, family: isIP(lit) });
  return new Promise((resolve, reject) => {
    dnsLookup(host, { all: true }, (err, list) => {
      if (err) return reject(err);
      const bad = list.find((a) => isBlockedIp(a.address));
      if (bad) return reject(new SsrfError(`${host} 가 막힌 주소(${bad.address})로 풀립니다.`));
      if (!list.length) return reject(new Error(`${host} 주소를 찾지 못했습니다.`));
      resolve(list[0]!);
    });
  });
}

/** net/tls 의 lookup 옵션용: 연결 직전에 풀린 주소를 검사한다 */
function guardedLookup(hostname: string, opts: any, cb: (...a: any[]) => void): void {
  dnsLookup(hostname, { ...opts, all: true } as any, ((err: Error | null, list: LookupAddr[]) => {
    if (err) return cb(err);
    const bad = list.find((a) => isBlockedIp(a.address));
    if (bad) return cb(new SsrfError(`${hostname} 가 막힌 주소(${bad.address})로 풀립니다.`));
    if (opts?.all) return cb(null, list);
    cb(null, list[0]!.address, list[0]!.family);
  }) as any);
}

export interface SafeReq { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number; maxBytes?: number }

/** SSRF 검사를 거친 http(s) 요청. 응답 본문은 maxBytes 까지만 읽는다. */
export function safeRequest(urlStr: string, o: SafeReq = {}): Promise<{ status: number; body: string }> {
  let u: URL;
  try { u = new URL(urlStr); } catch { return Promise.reject(new Error('주소 형식이 올바르지 않습니다.')); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return Promise.reject(new SsrfError('http(s) 주소만 쓸 수 있습니다.'));
  const why = blockedHostReason(u.hostname);
  if (why) return Promise.reject(new SsrfError(why));
  const mod = u.protocol === 'https:' ? https : http;
  const max = o.maxBytes ?? 65_536;
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { 'user-agent': 'k9s-web', ...o.headers };
    if (o.body !== undefined) headers['content-length'] = String(Buffer.byteLength(o.body));
    const req = mod.request(u, { method: o.method ?? 'POST', headers, lookup: guardedLookup as any, timeout: o.timeoutMs ?? 10_000 }, (res) => {
      const chunks: Buffer[] = [];
      let n = 0;
      res.on('data', (c: Buffer) => { n += c.length; if (n <= max) chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('요청 시간 초과')));
    req.on('error', reject);
    req.end(o.body);
  });
}

/** U4 테스트 모드: K9SWEB_TEST_MODE=1 이고 production 이 아닐 때만 켜진다 */
export const isTestMode = (env: Env = process.env): boolean => env.K9SWEB_TEST_MODE === '1' && env.NODE_ENV !== 'production';
