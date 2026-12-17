// 종류 하나의 list→watch 루프. 정규화한 행만 보관하고 410·stall·주기 relist·네임스페이스 fallback 을 처리한다
import { K8sError, type KubeApi, type WatchEvent } from './client.ts';
import { listPath, type KindDef } from './kinds.ts';
import type { Row } from './normalize/common.ts';

export type LwState = 'idle' | 'syncing' | 'ready' | 'forbidden' | 'error';
export type LwEvent = { type: 'up' | 'del'; row: Row } | { type: 'state'; state: LwState };

export interface LwOptions {
  defaultNs?: string;
  /** 이 시간 동안 이벤트(bookmark 포함)가 없으면 watch 를 다시 건다 (기본 5분) */
  stallMs?: number;
  /** 주기 relist (기본 30분) */
  relistMs?: number;
  /** 오류 뒤 재시도 간격 (기본 3초, 최대 30초까지 두 배) */
  retryMs?: number;
  now?: () => number;
  onRelist?: (reason: string) => void;
}

export class ListWatch {
  readonly kind: KindDef;
  rows = new Map<string, Row>();
  state: LwState = 'idle';
  /** '' = 클러스터 범위, 그 외 = 네임스페이스 fallback 범위 */
  scope = '';
  lastEventAt = 0;
  relists: Record<string, number> = {};
  private rv = new Map<string, string>();
  private listRv = '';
  private listeners = new Set<(e: LwEvent) => void>();
  private ac: AbortController | null = null;
  private stopped = true;
  private api: KubeApi;
  private o: Required<Omit<LwOptions, 'onRelist'>> & { onRelist?: (r: string) => void };
  private readyWaiters: (() => void)[] = [];

  constructor(api: KubeApi, kind: KindDef, opts: LwOptions = {}) {
    this.api = api; this.kind = kind;
    this.o = { defaultNs: opts.defaultNs ?? 'default', stallMs: opts.stallMs ?? 300_000, relistMs: opts.relistMs ?? 1_800_000, retryMs: opts.retryMs ?? 3000, now: opts.now ?? Date.now, onRelist: opts.onRelist };
  }

  on(fn: (e: LwEvent) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(e: LwEvent): void { for (const fn of this.listeners) { try { fn(e); } catch { /* 구독자 오류는 격리 */ } } }
  private setState(s: LwState): void {
    if (this.state === s) return;
    this.state = s; this.emit({ type: 'state', state: s });
    if (s === 'ready' || s === 'forbidden') { const w = this.readyWaiters.splice(0); w.forEach((f) => f()); }
  }

  get running(): boolean { return !this.stopped; }
  lastEventAgeSeconds(): number { return this.lastEventAt ? Math.max(0, (this.o.now() - this.lastEventAt) / 1000) : 0; }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.setState('syncing');
    void this.loop();
  }

  stop(): void {
    this.stopped = true;
    this.ac?.abort();
    this.setState('idle');
    this.readyWaiters.splice(0).forEach((f) => f());
  }

  /** 첫 list 가 끝날 때까지 기다린다 (시간 초과해도 resolve). */
  whenSettled(timeoutMs = 10_000): Promise<LwState> {
    if (this.state === 'ready' || this.state === 'forbidden') return Promise.resolve(this.state);
    return new Promise((res) => {
      const t = setTimeout(() => res(this.state), timeoutMs);
      this.readyWaiters.push(() => { clearTimeout(t); res(this.state); });
    });
  }

  snapshot(ns?: string): Row[] {
    const all = [...this.rows.values()];
    return ns && ns !== 'all' && this.kind.namespaced ? all.filter((r) => r.ns === ns) : all;
  }

