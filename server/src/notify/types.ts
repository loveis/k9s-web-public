// 알림 엔진 공통 타입: 발송 계약(OutboundMsg·Deliverer), 규칙 입력(ctx)·결과(Finding), 알림 행

/* ── 채널 발송 계약 (channels 쪽이 구현하고 엔진은 주입받는다) ── */
export type ChannelType = 'slack' | 'telegram' | 'email' | 'webhook';
export interface OutboundMsg { id: number; rule: string; ruleName: string; sev: 'high' | 'mid' | 'low'; state: 'firing' | 'resolved'; cluster: string; clusterEnv: string; ns: string | null; target: string; title: string; body: string; cnt: number; firstT: number; lastT: number; link: string }
export type Deliverer = (type: ChannelType, msg: OutboundMsg) => Promise<{ ok: boolean; err?: string }>;

/* ── 규칙 ── */
import type { Row } from '../k8s/normalize/common.ts';

export type Sev = 'high' | 'mid' | 'low';
export type Params = Record<string, number>;

/** 규칙이 찾아낸 문제 한 건. 같은 (rule, cl, tgt, actor) 는 같은 알림으로 묶인다. */
export interface Finding {
  rule: string;
  /** 클러스터 id ('' = 클러스터와 무관) */
  cl: string;
  /** 대상 (예: pod/name) */
  tgt: string;
  ns: string;
  body: string;
  /** 작업한 사람 (recipients=actor 규칙) */
  actor?: string;
  /** 정책의 다시 알림 간격 대신 쓸 값 (cert 는 하루 한 번) */
  reAlertMs?: number;
}

export interface ClusterInfo {
  id: string; name: string; env: string;
  /** 연속 연결 실패 횟수 */
  failStreak: number; lastErr: string;
  /** kubeconfig 인증서·토큰 만료 시각 (ms), 모르면 null */
  credNotAfter: number | null;
}

/** 상태·사용량·연결 규칙의 입력. 순수 함수이므로 시간 흐름이 필요한 규칙은 mem 에 기록한다. */
export interface StateCtx {
  cluster: ClusterInfo;
  /** 정규화 행. 아직 동기화 전이거나 forbidden 이면 null */
  rows(kind: string): Row[] | null;
  /** 클러스터별 작업 메모 (규칙이 키 앞에 규칙 id 를 붙여 쓴다) */
  mem: Map<string, unknown>;
  /** kubelet stats 로 읽은 PVC 사용량 (없으면 null) */
  pvcUsage(ns: string, name: string): { used: number; cap: number } | null;
  /** kubelet stats 를 읽을 권한이 있는가 (null = 아직 모름) */
  kubeletStats: boolean | null;
  /** metrics-server 사용 가능 여부 (null = 아직 모름) */
  metricsAvailable: boolean | null;
}

export interface AuditEvent { id: number; t: number; u: string; act: string; tgt: string; ns: string; cl: string; res: 'ok' | 'deny' | 'fail'; msg: string; ip: string; /** 감사 행 detail (exec 의 phase 등) */ detail?: unknown }

export interface AuditCountQuery { u?: string; act?: string; res?: string; ip?: string; since: number; beforeId?: number }

/** 감사 훅 규칙의 입력 */
export interface AuditCtx {
  event: AuditEvent;
  /** 이벤트의 cl(클러스터 이름)에 해당하는 클러스터 (없으면 null) */
  cluster: ClusterInfo | null;
  count(q: AuditCountQuery): number;
}

export interface StateRule {
  id: string;
  /** 평가에 필요한 종류. 하나라도 준비되지 않았으면 이 클러스터에서는 평가를 건너뛴다 (해결 처리도 하지 않음). */
  needs: string[];
  evaluate(ctx: StateCtx, params: Params, now: number): Finding[];
  /** 지금 측정할 수 없는 이유 (측정 가능하면 null) */
  measurable?(ctx: StateCtx): string | null;
}
export interface AuditRule { id: string; evaluate(ctx: AuditCtx, params: Params, now: number): Finding[] }

/* ── 알림 행 ── */
export interface Notification {
  id: number; t: number; firstT: number; rule: string; sev: Sev; cl: string; tgt: string; ns: string;
  title: string; body: string; actor: string; state: 'firing' | 'resolved'; resolvedT: number | null; cnt: number;
  sentTo: string[]; dedupKey: string; lastSentT: number | null;
}
