// 알림 채널 설정 API (관리자 전용): 목록, 저장, 테스트 발송, 텔레그램 봇 확인. 비밀은 응답에 싣지 않고 hasSecret 만 돌려준다.
import { randomBytes } from 'node:crypto';
import { createChannels } from '../notify/channels/index.ts';
import { isTestMode } from '../notify/channels/ssrf.ts';
import { SECRET_FIELD, applyInput, channelView, loadChannel, markResult, saveChannel, validateChannel } from '../notify/channels/store.ts';
import { TG_TOKEN_RE, telegramGetMe } from '../notify/channels/telegram.ts';
import { CHANNEL_LABEL, CHANNEL_TYPES, isChannelType, type ChannelType, type OutboundMsg } from '../notify/channels/types.ts';
import { audit, requireAdmin, send, sendErr, type ApiCtx } from './http.ts';

const SEC_LABEL = { starttls: 'STARTTLS', ssl: 'SSL/TLS', none: '암호화 없음' } as const;

function testMsg(c: ApiCtx): OutboundMsg {
  const now = Date.now();
  return {
    id: 0, rule: 'test', ruleName: '테스트 알림', sev: 'mid', state: 'firing', cluster: 'k9s web', clusterEnv: '', ns: null, target: 'channel/test',
    title: '테스트 알림', body: `${c.auth.user.id} 님이 보낸 k9s web 알림 채널 시험 발송입니다.`, cnt: 1, firstT: now, lastT: now, link: c.config.publicOrigin ?? '',
  };
}

const typeOr404 = (c: ApiCtx, t: string): ChannelType | null => {
  if (isChannelType(t)) return t;
  sendErr(c, 404, 'unknown_channel');
  return null;
};

