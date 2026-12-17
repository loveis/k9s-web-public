// 감사 로그 분류(ACAT)와 동작 33종(AACT)의 단일 출처 — 서버 조회·CSV 와 브라우저 표시가 같이 쓴다
export const ACAT = { auth: ['로그인', 'run'], res: ['리소스 변경', 'warn'], access: ['접근·조회', ''], admin: ['관리', 'bad'] };

export const AACT = {
  login: ['로그인', 'auth'], 'login-fail': ['로그인 실패', 'auth'], locked: ['로그인 잠금', 'auth'], logout: ['로그아웃', 'auth'], password: ['비밀번호 변경', 'auth'],
  delete: ['삭제', 'res'], scale: ['스케일', 'res'], restart: ['재시작', 'res'], apply: ['YAML 적용', 'res'], trigger: ['수동 실행', 'res'], suspend: ['중지·재개', 'res'], cordon: ['cordon', 'res'],
  exec: ['셸 명령', 'access'], decode: ['Secret 값 보기', 'access'], 'port-forward': ['포트포워드', 'access'], switch: ['클러스터 전환', 'access'],
  'cluster-add': ['클러스터 추가', 'admin'], 'cluster-edit': ['클러스터 편집', 'admin'], 'cluster-delete': ['클러스터 삭제', 'admin'], 'cluster-ro': ['읽기 전용 설정', 'admin'], 'cluster-default': ['기본 클러스터', 'admin'],
  'user-add': ['사용자 추가', 'admin'], 'user-edit': ['사용자 편집', 'admin'], 'user-grant': ['클러스터 권한', 'admin'], 'user-role': ['역할 변경', 'admin'], 'user-onoff': ['사용 중지·재개', 'admin'], 'user-reset': ['비밀번호 초기화', 'admin'], 'user-delete': ['사용자 삭제', 'admin'],
  'notify-rule': ['알림 규칙', 'admin'], 'notify-channel': ['알림 채널', 'admin'], 'notify-policy': ['알림 정책', 'admin'], 'notify-test': ['테스트 알림', 'admin'], 'notify-resolve': ['알림 해결 처리', 'admin'],
};

/** 동작의 분류 (표에 없으면 access — 디자인 audCat 과 같음) */
export const audCat = (act) => (AACT[act] ?? [, 'access'])[1];
/** 동작의 한글 라벨 (표에 없으면 act 그대로) */
export const audLbl = (act) => (AACT[act] ?? [act])[0];
/** 분류에 속한 act 목록 */
export const actsOf = (cat) => Object.keys(AACT).filter((a) => AACT[a][1] === cat);
