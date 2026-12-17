// Telegram Bot API 발송 (sendMessage, getMe)
import { tgMessage } from '../../../../shared/tg-tpl.js';
import { isTestMode, safeRequest } from './ssrf.ts';
import type { ChannelCfg, Env, OutboundMsg, SendResult } from './types.ts';

export const TG_TOKEN_RE = /^\d{6,12}:[A-Za-z0-9_-]{30,40}$/;
export const TG_CHAT_RE = /^(-?\d{5,16}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;

/** 테스트 모드에서만 TELEGRAM_API_BASE 로 origin 을 바꾼다 */
export function telegramBase(env: Env = process.env): string {
  const b = env.TELEGRAM_API_BASE;
  return (b && isTestMode(env) ? b : 'https://api.telegram.org').replace(/\/+$/, '');
}

const redact = (s: string, token: string): string => s.split(token).join('***');

async function call(token: string, method: string, payload: unknown, env: Env): Promise<{ ok: boolean; result?: any; err?: string }> {
  try {
    const r = await safeRequest(`${telegramBase(env)}/bot${token}/${method}`, {
      method: payload === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    let j: any = null;
    try { j = JSON.parse(r.body); } catch { /* 본문이 JSON 이 아님 */ }
    if (r.status === 200 && j?.ok) return { ok: true, result: j.result };
    return { ok: false, err: redact(`Telegram ${r.status}: ${j?.description ?? r.body.slice(0, 120)}`, token) };
  } catch (e) {
    return { ok: false, err: redact(`Telegram 전송 실패: ${e instanceof Error ? e.message : String(e)}`, token) };
  }
}

export async function sendTelegram(cfg: ChannelCfg, m: OutboundMsg, env: Env = process.env): Promise<SendResult> {
  if (!cfg.secret) return { ok: false, err: 'Telegram 봇 토큰이 없습니다.' };
  const { text, parse_mode } = tgMessage(m, cfg.config.fmt === 'md' ? 'md' : 'html');
  const r = await call(cfg.secret, 'sendMessage', {
    chat_id: cfg.config.chat, text, parse_mode, disable_web_page_preview: true,
    disable_notification: !!cfg.config.silent && m.sev !== 'high',
  }, env);
  return r.ok ? { ok: true } : { ok: false, err: r.err };
}

/** 봇 확인: 성공하면 봇 사용자 이름(@name) */
export async function telegramGetMe(token: string, env: Env = process.env): Promise<{ ok: boolean; bot?: string; name?: string; err?: string }> {
  const r = await call(token, 'getMe', undefined, env);
  return r.ok ? { ok: true, bot: r.result?.username ? '@' + r.result.username : String(r.result?.first_name ?? ''), name: r.result?.first_name } : { ok: false, err: r.err };
}
