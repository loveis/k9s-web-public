// Slack incoming webhook 발송
import { isTestMode, safeRequest } from './ssrf.ts';
import type { ChannelCfg, Env, OutboundMsg, SendResult } from './types.ts';

export const SLACK_URL_RE = /^https:\/\/hooks\.slack\.com\/services\/\S+$/;
const COLOR = { high: '#F04438', mid: '#F79009', low: '#98A2B3', ok: '#12B76A' };
const SEV = { high: '높음', mid: '보통', low: '낮음' };

/** 저장된 URL 은 hooks.slack.com 이어야 하고, 테스트 모드에서만 SLACK_BASE_URL 로 origin 을 바꾼다 (경로 유지) */
export function slackTarget(url: string, env: Env = process.env): string {
  const base = env.SLACK_BASE_URL;
  if (!base || !isTestMode(env)) return url;
  const u = new URL(url), b = new URL(base);
  return b.origin + u.pathname + u.search;
}

export function slackPayload(chan: string | undefined, m: OutboundMsg): Record<string, unknown> {
  const res = m.state === 'resolved';
  const head = `${res ? '[해결됨]' : `[${SEV[m.sev]}]`} ${m.title}`;
  const fields = [
    m.cluster ? { title: '클러스터', value: m.cluster + (m.clusterEnv ? ` · ${m.clusterEnv.toUpperCase()}` : ''), short: true } : null,
    m.ns ? { title: '네임스페이스', value: m.ns, short: true } : null,
    m.target ? { title: '대상', value: m.target, short: false } : null,
    m.cnt > 1 ? { title: '횟수', value: `${m.cnt}번`, short: true } : null,
  ].filter(Boolean);
  return {
    ...(chan ? { channel: chan } : {}),
    username: 'k9s web',
    text: head,
    attachments: [{ color: res ? COLOR.ok : COLOR[m.sev], fallback: head, title: head, ...(m.link ? { title_link: m.link } : {}), text: m.body, fields, footer: `k9s web · ${m.ruleName}`, ts: Math.floor(m.lastT / 1000) }],
  };
}

export async function sendSlack(cfg: ChannelCfg, m: OutboundMsg, env: Env = process.env): Promise<SendResult> {
  if (!cfg.secret) return { ok: false, err: 'Slack webhook URL 이 없습니다.' };
  try {
    const r = await safeRequest(slackTarget(cfg.secret, env), { headers: { 'content-type': 'application/json' }, body: JSON.stringify(slackPayload(cfg.config.chan, m)) });
    return r.status === 200 ? { ok: true } : { ok: false, err: `Slack ${r.status}: ${r.body.slice(0, 120)}` };
  } catch (e) {
    return { ok: false, err: `Slack 전송 실패: ${e instanceof Error ? e.message : String(e)}` };
  }
}
