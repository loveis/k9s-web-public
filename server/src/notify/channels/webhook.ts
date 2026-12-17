// 일반 웹훅 발송: JSON POST + HMAC-SHA256 서명(타임스탬프 포함)
import { createHmac, timingSafeEqual } from 'node:crypto';
import { safeRequest } from './ssrf.ts';
import type { ChannelCfg, Env, OutboundMsg, SendResult } from './types.ts';

export const SIG_HEADER = 'x-k9s-signature';
export const TS_HEADER = 'x-k9s-timestamp';

/** 서명 대상은 "<timestamp>.<body>" 이다. 형식은 sha256=<hex>. */
export const signWebhook = (secret: string, ts: string, body: string): string => 'sha256=' + createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');

/** 수신 측 검증 예시 겸 테스트용. 시계 오차는 toleranceSec(기본 300초) 안이어야 한다 */
export function verifyWebhook(secret: string, ts: string, body: string, sig: string, nowMs = Date.now(), toleranceSec = 300): boolean {
  if (!/^\d+$/.test(ts) || Math.abs(nowMs / 1000 - Number(ts)) > toleranceSec) return false;
  const want = Buffer.from(signWebhook(secret, ts, body)), got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

const SEV_AM = { high: 'critical', mid: 'warning', low: 'info' };
const SEV_KO = { high: '높음', mid: '보통', low: '낮음' };
const iso = (t: number): string => new Date(t).toISOString();

export function webhookPayload(fmt: string, m: OutboundMsg): Record<string, unknown> {
  if (fmt === 'am') {
    const labels = { alertname: m.ruleName || m.rule, severity: SEV_AM[m.sev], cluster: m.cluster, ...(m.ns ? { namespace: m.ns } : {}), target: m.target };
    return {
      version: '4', receiver: 'k9s-web', status: m.state, groupLabels: { alertname: labels.alertname }, commonLabels: labels,
      commonAnnotations: { summary: m.title }, externalURL: m.link,
      alerts: [{ status: m.state, labels, annotations: { summary: m.title, description: m.body }, startsAt: iso(m.firstT), ...(m.state === 'resolved' ? { endsAt: iso(m.lastT) } : {}), generatorURL: m.link }],
    };
  }
  if (fmt === 'teams') {
    const res = m.state === 'resolved';
    return {
      '@type': 'MessageCard', '@context': 'https://schema.org/extensions', summary: m.title,
      themeColor: res ? '12B76A' : { high: 'F04438', mid: 'F79009', low: '98A2B3' }[m.sev],
      title: `${res ? '[해결됨]' : `[${SEV_KO[m.sev]}]`} ${m.title}`, text: m.body,
      sections: [{ facts: [{ name: '클러스터', value: m.cluster }, { name: '네임스페이스', value: m.ns ?? '-' }, { name: '대상', value: m.target }, { name: '횟수', value: String(m.cnt) }] }],
      ...(m.link ? { potentialAction: [{ '@type': 'OpenUri', name: 'k9s web 에서 열기', targets: [{ os: 'default', uri: m.link }] }] } : {}),
    };
  }
  return {
    event: 'alert', id: m.id, rule: m.rule, ruleName: m.ruleName, severity: m.sev, state: m.state, cluster: m.cluster, clusterEnv: m.clusterEnv,
    namespace: m.ns, target: m.target, title: m.title, body: m.body, count: m.cnt, firstAt: iso(m.firstT), lastAt: iso(m.lastT), link: m.link,
  };
}

export async function sendWebhook(cfg: ChannelCfg, m: OutboundMsg, env: Env = process.env): Promise<SendResult> {
  void env;
  const url = String(cfg.config.url ?? '');
  if (!url) return { ok: false, err: '웹훅 URL 이 없습니다.' };
  const body = JSON.stringify(webhookPayload(String(cfg.config.fmt ?? 'json'), m));
  const ts = String(Math.floor(Date.now() / 1000));
  const headers: Record<string, string> = { 'content-type': 'application/json', [TS_HEADER]: ts };
  if (cfg.secret) headers[SIG_HEADER] = signWebhook(cfg.secret, ts, body);
  try {
    const r = await safeRequest(url, { headers, body });
    return r.status >= 200 && r.status < 300 ? { ok: true } : { ok: false, err: `웹훅 응답 ${r.status}` };
  } catch (e) {
    return { ok: false, err: `웹훅 전송 실패: ${e instanceof Error ? e.message : String(e)}` };
  }
}
