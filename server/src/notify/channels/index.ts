// 채널 발송기: 채널 설정을 읽어 발송하고 deliveries 에 기록하며 실패 시 1분·5분·15분 뒤 재시도한다
import type { EmCtx, EmItem } from '../../../../shared/email-tpl.js';
import type { Db } from '../../db/db.ts';
import type { Secretbox } from '../../crypto/secretbox.ts';
import { log } from '../../log.ts';
import { sendEmail, sendEmailDigest } from './email.ts';
import { RETRY_DELAYS_MS, runWithRetry } from './retry.ts';
import { sendSlack } from './slack.ts';
import { loadChannel, markResult, type Stored } from './store.ts';
import { sendTelegram } from './telegram.ts';
import { CHANNEL_LABEL, isChannelType, type ChannelCfg, type ChannelType, type Deliverer, type Env, type OutboundMsg, type SendResult } from './types.ts';
import { sendWebhook } from './webhook.ts';

export type { ChannelType, Deliverer, OutboundMsg } from './types.ts';

export interface DeliverOpts {
  box: Secretbox;
  env?: Env;
  /** 메일 링크·푸터에 쓰는 앱 주소 (PUBLIC_ORIGIN) */
  publicOrigin?: string | null;
  /** 재시도 간격(ms). 기본 1분·5분·15분 */
  retryDelaysMs?: readonly number[];
}

export interface Channels {
  /** 알림 엔진이 쓰는 발송 함수. 실패하면 백그라운드에서 재시도하고 시도마다 deliveries 에 기록한다. */
  deliver: Deliverer;
  /** 재시도·기록 없이 한 번 보낸다 (테스트 발송용). over 로 저장 전 초안 설정을 시험할 수 있다. */
  sendOnce(type: ChannelType, msg: OutboundMsg, over?: ChannelCfg): Promise<SendResult>;
  /** 하루 요약 메일 */
  sendDigest(items: EmItem[], now: number): Promise<SendResult>;
  /** 기동 직후 한 번 호출: 실패로 끝났고 다음 재시도 시각이 아직 안 지난(또는 1분 이내로 지난) 발송의 남은 재시도를 다시 예약한다. 재시도 타이머는 메모리뿐이라 재기동하면 사라진다. 예약 수를 돌려준다. */
  resume(now?: number): number;
  /** 대기 중인 재시도 타이머를 모두 취소한다 */
  close(): void;
}

