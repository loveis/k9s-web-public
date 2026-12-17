// notify_channels 행 읽기·쓰기와 입력 검증. 비밀은 secret_enc 에만(secretbox), 나머지 설정은 config JSON 에 둔다.
import { isEmail } from '../../../../shared/email-tpl.js';
import type { Db } from '../../db/db.ts';
import type { Secretbox } from '../../crypto/secretbox.ts';
import { SMTP_RE, parseSmtp } from './email.ts';
import { SLACK_URL_RE } from './slack.ts';
import { blockedHostReason } from './ssrf.ts';
import { TG_CHAT_RE, TG_TOKEN_RE } from './telegram.ts';
import type { ChannelCfg, ChannelType } from './types.ts';

type Obj = Record<string, any>;

/** 채널별로 암호화해 보관하는 비밀 필드 하나 (API 는 값을 돌려주지 않고 hasSecret 만 준다) */
export const SECRET_FIELD: Record<ChannelType, string> = { slack: 'url', telegram: 'token', email: 'pass', webhook: 'secret' };
const DEFAULTS: Record<ChannelType, Obj> = {
  slack: { chan: '' },
  telegram: { chat: '', fmt: 'html', silent: true, bot: '' },
  email: { smtp: '', sec: 'starttls', auth: true, login: '', from: '', fromName: 'k9s web 알림', to: '', user: true, digest: true, digestHour: 9 },
  webhook: { url: '', fmt: 'json' },
};
const aad = (t: ChannelType): string => `notify_channels.secret_enc.${t}`;

export interface Stored extends ChannelCfg { type: ChannelType; lastOkAt: number | null; lastErr: string | null }

export function loadChannel(db: Db, box: Secretbox, type: ChannelType): Stored {
  const r = db.prepare('SELECT enabled, config, secret_enc, last_ok_at, last_err FROM notify_channels WHERE type = ?').get(type) as
    { enabled: number; config: string; secret_enc: string | null; last_ok_at: number | null; last_err: string | null } | undefined;
  let cfg: Obj = {};
  try { cfg = r ? JSON.parse(r.config) : {}; } catch { /* 손상된 JSON 은 기본값으로 */ }
  return {
    type, on: !!r?.enabled, config: { ...DEFAULTS[type], ...cfg },
    secret: r?.secret_enc ? box.decrypt(r.secret_enc, aad(type)) : null, lastOkAt: r?.last_ok_at ?? null, lastErr: r?.last_err ?? null,
  };
}

/** secret 이 undefined 이면 기존 비밀 유지 */
export function saveChannel(db: Db, box: Secretbox, type: ChannelType, v: { on: boolean; config: Obj; secret?: string | null }): void {
  const enc = v.secret === undefined ? undefined : v.secret ? box.encrypt(v.secret, aad(type)) : null;
  db.prepare(`INSERT INTO notify_channels (type, enabled, config, secret_enc) VALUES (?,?,?,?)
    ON CONFLICT(type) DO UPDATE SET enabled = excluded.enabled, config = excluded.config${enc === undefined ? '' : ', secret_enc = excluded.secret_enc'}`)
    .run(type, v.on ? 1 : 0, JSON.stringify(v.config), enc ?? null);
}

export function markResult(db: Db, type: ChannelType, ok: boolean, err?: string, now = Date.now()): void {
  if (ok) db.prepare('INSERT INTO notify_channels (type, last_ok_at, last_err) VALUES (?,?,NULL) ON CONFLICT(type) DO UPDATE SET last_ok_at = excluded.last_ok_at, last_err = NULL').run(type, now);
  else db.prepare('INSERT INTO notify_channels (type, last_err) VALUES (?,?) ON CONFLICT(type) DO UPDATE SET last_err = excluded.last_err').run(type, (err ?? '').slice(0, 300));
}

