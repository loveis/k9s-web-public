// 규칙 단위 테스트 공용 도우미: StateCtx·AuditCtx 를 행 목록으로 만든다
import type { AuditCountQuery, AuditCtx, AuditEvent, ClusterInfo, StateCtx } from '../../../server/src/notify/types.ts';

export const NOW = Date.UTC(2026, 11, 17, 3, 0, 0);
export const MIN = 60_000;
export const DAY = 86_400_000;

export const cluster = (o: Partial<ClusterInfo> = {}): ClusterInfo => ({ id: 'c1', name: 'dev-cluster', env: 'dev', failStreak: 0, lastErr: '', credNotAfter: null, ...o });

export function stateCtx(rows: Record<string, Record<string, any>[] | null>, o: Partial<StateCtx> & { usage?: Record<string, { used: number; cap: number }> } = {}): StateCtx {
  return {
    cluster: o.cluster ?? cluster(),
    rows: (k) => (rows[k] === undefined ? [] : rows[k]),
    mem: o.mem ?? new Map(),
    pvcUsage: (ns, n) => o.usage?.[`${ns}/${n}`] ?? null,
    kubeletStats: o.kubeletStats ?? true,
    metricsAvailable: o.metricsAvailable ?? true,
  } as StateCtx;
}

export const pod = (name: string, o: Record<string, any> = {}): Record<string, any> => ({
  uid: `u-${name}`, ns: 'app', name, deleting: false, phase: 'Running', status: 'Running', restarts: 0, lastTerm: null,
  ctn: [{ name: 'main', image: 'img:1', ready: true, restarts: 0, state: 'running', reason: '', req: { cpu: 100, mem: 128 }, lim: { cpu: 200, mem: 256 }, lastTerm: null }],
  pendingSince: null, sched: null, cpu: null, mem: null, ...o,
});

export function auditCtx(e: Partial<AuditEvent>, o: { cluster?: ClusterInfo | null; count?: (q: AuditCountQuery) => number } = {}): AuditCtx {
  const event: AuditEvent = { id: 10, t: NOW, u: 'kim.dev', act: 'login', tgt: '', ns: '', cl: '', res: 'ok', msg: '', ip: '10.0.0.1', ...e };
  return { event, cluster: o.cluster === undefined ? null : o.cluster, count: o.count ?? (() => 0) };
}
