// 알림 규칙 22개의 카탈로그(id·분류·문구·기본값·파라미터 범위)와 공통 정책 기본값 — 서버와 브라우저가 함께 쓰는 단일 출처
export const CATEGORIES = { state: '클러스터 상태', usage: '사용량', conn: '연결', sec: '보안', job: '내 작업' };
export const SEVERITIES = { high: ['높음', 'bad'], mid: ['보통', 'warn'], low: ['낮음', 'wait'] };
export const RECIPIENTS = { perm: '그 클러스터 권한자', edit: '읽기·쓰기 권한자', admin: '관리자만', actor: '작업한 사람' };
/** 규칙이 고를 수 있는 전달 채널 (app 은 항상 보냄) */
export const CHANNEL_KEYS = ['app', 'browser', 'slack', 'telegram', 'email', 'webhook'];
export const PFD_UNMEASURABLE = '측정 불가 — kubectl 명령 복사 방식';

const rule = (id, cat, sev, name, cond, o = {}) => {
  const to = o.to || (cat === 'sec' || cat === 'conn' ? 'admin' : cat === 'job' ? 'actor' : 'perm');
  const ch = ['browser', 'slack', 'telegram', 'email', 'webhook'].filter((k) => ({
    browser: sev === 'high', slack: sev !== 'low' && cat !== 'job', email: cat === 'sec' && sev === 'high', telegram: sev === 'high', webhook: false,
  })[k]);
  return { id, cat, sev, name, cond, on: o.on ?? true, p: o.p || {}, pf: o.pf || [], to, ch, ex: o.ex || '', scoped: ['state', 'usage', 'conn'].includes(cat), unmeasurable: o.unmeasurable || null };
};

