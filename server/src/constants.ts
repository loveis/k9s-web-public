// 서버 전역 상수 (감사 보존 기간 등 여러 모듈이 공유하는 값의 단일 출처)

/** 감사 로그 보존 일수. 마이그레이션이 트리거 SQL 에 이 값을 넣는다 (db/migrate.ts 의 {{AUDIT_RETENTION_DAYS}} 치환). */
export const AUDIT_RETENTION_DAYS = 365;

/** 로그인 실패 한도와 잠금 시간 (디자인 LG 1575). */
export const LOGIN_MAX_FAILS = 5;
export const LOGIN_LOCK_MS = 30_000;
/** 같은 (계정, IP) 가 다시 잠길 때마다 잠금 시간이 2배가 된다. 상한과, 이 시간 동안 잠금이 없으면 횟수를 잊는다. */
export const LOGIN_LOCK_MAX_MS = 15 * 60_000;
export const LOGIN_LOCK_DECAY_MS = 60 * 60_000;
/** IP 토큰 버킷 용량. 잠금 한도(LOGIN_MAX_FAILS)보다 작아야 한 IP 가 잠금 전에 먼저 속도 제한에 걸린다. */
export const LOGIN_IP_BUCKET = 4;

/** 세션 idle 만료. 기본 12시간, "로그인 상태 유지" 30일. */
export const SESSION_IDLE_MS = 12 * 3600_000;
export const SESSION_KEEP_MS = 30 * 24 * 3600_000;
/** 세션 절대 만료 (생성 시점 기준, 슬라이딩으로 늘어나지 않는다). keep 이 아니면 7일, keep 이면 30일. */
export const SESSION_ABS_MS = 7 * 24 * 3600_000;
export const SESSION_KEEP_ABS_MS = 30 * 24 * 3600_000;

export const SESSION_COOKIE = 'k9s_sid';
/** Secure 쿠키는 __Host- 접두사(Path=/, Domain 없음, Secure 필수)를 써서 하위 도메인의 쿠키 덮어쓰기를 막는다. */
export const SESSION_COOKIE_HOST = '__Host-k9s_sid';
export const CSRF_HEADER = 'x-k9s-req';
