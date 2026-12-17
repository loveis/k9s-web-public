// 클러스터 하나의 정규화 store: 종류별 ListWatch 를 지연 기동·수명 관리하고 metrics-server 수치를 합친다
import type { KubeApi } from './client.ts';
import { KINDS } from './kinds.ts';
import { ListWatch, type LwOptions } from './listwatch.ts';
import { cpuM, memMi } from './normalize/common.ts';
import { log } from '../log.ts';

/** 알림 엔진이 쓰는 종류는 구독자가 없어도 항상 켠다 (P6 에서 사용). */
export const ALWAYS_ON = ['pods', 'deploy', 'sts', 'ds', 'rs', 'jobs', 'cronjobs', 'nodes', 'pvc', 'events', 'secrets'];
const IDLE_STOP_MS = 5 * 60_000;
const METRICS_MS = 15_000;

export class ClusterStore {
  readonly cid: string;
  private api: KubeApi;
  private lws = new Map<string, ListWatch>();
  private refs = new Map<string, number>();
  private idle = new Map<string, ReturnType<typeof setTimeout>>();
  private opts: LwOptions;
  private metricsTimer: ReturnType<typeof setInterval> | null = null;
  /** metrics-server 가 없으면 false (cpu/mem 은 null 유지) */
  metricsAvailable: boolean | null = null;
  private alwaysOn: boolean;

  constructor(cid: string, api: KubeApi, opts: LwOptions = {}, o: { alwaysOn?: boolean; idleStopMs?: number } = {}) {
    this.cid = cid; this.api = api; this.opts = opts; this.alwaysOn = o.alwaysOn ?? false;
    this.idleMs = o.idleStopMs ?? IDLE_STOP_MS;
  }
  private idleMs: number;

  /** 종류를 켜고(없으면 생성) 구독 수를 올린다. 반환된 함수로 해제. */
  acquire(kind: string): { lw: ListWatch; release: () => void } {
    const def = KINDS[kind];
    if (!def) throw new Error(`unknown kind ${kind}`);
    let lw = this.lws.get(kind);
    if (!lw) {
      lw = new ListWatch(this.api, def, { ...this.opts, onRelist: (r) => this.relistCounts.set(`${kind}\u0000${r}`, (this.relistCounts.get(`${kind}\u0000${r}`) ?? 0) + 1) });
      this.lws.set(kind, lw);
    }
    clearTimeout(this.idle.get(kind)); this.idle.delete(kind);
    if (!lw.running) lw.start();
    this.refs.set(kind, (this.refs.get(kind) ?? 0) + 1);
    this.ensureMetrics();
    let released = false;
    return {
      lw, release: () => {
        if (released) return; released = true;
        const n = (this.refs.get(kind) ?? 1) - 1;
        this.refs.set(kind, n);
        if (n <= 0 && !(this.alwaysOn && ALWAYS_ON.includes(kind))) {
          this.idle.set(kind, setTimeout(() => { this.lws.get(kind)?.stop(); this.idle.delete(kind); this.maybeStopMetrics(); }, this.idleMs));
        }
      },
    };
  }
  readonly relistCounts = new Map<string, number>();

  get(kind: string): ListWatch | undefined { return this.lws.get(kind); }
  all(): [string, ListWatch][] { return [...this.lws.entries()]; }

  startAlwaysOn(): void { if (this.alwaysOn) for (const k of ALWAYS_ON) this.acquire(k); }

  private ensureMetrics(): void {
    if (this.metricsTimer) return;
    this.metricsTimer = setInterval(() => { void this.pollMetrics(); }, METRICS_MS);
    this.metricsTimer.unref();
    void this.pollMetrics();
  }
  private maybeStopMetrics(): void {
    if ([...this.lws.values()].some((l) => l.running) || !this.metricsTimer) return;
    clearInterval(this.metricsTimer); this.metricsTimer = null;
  }

  /** metrics.k8s.io 를 읽어 pods/nodes 행에 cpu(m)·mem(Mi) 를 넣는다. 없으면 null 로 둔다. */
  async pollMetrics(): Promise<void> {
    const pods = this.lws.get('pods'), nodes = this.lws.get('nodes');
    if (!pods?.running && !nodes?.running) return;
    try {
      if (nodes?.running) {
        const res = await this.api.getJson('/apis/metrics.k8s.io/v1beta1/nodes');
        const by = new Map<string, any>((res.items ?? []).map((i: any) => [i.metadata.name, i.usage]));
        for (const r of nodes.rows.values()) { const u = by.get(r.name); nodes.patch(r.uid, { cpu: u ? cpuM(u.cpu) : null, mem: u ? memMi(u.memory) : null }); }
      }
      if (pods?.running) {
        const res = await this.api.getJson('/apis/metrics.k8s.io/v1beta1/pods');
        const by = new Map<string, { cpu: number; mem: number }>();
        for (const i of res.items ?? []) {
          let cpu = 0, mem = 0;
          for (const c of i.containers ?? []) { cpu += cpuM(c.usage?.cpu) ?? 0; mem += memMi(c.usage?.memory) ?? 0; }
          by.set(`${i.metadata.namespace}/${i.metadata.name}`, { cpu: Math.round(cpu), mem });
        }
        for (const r of pods.rows.values()) { const u = by.get(`${r.ns}/${r.name}`); pods.patch(r.uid, { cpu: u?.cpu ?? null, mem: u?.mem ?? null }); }
      }
      this.metricsAvailable = true;
    } catch (e) {
      if (this.metricsAvailable !== false) log('info', 'metrics-server 사용 불가 (cpu/mem 은 null)', { cluster: this.cid, err: e instanceof Error ? e.message : String(e) });
      this.metricsAvailable = false;
      for (const lw of [pods, nodes]) for (const r of lw?.rows.values() ?? []) if (r.cpu != null || r.mem != null) lw!.patch(r.uid, { cpu: null, mem: null });
    }
  }

  stop(): void {
    for (const t of this.idle.values()) clearTimeout(t);
    this.idle.clear();
    for (const lw of this.lws.values()) lw.stop();
    if (this.metricsTimer) clearInterval(this.metricsTimer);
    this.metricsTimer = null;
  }

  /** Prometheus 텍스트 줄 */
  metricLines(): string[] {
    const out: string[] = [];
    for (const [kind, lw] of this.lws) {
      out.push(`k9sweb_informer_last_event_age_seconds{cluster="${this.cid}",kind="${kind}"} ${lw.lastEventAgeSeconds().toFixed(3)}`);
      out.push(`k9sweb_informer_rows{cluster="${this.cid}",kind="${kind}"} ${lw.rows.size}`);
    }
    for (const [k, n] of this.relistCounts) { const [kind, reason] = k.split('\u0000'); out.push(`k9sweb_informer_relists_total{cluster="${this.cid}",kind="${kind}",reason="${reason}"} ${n}`); }
    return out;
  }
}