/** API 응답용: 비밀 값은 빼고 hasSecret 만 */
export function channelView(s: Stored): Obj {
  return { type: s.type, on: s.on, ...s.config, hasSecret: !!s.secret, ok: s.lastOkAt, err: s.lastErr };
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

/** 요청 본문을 저장된 값 위에 덮어 정규화한다. 비밀 필드가 비었거나 없으면 기존 값을 유지한다. */
export function applyInput(type: ChannelType, cur: Stored, b: Obj): { on: boolean; config: Obj; secret: string | null } {
  const d = { ...cur.config };
  const c: Obj = { ...d };
  const pick = (k: string): void => { if (b[k] !== undefined) c[k] = str(b[k]); };
  const flag = (k: string): void => { if (b[k] !== undefined) c[k] = bool(b[k], !!d[k]); };
  if (type === 'slack') pick('chan');
  if (type === 'telegram') { pick('chat'); pick('fmt'); flag('silent'); pick('bot'); }
  if (type === 'email') {
    ['smtp', 'sec', 'login', 'from', 'fromName', 'to'].forEach(pick); ['auth', 'user', 'digest'].forEach(flag);
    if (b.digestHour !== undefined) c.digestHour = Number(b.digestHour);
  }
  if (type === 'webhook') { pick('url'); pick('fmt'); }
  const sv = b[SECRET_FIELD[type]];
  const secret = typeof sv === 'string' && sv.trim() ? sv.trim() : cur.secret;
  return { on: b.on === undefined ? cur.on : b.on === true, config: c, secret };
}

/** 디자인 chValidate 와 같은 규칙. 꺼진 채널은 검사하지 않는다. 반환: 필드 → 메시지 */
export function validateChannel(type: ChannelType, v: { on: boolean; config: Obj; secret: string | null }, o: { testMode?: boolean } = {}): Record<string, string> {
  const e: Record<string, string> = {};
  const c = v.config;
  if (!v.on) return e;
  if (type === 'slack') {
    if (!SLACK_URL_RE.test(v.secret ?? '')) e.url = 'https://hooks.slack.com/services/ 로 시작하는 주소를 넣으세요.';
    if (!/^#\S+$/.test(c.chan ?? '')) e.chan = '# 으로 시작하는 채널 이름을 넣으세요.';
  }
  if (type === 'email') {
    if (!SMTP_RE.test(c.smtp ?? '')) e.smtp = '호스트:포트 형식으로 넣으세요.';
    else { const why = blockedHostReason(parseSmtp(c.smtp).host); if (why) e.smtp = why; }
    if (!['starttls', 'ssl', 'none'].includes(c.sec)) e.sec = '보안 연결은 starttls, ssl, none 중 하나입니다.';
    else if (c.auth && c.sec === 'none') e.sec = '암호화 없이 보냅니다. 계정 비밀번호가 네트워크에 그대로 지나가므로 인증을 켠 채로는 「없음」을 쓸 수 없습니다. 사내 릴레이라면 인증을 끄세요.';
    if (c.auth && !str(c.login)) e.login = 'SMTP 계정을 넣으세요.';
    if (c.auth && !v.secret) e.pass = '비밀번호를 넣으세요.';
    if (!isEmail(c.from)) e.from = '보내는 주소를 이메일 형식으로 넣으세요. (SPF · DMARC 때문에 SMTP 계정과 같은 도메인을 권장)';
    const bad = String(c.to ?? '').split(',').map((s) => s.trim()).filter(Boolean).find((s) => !isEmail(s));
    if (bad) e.to = `이메일 형식이 아닙니다: ${bad}`;
    else if (!c.user && !str(c.to)) e.to = '받을 주소를 넣거나 「사용자 계정 이메일로도 보냄」을 켜세요.';
    if (!Number.isInteger(c.digestHour) || c.digestHour < 0 || c.digestHour > 23) e.digestHour = '요약 시각은 0~23 시입니다.';
  }
  if (type === 'telegram') {
    if (!TG_TOKEN_RE.test(v.secret ?? '')) e.token = 'BotFather 가 준 「숫자:영문」 형식의 토큰을 넣으세요.';
    if (!TG_CHAT_RE.test(c.chat ?? '')) e.chat = '숫자 chat ID(그룹은 -100…) 나 @채널이름 을 넣으세요.';
    if (c.fmt !== 'html' && c.fmt !== 'md') e.fmt = '형식은 html 또는 md 입니다.';
  }
  if (type === 'webhook') {
    const re = o.testMode ? /^https?:\/\/\S+$/ : /^https:\/\/\S+$/;
    if (!re.test(c.url ?? '')) e.url = 'https:// 로 시작하는 주소를 넣으세요.';
    else { let why: string | null = null; try { why = blockedHostReason(new URL(c.url).hostname); } catch { e.url = '주소 형식이 올바르지 않습니다.'; } if (why) e.url = why; }
    if (!['json', 'am', 'teams'].includes(c.fmt)) e.fmt = '형식은 json, am, teams 중 하나입니다.';
  }
  return e;
}
