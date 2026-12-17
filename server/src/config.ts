// 환경변수에서 서버 설정을 읽고 기동 전 안전 검사를 하는 모듈
import { resolve } from 'node:path';

export interface Config {
  nodeEnv: string;
  port: number;
  host: string;
  metricsPort: number;
  dbPath: string;
  publicOrigin: string | null;
  secureCookie: boolean;
  trustProxy: boolean;
  masterKeyB64: string | null;
  masterKeyId: string;
  initialAdminPw: string | null;
  fixture: boolean;
  /** 변경(exec·decode·apply·delete·pf-command)을 막는 네임스페이스 */
  protectedNs: string[];
}

type Env = Record<string, string | undefined>;

/** K9SWEB_FIXTURE 는 테스트 전용이므로 프로덕션에서는 기동을 거부한다. */
export function assertFixtureSafe(env: Env): void {
  if (env.K9SWEB_FIXTURE && env.NODE_ENV === 'production') {
    throw new Error('K9SWEB_FIXTURE 는 NODE_ENV=production 에서 사용할 수 없습니다.');
  }
}

/** 쉼표 목록. 미설정·빈 값이면 kube-system 만 (차트는 릴리스 네임스페이스를 더해 넘긴다). */
export function parseProtectedNs(v: string | undefined): string[] {
  const l = (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return l.length ? [...new Set(l)] : ['kube-system'];
}

export function loadConfig(env: Env = process.env): Config {
  assertFixtureSafe(env);
  const nodeEnv = env.NODE_ENV ?? 'development';
  const publicOrigin = env.PUBLIC_ORIGIN ? env.PUBLIC_ORIGIN.replace(/\/+$/, '') : null;
  if (nodeEnv === 'production' && !publicOrigin) {
    throw new Error('NODE_ENV=production 에서는 PUBLIC_ORIGIN 이 필요합니다 (CSRF Origin 검사 기준).');
  }
  return {
    nodeEnv,
    port: Number(env.PORT ?? 8080),
    host: env.HOST ?? '0.0.0.0',
    metricsPort: Number(env.METRICS_PORT ?? 9090),
    dbPath: resolve(env.DB_PATH ?? '.data/k9sweb.db'),
    publicOrigin,
    secureCookie: !!publicOrigin && publicOrigin.startsWith('https://'),
    trustProxy: env.TRUST_PROXY === '1',
    masterKeyB64: env.K9SWEB_MASTER_KEY ?? null,
    masterKeyId: env.K9SWEB_MASTER_KEY_ID ?? 'k1',
    initialAdminPw: env.INITIAL_ADMIN_PW ?? null,
    fixture: !!env.K9SWEB_FIXTURE,
    protectedNs: parseProtectedNs(env.K9SWEB_PROTECTED_NS),
  };
}
