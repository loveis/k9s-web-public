// 알림 채널 발송 계약 (알림 엔진과 채널 구현이 공유하는 타입)
export type ChannelType = 'slack' | 'telegram' | 'email' | 'webhook';

export interface OutboundMsg {
  id: number;
  rule: string;
  ruleName: string;
  sev: 'high' | 'mid' | 'low';
  state: 'firing' | 'resolved';
  cluster: string;
  clusterEnv: string;
  ns: string | null;
  target: string;
  title: string;
  body: string;
  cnt: number;
  firstT: number;
  lastT: number;
  link: string;
}

export type Deliverer = (type: ChannelType, msg: OutboundMsg) => Promise<{ ok: boolean; err?: string }>;

export const CHANNEL_TYPES: readonly ChannelType[] = ['slack', 'telegram', 'email', 'webhook'];
export const CHANNEL_LABEL: Record<ChannelType, string> = { slack: 'Slack', telegram: 'Telegram', email: '이메일', webhook: '웹훅' };
export const isChannelType = (s: string): s is ChannelType => (CHANNEL_TYPES as readonly string[]).includes(s);

export type Env = Record<string, string | undefined>;
export type SendResult = { ok: boolean; err?: string };

/** 채널 발송 함수가 받는 저장 설정: 비밀이 아닌 설정 + 복호화한 비밀 한 개 */
export interface ChannelCfg { on: boolean; config: Record<string, any>; secret: string | null }