export function createChannels(db: Db, opts: DeliverOpts): Channels {
  const env = opts.env ?? process.env;
  const timers = new Set<NodeJS.Timeout>();

  const userEmails = (): string[] =>
    (db.prepare("SELECT email FROM users WHERE enabled = 1 AND email <> '' ORDER BY id").all() as { email: string }[]).map((r) => r.email);

  function emailCtx(): EmCtx {
    let pol: EmCtx['pol'];
    try {
      const row = db.prepare("SELECT v FROM settings WHERE k = 'notify.policy'").get() as { v: string } | undefined;
      if (row) pol = JSON.parse(row.v);
    } catch { /* 정책이 없거나 손상되면 푸터에서 조용한 시간 문구를 뺀다 */ }
    const base = opts.publicOrigin ?? '';
    let host = '';
    try { host = base ? new URL(base).hostname : ''; } catch { /* 주소 형식 오류 */ }
    return { pol, base, host };
  }

  async function sendOnce(type: ChannelType, msg: OutboundMsg, over?: ChannelCfg): Promise<SendResult> {
    const s: ChannelCfg = over ?? loadChannel(db, opts.box, type);
    if (!s.on) return { ok: false, err: `${CHANNEL_LABEL[type]} 채널이 꺼져 있습니다.` };
    switch (type) {
      case 'slack': return sendSlack(s, msg, env);
      case 'telegram': return sendTelegram(s, msg, env);
      case 'webhook': return sendWebhook(s, msg, env);
      case 'email': return sendEmail(s, userEmails(), msg, emailCtx(), { resolvedT: msg.state === 'resolved' ? msg.lastT : null });
    }
  }

  const record = (type: ChannelType, msg: OutboundMsg, attempt: number, r: SendResult): void => {
    try {
      db.prepare('INSERT INTO deliveries (notification_id, channel, t, ok, attempt, err) VALUES (?,?,?,?,?,?)')
        .run(msg.id > 0 ? msg.id : null, type, Date.now(), r.ok ? 1 : 0, attempt, r.err ?? null);
      markResult(db, type, r.ok, r.err);
    } catch (e) { log('warn', 'delivery record failed', { channel: type, err: e instanceof Error ? e.message : String(e) }); }
  };

  const deliver: Deliverer = async (type, msg) => {
    const s = loadChannel(db, opts.box, type);
    if (!s.on) return { ok: false, err: `${CHANNEL_LABEL[type]} 채널이 꺼져 있습니다.` };
    // 하루 요약을 켠 메일은 높음만 바로 보내고 나머지는 digest.ts 가 모아 보낸다.
    if (type === 'email' && s.config.digest && msg.sev !== 'high') return { ok: true };
    return runWithRetry((n) => sendOnce(type, msg), (n, r) => record(type, msg, n, r), opts.retryDelaysMs, timers);
  };

  function resume(now = Date.now()): number {
    const delays = opts.retryDelaysMs ?? RETRY_DELAYS_MS;
    const rows = db.prepare(`SELECT notification_id AS id, channel, MAX(attempt) AS att, MAX(t) AS t, MAX(ok) AS ok FROM deliveries
      WHERE notification_id IS NOT NULL GROUP BY notification_id, channel`).all() as { id: number; channel: string; att: number; t: number; ok: number }[];
    let n = 0;
    for (const r of rows) {
      if (r.ok || !isChannelType(r.channel) || r.att > delays.length) continue; // 이미 성공했거나 마지막 시도까지 소진
      const due = r.t + delays[r.att - 1]!;
      if (now - due > 60_000) continue; // 다음 시도 예정 시각을 1분 넘게 지난 오래된 실패는 다시 보내지 않는다
      const nt = db.prepare('SELECT n.*, c.name AS cname, c.env AS cenv FROM notifications n LEFT JOIN clusters c ON c.id = n.cl WHERE n.id = ?').get(r.id) as any;
      if (!nt) continue;
      const type = r.channel;
      const msg: OutboundMsg = { id: nt.id, rule: nt.rule, ruleName: nt.title, sev: nt.sev, state: nt.state, cluster: nt.cname ?? '', clusterEnv: nt.cenv ?? '', ns: nt.ns || null, target: nt.tgt,
        title: nt.title, body: nt.body, cnt: nt.cnt, firstT: nt.first_t, lastT: nt.t, link: `${opts.publicOrigin ?? ''}/#inbox/${nt.id}` };
      const timer = setTimeout(() => {
        timers.delete(timer);
        void runWithRetry(() => sendOnce(type, msg), (a, res) => record(type, msg, a, res), delays, timers, r.att + 1);
      }, Math.max(0, due - now));
      timer.unref();
      timers.add(timer);
      n++;
    }
    return n;
  }

  return {
    deliver,
    sendOnce,
    resume,
    async sendDigest(items, now) {
      const s: Stored = loadChannel(db, opts.box, 'email');
      if (!s.on) return { ok: false, err: '이메일 채널이 꺼져 있습니다.' };
      const r = await sendEmailDigest(s, userEmails(), items, emailCtx(), now);
      markResult(db, 'email', r.ok, r.err);
      return r;
    },
    close() { for (const t of timers) clearTimeout(t); timers.clear(); },
  };
}

export function createDeliverer(db: Db, opts: DeliverOpts): Deliverer {
  return createChannels(db, opts).deliver;
}