export const channelsApi = {
  /** GET /api/notify/channels */
  async list(c: ApiCtx): Promise<void> {
    if (!requireAdmin(c)) return;
    const channels: Record<string, unknown> = {};
    for (const t of CHANNEL_TYPES) channels[t] = channelView(loadChannel(c.db, c.box, t));
    send(c.res, 200, { channels });
  },

  /** PUT /api/notify/channels/:type — 비밀 필드(slack.url, telegram.token, email.pass, webhook.secret)는 비우면 기존 값을 유지한다 */
  async put(c: ApiCtx, typeStr: string): Promise<void> {
    if (!requireAdmin(c)) return;
    const type = typeOr404(c, typeStr);
    if (!type) return;
    const b = await c.body();
    if (!b) return sendErr(c, 400, 'bad_json');
    const cur = loadChannel(c.db, c.box, type);
    const next = applyInput(type, cur, b);
    let generatedSecret: string | undefined;
    if (type === 'webhook' && next.on && !next.secret) { generatedSecret = randomBytes(32).toString('hex'); next.secret = generatedSecret; }
    const fields = validateChannel(type, next, { testMode: isTestMode() });
    if (Object.keys(fields).length) return sendErr(c, 400, 'invalid', '입력값을 확인하세요.', { fields });
    saveChannel(c.db, c.box, type, { on: next.on, config: next.config, secret: next.secret === cur.secret ? undefined : next.secret });
    audit(c, { act: 'notify-channel', tgt: CHANNEL_LABEL[type], msg: next.on !== cur.on ? (next.on ? '켬' : '끔') : '설정 저장' });
    send(c.res, 200, { channel: channelView(loadChannel(c.db, c.box, type)), ...(generatedSecret ? { generatedSecret } : {}) });
  },

  /** POST /api/notify/channels/:type/test — 본문에 초안 필드가 있으면 저장하지 않고 그 값으로 시험한다 */
  async test(c: ApiCtx, typeStr: string): Promise<void> {
    if (!requireAdmin(c)) return;
    const type = typeOr404(c, typeStr);
    if (!type) return;
    const b = await c.body();
    if (!b) return sendErr(c, 400, 'bad_json');
    const cur = loadChannel(c.db, c.box, type);
    const draft = Object.keys(b).length > 0;
    const eff = draft ? applyInput(type, cur, b) : { on: cur.on, config: cur.config, secret: cur.secret };
    if (!draft && !eff.on) return sendErr(c, 409, 'channel_off', `${CHANNEL_LABEL[type]} 채널을 먼저 켜고 저장하세요.`);
    const fields = validateChannel(type, { ...eff, on: true }, { testMode: isTestMode() });
    if (Object.keys(fields).length) return sendErr(c, 400, 'invalid', '입력값을 확인하세요.', { fields });
    const ch = createChannels(c.db, { box: c.box, publicOrigin: c.config.publicOrigin });
    const r = await ch.sendOnce(type, testMsg(c), { ...eff, on: true });
    if (!draft) markResult(c.db, type, r.ok, r.err);
    audit(c, { act: 'notify-test', tgt: CHANNEL_LABEL[type], res: r.ok ? 'ok' : 'fail', msg: r.ok ? '' : r.err });
    if (!r.ok) return sendErr(c, 502, 'send_failed', r.err);
    const cf = eff.config;
    const detail = type === 'slack' ? cf.chan : type === 'telegram' ? cf.chat
      : type === 'email' ? `${cf.smtp} ${SEC_LABEL[cf.sec as keyof typeof SEC_LABEL] ?? ''}${cf.auth ? ' · ' + cf.login + ' 로그인 성공' : ''}` : cf.url;
    send(c.res, 200, { ok: true, detail });
  },

  /** POST /api/notify/channels/telegram/getme — 본문 token 이 없으면 저장된 토큰으로 확인하고 봇 이름을 저장한다 */
  async getMe(c: ApiCtx): Promise<void> {
    if (!requireAdmin(c)) return;
    const b = await c.body();
    if (!b) return sendErr(c, 400, 'bad_json');
    const cur = loadChannel(c.db, c.box, 'telegram');
    const given = typeof b[SECRET_FIELD.telegram] === 'string' ? (b[SECRET_FIELD.telegram] as string).trim() : '';
    const token = given || cur.secret || '';
    if (!TG_TOKEN_RE.test(token)) return sendErr(c, 400, 'invalid', '입력값을 확인하세요.', { fields: { token: 'BotFather 가 준 「숫자:영문」 형식의 토큰을 넣으세요.' } });
    const r = await telegramGetMe(token);
    if (!r.ok) return sendErr(c, 502, 'getme_failed', r.err);
    if (!given && r.bot) saveChannel(c.db, c.box, 'telegram', { on: cur.on, config: { ...cur.config, bot: r.bot } });
    send(c.res, 200, { ok: true, bot: r.bot, name: r.name });
  },

  /** 기존 handleXxx 스타일의 진입점: 경로가 채널 API 이면 처리하고 true */
  async handle(c: ApiCtx): Promise<boolean> {
    const { method, path } = c;
    if (path !== '/api/notify/channels' && !path.startsWith('/api/notify/channels/')) return false;
    if (method === 'GET' && path === '/api/notify/channels') { await channelsApi.list(c); return true; }
    if (method === 'POST' && path === '/api/notify/channels/telegram/getme') { await channelsApi.getMe(c); return true; }
    const m = /^\/api\/notify\/channels\/([a-z]+)(\/test)?$/.exec(path);
    if (m && method === 'PUT' && !m[2]) { await channelsApi.put(c, m[1]!); return true; }
    if (m && method === 'POST' && m[2]) { await channelsApi.test(c, m[1]!); return true; }
    return false;
  },
};

/** 라우터가 `:param` 패턴 경로를 지원할 때 쓰는 등록 도우미 (app.ts 가 handle 을 직접 부르면 필요 없다) */
export interface ChannelRouter {
  route(method: 'GET' | 'PUT' | 'POST', pattern: string, handler: (c: ApiCtx, params: Record<string, string>) => Promise<void>): void;
}

export function registerChannelRoutes(router: ChannelRouter): void {
  router.route('GET', '/api/notify/channels', (c) => channelsApi.list(c));
  router.route('POST', '/api/notify/channels/telegram/getme', (c) => channelsApi.getMe(c));
  router.route('PUT', '/api/notify/channels/:type', (c, p) => channelsApi.put(c, p.type!));
  router.route('POST', '/api/notify/channels/:type/test', (c, p) => channelsApi.test(c, p.type!));
}
