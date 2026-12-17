// 공통 정책: 묶기·다시 알림·복구 알림·조용한 시간(서버 TZ)·높음 예외, 그리고 어느 채널로 보낼지의 판정
import type { Db } from '../db/db.ts';
import { DEFAULT_POLICY, type Policy } from '../../../shared/rules.js';

export type { Policy };
const KEY = 'notify.policy';
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 서버 시간대: env TZ (Helm timezone) 가 우선, 없거나 잘못되면 실행 환경의 기본값. */
export function serverTz(env: string | undefined = process.env.TZ): string {
  for (const tz of [env, Intl.DateTimeFormat().resolvedOptions().timeZone]) {
    if (!tz) continue;
    try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return tz; } catch { /* 잘못된 시간대 */ }
  }
  return 'UTC';
}

/** now 를 tz 의 "HH:MM" 으로 */
export function hhmmIn(tz: string, now: number): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('hour')}:${get('minute')}`;
}

/** 디자인 quietNow(): 자정을 넘는 구간(22:00–08:00)도 처리한다. */
export function quietNow(pol: Pick<Policy, 'quiet' | 'qf' | 'qt'>, tz: string, now: number): boolean {
  if (!pol.quiet) return false;
  const x = hhmmIn(tz, now);
  return pol.qf <= pol.qt ? x >= pol.qf && x < pol.qt : x >= pol.qf || x < pol.qt;
}

/** 같은 규칙·대상이 묶음 시간 안에 다시 오면 횟수만 올린다 (grp=0 이면 묶지 않음). */
export const withinGroup = (pol: Pick<Policy, 'grp'>, lastT: number, now: number): boolean => pol.grp > 0 && now - lastT < pol.grp * 60_000;

/** 아직 해결되지 않은 알림을 다시 보낼 때가 되었나. override 가 있으면 정책 간격 대신 쓴다 (re=0 이어도 override 는 적용). */
export function reAlertDue(pol: Pick<Policy, 're'>, lastSentT: number | null, now: number, overrideMs?: number): boolean {
  const gap = overrideMs ?? pol.re * 60_000;
  return gap > 0 && lastSentT != null && now - lastSentT >= gap;
}

export interface ChannelCfg { on: boolean; high?: boolean }

/** 이 알림이 갈 채널. 'app' 은 항상, 조용한 시간에는 (높음 예외가 아니면) 'app' 만. 브라우저는 채널 설정이 "높음만" 이면 높음만. */
export function channelsFor(o: { sev: 'high' | 'mid' | 'low'; ruleChannels: readonly string[]; channels: Record<string, ChannelCfg | undefined>; pol: Policy; tz: string; now: number }): string[] {
  const quiet = quietNow(o.pol, o.tz, o.now) && !(o.sev === 'high' && o.pol.qhigh);
  if (quiet) return ['app'];
  const out = ['app'];
  for (const k of ['browser', 'slack', 'telegram', 'email', 'webhook']) {
    const c = o.channels[k];
    if (!c?.on || !o.ruleChannels.includes(k)) continue;
    if (k === 'browser' && c.high && o.sev !== 'high') continue;
    out.push(k);
  }
  return out;
}

/** 저장된 정책 (없으면 기본값) */
export function loadPolicy(db: Db): Policy {
  const r = db.prepare('SELECT v FROM settings WHERE k = ?').get(KEY) as { v: string } | undefined;
  if (!r) return { ...DEFAULT_POLICY };
  try { return { ...DEFAULT_POLICY, ...JSON.parse(r.v) }; } catch { return { ...DEFAULT_POLICY }; }
}

export function savePolicy(db: Db, pol: Policy): void {
  db.prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(KEY, JSON.stringify(pol));
}

/** 디자인 polSave() 검증과 같다. 실패하면 사용자에게 보일 문구를 돌려준다. */
export function parsePolicy(b: Record<string, unknown>): { ok: true; pol: Policy } | { ok: false; message: string } {
  const grp = Number(b.grp), re = Number(b.re);
  if (!Number.isInteger(grp) || grp < 0 || grp > 120) return { ok: false, message: '묶는 시간은 0~120분 사이로 넣으세요.' };
  if (!Number.isInteger(re) || re < 0 || re > 1440) return { ok: false, message: '다시 알림 간격은 0~1440분 사이로 넣으세요.' };
  const bool = (k: string): boolean => b[k] === true;
  const quiet = bool('quiet');
  const qf = typeof b.qf === 'string' ? b.qf : DEFAULT_POLICY.qf, qt = typeof b.qt === 'string' ? b.qt : DEFAULT_POLICY.qt;
  if (!HHMM.test(qf) || !HHMM.test(qt)) return { ok: false, message: '조용한 시간은 HH:MM 형식으로 넣으세요.' };
  if (quiet && qf === qt) return { ok: false, message: '조용한 시간의 시작과 끝을 다르게 넣으세요.' };
  return { ok: true, pol: { grp, re, resolve: bool('resolve'), quiet, qf, qt, qhigh: bool('qhigh'), self: bool('self') } };
}
