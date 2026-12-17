// 클러스터 레지스트리: kubeconfig 암호화 저장, 런타임(K8sClient+store) 생성, 연결 상태(fail_streak 등) 추적
import { randomBytes } from 'node:crypto';
import type { Db } from '../db/db.ts';
import type { Secretbox } from '../crypto/secretbox.ts';
import { K8sClient } from '../k8s/client.ts';
import { ClusterStore } from '../k8s/store.ts';
import { loadSanitized, type SanitizedKc } from './kubeconfig.ts';
import { log } from '../log.ts';

export interface ClusterRow {
  id: string; name: string; env: string; descr: string; kubeconfig_enc: string; context: string; server_display: string;
  ro: number; is_default: number; fail_streak: number; last_ok_at: number | null; last_err: string | null; created_at: number;
}

export interface Runtime { client: K8sClient; store: ClusterStore; kc: SanitizedKc; ver: string; nodes: number | null; checkedAt: number | null }

export const kubeconfigAad = (id: string): string => `clusters.kubeconfig_enc.${id}`;

export interface TestResult { ok: boolean; version?: string; nodes?: number | null; err?: string }

/** /version 호출로 연결을 시험한다 (저장 안 함). */
export async function testConnection(kc: SanitizedKc): Promise<TestResult> {
  const c = new K8sClient(kc);
  try {
    const v = await c.request('GET', '/version', { timeoutMs: 8000 });
    let nodes: number | null = null;
    try { const n = await c.getJson('/api/v1/nodes', { limit: '1' }); nodes = (n.items?.length ?? 0) + (n.metadata?.remainingItemCount ?? 0); } catch { /* 노드 목록 권한이 없을 수 있음 */ }
    return { ok: true, version: v.gitVersion ?? '', nodes };
  } catch (e) {
    return { ok: false, err: e instanceof Error ? e.message : String(e) };
  } finally { c.close(); }
}

export class ClusterRegistry {
  private db: Db;
  private box: Secretbox;
  private rts = new Map<string, Runtime>();
  private listeners = new Set<(cid: string) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private alwaysOn: boolean;

  constructor(db: Db, box: Secretbox, o: { alwaysOn?: boolean } = {}) { this.db = db; this.box = box; this.alwaysOn = o.alwaysOn ?? false; }

