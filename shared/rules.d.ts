export type Sev = 'high' | 'mid' | 'low';
export type Cat = 'state' | 'usage' | 'conn' | 'sec' | 'job';
export type Recipient = 'perm' | 'edit' | 'admin' | 'actor';
export type ChannelKey = 'app' | 'browser' | 'slack' | 'telegram' | 'email' | 'webhook';

export interface RuleDef {
  id: string;
  cat: Cat;
  sev: Sev;
  name: string;
  /** `{키}` 자리에 파라미터 값이 들어가는 조건 문구 */
  cond: string;
  on: boolean;
  /** 기본 파라미터 */
  p: Record<string, number>;
  /** [파라미터, 단위, 최소, 최대] */
  pf: [string, string, number, number][];
  to: Recipient;
  /** 기본으로 켜는 외부 채널 (app 은 항상) */
  ch: ChannelKey[];
  ex: string;
  /** 클러스터 범위(scope)를 고를 수 있는 분류인가 */
  scoped: boolean;
  /** 측정할 수 없는 규칙의 사유 (pfd) */
  unmeasurable: string | null;
}

export interface Policy { grp: number; re: number; resolve: boolean; quiet: boolean; qf: string; qt: string; qhigh: boolean; self: boolean }

export const CATEGORIES: Record<Cat, string>;
export const SEVERITIES: Record<Sev, [string, string]>;
export const RECIPIENTS: Record<Recipient, string>;
export const CHANNEL_KEYS: ChannelKey[];
export const PFD_UNMEASURABLE: string;
export const RULES: RuleDef[];
export const RULE_BY_ID: Record<string, RuleDef>;
export const DEFAULT_POLICY: Policy;
export const INBOX_MAX: number;