/** pf: [파라미터, 단위, 최소, 최대] */
export const RULES = [
  rule('crash', 'state', 'high', '파드 재시작 반복', 'CrashLoopBackOff 이거나 {min}분 안에 {n}번 넘게 재시작', { p: { n: 3, min: 10 }, pf: [['n', '번', 1, 50], ['min', '분', 1, 120]], ex: 'pod/agent-runtime-gvm6rh64p9-bmmgq CrashLoopBackOff · 10분 안에 5번 재시작' }),
  rule('img', 'state', 'high', '이미지 받기 실패', 'ImagePullBackOff · ErrImagePull', { ex: 'pod/udf-sandbox-6f9c7d-x2kq ImagePullBackOff — registry.acme.local/udf:2.1 을 찾을 수 없음' }),
  rule('oom', 'state', 'high', '메모리 부족으로 종료', '컨테이너가 OOMKilled 로 종료됨', { ex: 'pod/opensearch-2 컨테이너 opensearch OOMKilled (limit 2Gi)' }),
  rule('pend', 'state', 'mid', '파드 Pending 지속', 'Pending 상태가 {min}분 넘게 이어짐', { p: { min: 5 }, pf: [['min', '분', 1, 120]], ex: 'pod/risk-engine-bdbvc49kbh-gd42x 12분째 Pending — 0/4 nodes available: Insufficient memory' }),
  rule('roll', 'state', 'high', '롤아웃 실패 · 레플리카 부족', '준비된 레플리카가 원하는 수보다 적은 상태가 {min}분 이어짐', { p: { min: 10 }, pf: [['min', '분', 1, 120]], ex: 'deployment/agent-runtime 준비 1/2 · 10분째 진행 안 됨' }),
  rule('job', 'state', 'mid', 'Job 실패', 'Job 이 backoffLimit 까지 실패함', { ex: 'job/report-daily-29038120 실패 (backoffLimit 3 도달)' }),
  rule('cron', 'state', 'mid', 'CronJob 실행 놓침', '예정 시각에서 {min}분 지나도 실행되지 않음', { p: { min: 15 }, pf: [['min', '분', 1, 240]], ex: 'cronjob/report-daily 02:00 실행을 놓침 (지금 02:15)' }),
  rule('node', 'state', 'high', '노드 NotReady · 압박', 'NotReady 이거나 MemoryPressure · DiskPressure', { ex: 'node/wk-03 NotReady — kubelet 응답 없음 (2분)' }),
  rule('pvc', 'state', 'mid', 'PVC 용량', '사용량이 {pct}% 이상', { p: { pct: 90 }, pf: [['pct', '%', 50, 99]], ex: 'pvc/data-opensearch-0 사용량 92% (46Gi / 50Gi)' }),
  rule('cert', 'state', 'mid', 'TLS 인증서 만료', '만료 {d}일 전부터 하루 한 번', { p: { d: 30 }, pf: [['d', '일', 1, 90]], ex: 'secret/portal-tls (ingress web-portal) 12일 뒤 만료' }),
  rule('cpu', 'usage', 'low', 'CPU 사용량 높음', 'limit 의 {pct}% 넘는 상태가 {min}분 이어짐', { on: false, p: { pct: 90, min: 10 }, pf: [['pct', '%', 50, 100], ['min', '분', 1, 120]], ex: 'pod/opensearch-2 CPU 132% of request · 15분째' }),
  rule('mem', 'usage', 'mid', '메모리 사용량 높음', 'limit 의 {pct}% 넘는 상태가 {min}분 이어짐', { p: { pct: 90, min: 10 }, pf: [['pct', '%', 50, 100], ['min', '분', 1, 120]], ex: 'pod/postgres-0 메모리 limit 의 93% · 10분째' }),
  rule('conn', 'conn', 'high', '클러스터 연결 실패', 'API 서버에 {n}번 연속 연결하지 못함', { p: { n: 3 }, pf: [['n', '번', 1, 20]], ex: 'local-kind 연결 실패 — dial tcp 127.0.0.1:50443: connection refused' }),
  rule('cred', 'conn', 'mid', '접속 인증서 · 토큰 만료', 'kubeconfig 인증서나 토큰 만료 {d}일 전', { p: { d: 14 }, pf: [['d', '일', 1, 90]], ex: 'acme-dev-cluster 서비스어카운트 토큰 9일 뒤 만료' }),
  rule('lfail', 'sec', 'high', '로그인 실패 반복', '같은 아이디로 {n}번 넘게 실패하거나 잠김', { p: { n: 5 }, pf: [['n', '번', 2, 20]], ex: 'admin 로그인 5번 실패 → 30초 잠금 (10.20.9.77)' }),
  rule('newip', 'sec', 'low', '처음 보는 IP 로그인', '최근 {d}일 동안 쓰지 않은 IP 에서 로그인', { on: false, p: { d: 30 }, pf: [['d', '일', 1, 365]], ex: 'lee.ops 가 처음 보는 IP 10.30.4.18 에서 로그인' }),
  rule('prodw', 'sec', 'mid', '운영 클러스터 쓰기 작업', 'PROD 클러스터에서 삭제 · 스케일 · 재시작 · YAML 적용', { ex: 'lee.ops 가 acme-prod-cluster 에서 pod/collector-7fwv2jxmzb-qqknb 삭제' }),
  rule('secret', 'sec', 'mid', '민감 정보 접근', 'Secret 값 보기, 운영 파드에서 셸 실행', { ex: 'lee.ops 가 secret/db-credentials 값을 열어 봄 (acme-prod)' }),
  rule('perm', 'sec', 'mid', '권한 · 역할 변경', '사용자 권한, 관리자 역할, 클러스터 읽기 전용 설정이 바뀜', { ex: 'admin 이 kim.dev 의 local-kind 권한을 없음 → 읽기·쓰기 로 바꿈' }),
  rule('deny', 'sec', 'low', '권한 거부 반복', '같은 사용자가 {min}분 안에 {n}번 넘게 거부됨', { p: { n: 3, min: 10 }, pf: [['n', '번', 1, 50], ['min', '분', 1, 120]], ex: 'kim.dev 10분 안에 삭제 4번 거부 (보기 권한만)' }),
  rule('mine', 'job', 'low', '내 작업 결과', '내가 시작한 재시작 · 스케일 · 수동 실행이 끝나거나 실패함', { ex: 'deployment/api-gateway 롤링 재시작 완료 (3/3 준비)' }),
  rule('pfd', 'job', 'low', '포트포워드 끊김', '열어 둔 포트포워드 연결이 끊어짐', { ex: 'svc/postgres localhost:5432 → 5432 연결 끊김', unmeasurable: PFD_UNMEASURABLE }),
];

export const RULE_BY_ID = Object.fromEntries(RULES.map((r) => [r.id, r]));

/** 공통 정책 기본값 (grp: 묶는 분, re: 다시 알림 분, qf/qt: 서버 TZ 의 HH:MM) */
export const DEFAULT_POLICY = { grp: 10, re: 60, resolve: true, quiet: true, qf: '22:00', qt: '08:00', qhigh: true, self: true };

/** 알림함 보존 상한 (서버 전체) */
export const INBOX_MAX = 300;