  onChange(fn: (cid: string) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private notify(cid: string): void { for (const f of this.listeners) { try { f(cid); } catch { /* 격리 */ } } }

  row(cid: string): ClusterRow | undefined { return this.db.prepare('SELECT * FROM clusters WHERE id = ?').get(cid) as ClusterRow | undefined; }
  rows(): ClusterRow[] { return this.db.prepare('SELECT * FROM clusters ORDER BY created_at, id').all() as ClusterRow[]; }

  /** 런타임을 만든다 (저장된 kubeconfig 를 복호화하고 다시 정화 검사). 실패하면 null. */
  runtime(cid: string): Runtime | null {
    const have = this.rts.get(cid);
    if (have) return have;
    const row = this.row(cid);
    if (!row) return null;
    try {
      const kc = loadSanitized(this.box.decrypt(row.kubeconfig_enc, kubeconfigAad(cid)));
      const client = new K8sClient(kc);
      const store = new ClusterStore(cid, client, { defaultNs: kc.namespace }, { alwaysOn: this.alwaysOn });
      const rt: Runtime = { client, store, kc, ver: '', nodes: null, checkedAt: null };
      this.rts.set(cid, rt);
      return rt;
    } catch (e) {
      log('error', '클러스터 런타임 생성 실패', { cluster: cid, err: e instanceof Error ? e.message : String(e) });
      return null;
    }
  }

  dropRuntime(cid: string): void {
    const rt = this.rts.get(cid);
    if (!rt) return;
    rt.store.stop(); rt.client.close(); this.rts.delete(cid);
  }

  status(row: ClusterRow): 'ok' | 'fail' | 'wait' {
    return row.fail_streak > 0 ? 'fail' : row.last_ok_at ? 'ok' : 'wait';
  }

  /** 클라이언트에 보낼 모양 (kubeconfig·토큰은 포함하지 않는다). */
  view(row: ClusterRow, level: string): Record<string, unknown> {
    const rt = this.rts.get(row.id) ?? this.runtime(row.id);
    return {
      id: row.id, name: row.name, env: row.env, desc: row.descr, server: row.server_display, ctx: row.context,
      ns: rt?.kc.namespace ?? 'default', ver: rt?.ver ?? '', nodes: rt?.nodes ?? null,
      status: this.status(row), err: row.last_err ?? '', checked: rt?.checkedAt ?? row.last_ok_at,
      ro: !!row.ro, def: !!row.is_default, level,
    };
  }

  create(o: { name: string; env: string; desc: string; kc: SanitizedKc; ro: boolean; def: boolean }): ClusterRow {
    const id = 'c' + randomBytes(5).toString('hex');
    const enc = this.box.encrypt(JSON.stringify(o.kc), kubeconfigAad(id));
    const now = Date.now();
    this.db.transaction(() => {
      if (o.def) this.db.prepare('UPDATE clusters SET is_default = 0').run();
      this.db.prepare('INSERT INTO clusters (id,name,env,descr,kubeconfig_enc,context,server_display,ro,is_default,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(id, o.name, o.env, o.desc, enc, o.kc.context, o.kc.server, o.ro ? 1 : 0, o.def ? 1 : 0, now);
    })();
    return this.row(id)!;
  }

  replaceKubeconfig(cid: string, kc: SanitizedKc): void {
    this.db.prepare('UPDATE clusters SET kubeconfig_enc = ?, context = ?, server_display = ?, fail_streak = 0, last_err = NULL WHERE id = ?')
      .run(this.box.encrypt(JSON.stringify(kc), kubeconfigAad(cid)), kc.context, kc.server, cid);
    this.dropRuntime(cid);
  }

  remove(cid: string): void {
    this.dropRuntime(cid);
    this.db.prepare('DELETE FROM clusters WHERE id = ?').run(cid);
  }

  /** 연결 상태를 갱신한다 (fail_streak, last_ok_at, last_err). 상태가 바뀌면 listener 를 부른다. */
  async check(cid: string): Promise<TestResult> {
    const row = this.row(cid), rt = this.runtime(cid);
    if (!row) return { ok: false, err: 'not found' };
    const before = this.status(row);
    const r = rt ? await testConnection(rt.kc) : { ok: false, err: '저장된 연결 정보를 읽을 수 없습니다.' };
    if (!this.row(cid)) return r;
    if (r.ok) {
      if (rt) { rt.ver = r.version ?? ''; rt.nodes = r.nodes ?? null; rt.checkedAt = Date.now(); }
      this.db.prepare('UPDATE clusters SET fail_streak = 0, last_ok_at = ?, last_err = NULL WHERE id = ?').run(Date.now(), cid);
    } else {
      if (rt) rt.checkedAt = Date.now();
      this.db.prepare('UPDATE clusters SET fail_streak = fail_streak + 1, last_err = ? WHERE id = ?').run((r.err ?? '').slice(0, 300), cid);
    }
    if (this.status(this.row(cid)!) !== before) this.notify(cid);
    return r;
  }

  /** 주기적 상태 확인 시작 (기본 30초). 시작 직후 한 번 돈다. */
  startHealth(intervalMs = 30_000): void {
    const run = (): void => { for (const r of this.rows()) void this.check(r.id).catch(() => undefined); };
    this.timer = setInterval(run, intervalMs); this.timer.unref();
    run();
    for (const r of this.rows()) this.runtime(r.id)?.store.startAlwaysOn();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    for (const cid of [...this.rts.keys()]) this.dropRuntime(cid);
  }

  metricLines(): string[] { return [...this.rts.values()].flatMap((r) => r.store.metricLines()); }
}