  /** 외부(metrics 등)에서 행 일부를 바꾼다. 달라졌을 때만 up 을 보낸다. */
  patch(uid: string, partial: Record<string, unknown>): void {
    const r = this.rows.get(uid);
    if (!r) return;
    if (Object.entries(partial).every(([k, v]) => JSON.stringify(r[k]) === JSON.stringify(v))) return;
    Object.assign(r, partial);
    this.emit({ type: 'up', row: r });
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((res) => {
      const t = setTimeout(res, ms);
      this.ac?.signal.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true });
    });
  }

  private countRelist(reason: string): void {
    this.relists[reason] = (this.relists[reason] ?? 0) + 1;
    this.o.onRelist?.(reason);
  }

  private async loop(): Promise<void> {
    let delay = this.o.retryMs;
    let reason = 'initial';
    while (!this.stopped) {
      this.ac = new AbortController();
      try {
        await this.list(reason);
        delay = this.o.retryMs;
        reason = await this.watchUntilRelist();
      } catch (e) {
        if (this.stopped) break;
        if (e instanceof K8sError && e.status === 403) {
          if (this.kind.namespaced && this.scope === '') { this.scope = this.o.defaultNs; reason = 'forbidden-fallback'; continue; }
          this.setState('forbidden');
          await this.sleep(Math.max(delay, 60_000));
          this.scope = ''; reason = 'retry';
          continue;
        }
        if (this.state === 'syncing') this.setState('error');
        reason = 'error';
        await this.sleep(delay);
        delay = Math.min(delay * 2, 30_000);
      }
    }
  }

  private async list(reason: string): Promise<void> {
    if (reason !== 'initial') this.countRelist(reason);
    const path = listPath(this.kind, this.scope || undefined);
    const fresh = new Map<string, Row>(), freshRv = new Map<string, string>();
    let cont = '', listRv = '';
    do {
      const q: Record<string, string> = { limit: '500' };
      if (cont) q.continue = cont;
      const res = await this.api.getJson(path, q);
      for (const o of res.items ?? []) {
        const row = this.build(o, this.rows.get(o.metadata?.uid));
        if (row) { fresh.set(row.uid, row); freshRv.set(row.uid, o.metadata?.resourceVersion ?? ''); }
      }
      cont = res.metadata?.continue ?? '';
      listRv = res.metadata?.resourceVersion ?? listRv;
    } while (cont);
    const had = this.state === 'ready';
    const old = this.rows;
    this.rows = fresh;
    const oldRv = this.rv;
    this.rv = freshRv;
    this.listRv = listRv;
    this.lastEventAt = this.o.now();
    if (had) {
      for (const [uid, r] of fresh) if (oldRv.get(uid) !== freshRv.get(uid)) this.emit({ type: 'up', row: r });
      for (const [uid, r] of old) if (!fresh.has(uid)) this.emit({ type: 'del', row: r });
    }
    this.setState('ready');
  }

  private build(o: any, prev?: Row): Row | null {
    const row = this.kind.normalize(o, prev);
    if (this.kind.maxAgeMs && this.o.now() - (row.last ?? row.born) > this.kind.maxAgeMs) return null;
    return row;
  }

  /** watch 를 걸고 relist 가 필요한 이유를 돌려준다. stall 이면 같은 resourceVersion 으로 watch 만 다시 건다. */
  private async watchUntilRelist(): Promise<string> {
    const startedAt = this.o.now();
    for (;;) {
      if (this.stopped) return 'stopped';
      const ac = new AbortController();
      this.ac = ac;
      let cause = '';
      const tick = setInterval(() => {
        const t = this.o.now();
        if (t - startedAt >= this.o.relistMs) { cause = 'periodic'; ac.abort(); }
        else if (t - this.lastEventAt >= this.o.stallMs) { cause = 'stall'; ac.abort(); }
      }, Math.max(10, Math.min(this.o.stallMs, this.o.relistMs) / 4));
      try {
        await this.api.watch(listPath(this.kind, this.scope || undefined),
          { resourceVersion: this.listRv, allowWatchBookmarks: 'true', timeoutSeconds: '600' },
          (e) => { if (!this.onEvent(e)) { cause = 'gone'; ac.abort(); } }, ac.signal);
      } catch (e) {
        if (e instanceof K8sError && e.status === 410) return 'gone';
        if (e instanceof K8sError && e.status === 403) throw e;
        if (!cause) cause = 'error';
      } finally { clearInterval(tick); }
      if (this.stopped) return 'stopped';
      if (cause === 'gone' || cause === 'periodic') return cause;
      if (cause === 'error') { await this.sleep(this.o.retryMs); if (this.stopped) return 'stopped'; }
      if (cause === 'stall') this.countRelist('stall-rewatch');
      this.lastEventAt = this.o.now();
      // 서버가 정상 종료했거나 stall 이면 같은 rv 로 다시 watch
    }
  }

  /** false 를 돌려주면 relist 필요 (410). */
  private onEvent(e: WatchEvent): boolean {
    this.lastEventAt = this.o.now();
    if (e.type === 'ERROR') return e.object?.code === 410 ? false : true;
    const rv = e.object?.metadata?.resourceVersion;
    if (rv) this.listRv = rv;
    if (e.type === 'BOOKMARK') return true;
    const uid: string = e.object?.metadata?.uid;
    if (!uid) return true;
    if (e.type === 'DELETED') {
      const old = this.rows.get(uid);
      this.rows.delete(uid); this.rv.delete(uid);
      if (old) this.emit({ type: 'del', row: old });
      return true;
    }
    const row = this.build(e.object, this.rows.get(uid));
    if (!row) {
      const old = this.rows.get(uid);
      if (old) { this.rows.delete(uid); this.rv.delete(uid); this.emit({ type: 'del', row: old }); }
      return true;
    }
    this.rows.set(uid, row); this.rv.set(uid, rv ?? '');
    this.emit({ type: 'up', row });
    return true;
  }
}
