// 알림 엔진 단위 테스트용 가짜 레지스트리·발송기·허브 (실제 클러스터 없이 정규화 행을 직접 넣는다)
import type { ClusterRegistry, ClusterRow } from '../../server/src/clusters/registry.ts';
import type { Db } from '../../server/src/db/db.ts';
import { NotifyEngine, type EngineDeps } from '../../server/src/notify/engine.ts';
import { savePolicy } from '../../server/src/notify/policy.ts';
import type { ChannelType, OutboundMsg } from '../../server/src/notify/types.ts';
import { DEFAULT_POLICY } from '../../shared/rules.js';

export type R = Record<string, any>;

export const clusterRow = (id: string, o: Partial<ClusterRow> = {}): ClusterRow => ({
  id, name: id, env: 'dev', descr: '', kubeconfig_enc: 'x', context: '', server_display: '', ro: 0, is_default: 0,
  fail_streak: 0, last_ok_at: Date.now(), last_err: null, created_at: 1, ...o,
});

/** kind → 행 목록을 돌려주는 가짜 레지스트리. 모든 종류가 ready 이고 모르는 종류는 빈 목록이다. */
export class FakeRegistry {
  clusters: ClusterRow[];
  data = new Map<string, Record<string, R[]>>();
  constructor(clusters: ClusterRow[]) { this.clusters = clusters; }
  set(cid: string, kind: string, rows: R[]): void { this.data.set(cid, { ...(this.data.get(cid) ?? {}), [kind]: rows }); }
  rows(): ClusterRow[] { return this.clusters; }
  row(id: string): ClusterRow | undefined { return this.clusters.find((c) => c.id === id); }
  runtime(cid: string): unknown {
    const rows = this.data.get(cid) ?? {};
    return {
      kc: {}, client: { getJson: async () => { throw new Error('no stats'); } },
      store: {
        metricsAvailable: true, startAlwaysOn: () => undefined,
        get: (kind: string) => ({ state: 'ready', rows: new Map((rows[kind] ?? []).map((r) => [r.uid, r])) }),
      },
    };
  }
  asRegistry(): ClusterRegistry { return this as unknown as ClusterRegistry; }
}

export class FakeDeliverer {
  calls: { type: ChannelType; msg: OutboundMsg }[] = [];
  fail = new Set<string>();
  fn = async (type: ChannelType, msg: OutboundMsg): Promise<{ ok: boolean; err?: string }> => {
    this.calls.push({ type, msg });
    return this.fail.has(type) ? { ok: false, err: 'boom' } : { ok: true };
  };
}

export class FakeHub {
  pushes: { user: string; n: any }[] = [];
  users: { id: string; role: 'admin' | 'user' }[] = [];
  pushInbox(build: (u: any) => unknown): void {
    for (const u of this.users) { const n = build({ ...u, name: u.id, email: '', tmp: 0, enabled: 1, mute: '{}', last_login_at: null, prev_login_at: null }); if (n) this.pushes.push({ user: u.id, n }); }
  }
}

/** 채널 설정: slack 을 켠다 */
export function enableChannel(db: Db, type: string, config: R = {}): void {
  db.prepare('INSERT INTO notify_channels (type, enabled, config) VALUES (?,1,?) ON CONFLICT(type) DO UPDATE SET enabled = 1, config = excluded.config').run(type, JSON.stringify(config));
}

export const crashPod = (name: string, o: R = {}): R => ({
  uid: `u-${name}`, ns: 'app', name, deleting: false, phase: 'Running', status: 'CrashLoopBackOff', restarts: 5, lastTerm: null,
  ctn: [{ name: 'main', image: 'img', ready: false, restarts: 5, state: 'waiting', reason: 'CrashLoopBackOff', req: {}, lim: {}, lastTerm: null }],
  pendingSince: null, sched: null, cpu: null, mem: null, ...o,
});
export const okPod = (name: string): R => crashPod(name, { status: 'Running', restarts: 0, ctn: [] });

export interface Harness { engine: NotifyEngine; reg: FakeRegistry; del: FakeDeliverer; hub: FakeHub; clock: { t: number } }

/** 엔진을 만든다 (타이머 없음, tick() 직접 호출). 정책은 조용한 시간을 끈 기본값이다. */
export function makeEngine(db: Db, o: { clock?: { t: number }; reg?: FakeRegistry; del?: FakeDeliverer; graceMs?: number; resolveDelayMs?: number; policy?: Partial<typeof DEFAULT_POLICY> } & Partial<EngineDeps> = {}): Harness {
  const clock = o.clock ?? { t: Date.UTC(2026, 11, 17, 3, 0, 0) };
  const reg = o.reg ?? new FakeRegistry([clusterRow('c1')]);
  const del = o.del ?? new FakeDeliverer();
  const hub = new FakeHub();
  savePolicy(db, { ...DEFAULT_POLICY, quiet: false, ...o.policy });
  const engine = new NotifyEngine({ db, registry: reg.asRegistry(), deliver: del.fn, hub, now: () => clock.t, tz: 'UTC', tickMs: 0, graceMs: o.graceMs ?? 0, resolveDelayMs: o.resolveDelayMs ?? 0, publicOrigin: 'http://k9s.test' });
  engine.start();
  return { engine, reg, del, hub, clock };
}

export const countRows = (db: Db, where = '1=1'): number => (db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE ${where}`).get() as { n: number }).n;
