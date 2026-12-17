// SMTP 메일 발송 (nodemailer, multipart/alternative). 템플릿은 shared/email-tpl.js 를 웹 미리보기와 함께 쓴다.
import nodemailer from 'nodemailer';
import { emDoc, emModel, emText, type EmCtx, type EmItem, type EmModel } from '../../../../shared/email-tpl.js';
import { resolveSafe } from './ssrf.ts';
import type { ChannelCfg, OutboundMsg, SendResult } from './types.ts';

export const SMTP_RE = /^[\w.-]+:\d{2,5}$/;
export const parseSmtp = (s: string): { host: string; port: number } => {
  const i = s.lastIndexOf(':');
  return { host: s.slice(0, i), port: Number(s.slice(i + 1)) };
};

/** 메일 한 통을 SMTP 로 보낸다. 받는 사람이 없으면 실패. */
async function deliver(cfg: ChannelCfg, m: EmModel): Promise<SendResult> {
  if (!m.rcpt.length) return { ok: false, err: '받는 사람이 없습니다.' };
  const c = cfg.config;
  try {
    const { host, port } = parseSmtp(String(c.smtp ?? ''));
    const addr = await resolveSafe(host); // 풀린 주소를 검사한 뒤 그 주소로 연결한다 (검사와 연결 사이 재조회 없음)
    const sec = c.sec === 'ssl' ? 'ssl' : c.sec === 'none' ? 'none' : 'starttls';
    const tp = nodemailer.createTransport({
      host: addr.address, port, secure: sec === 'ssl', requireTLS: sec === 'starttls', ignoreTLS: sec === 'none',
      tls: { servername: host }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
      ...(c.auth ? { auth: { user: String(c.login ?? ''), pass: cfg.secret ?? '' } } : {}),
    });
    try {
      await tp.sendMail({
        from: { name: String(c.fromName || 'k9s web 알림').replace(/[\r\n]+/g, ' '), address: String(c.from) },
        to: m.rcpt, subject: m.subj, text: emText(m), html: emDoc(m),
      });
    } finally { tp.close(); }
    return { ok: true };
  } catch (e) {
    return { ok: false, err: `메일 전송 실패: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** 즉시·해결됨 메일 */
export function sendEmail(cfg: ChannelCfg, userEmails: string[], msg: OutboundMsg, ctx: EmCtx, extra: { resolvedT?: number | null; cond?: string } = {}): Promise<SendResult> {
  const m = emModel({ kind: msg.state === 'resolved' ? 'resolved' : 'instant', cfg: cfg.config, userEmails, msg: { ...msg, ...extra }, ctx });
  return deliver(cfg, m);
}

/** 하루 요약 메일 */
export function sendEmailDigest(cfg: ChannelCfg, userEmails: string[], items: EmItem[], ctx: EmCtx, now: number): Promise<SendResult> {
  return deliver(cfg, emModel({ kind: 'digest', cfg: cfg.config, userEmails, items, ctx, now }));
}
