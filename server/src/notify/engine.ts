// 알림 엔진: 상태 규칙 주기 평가와 감사 훅 평가 → notifications(firing) 대조 → 묶기·다시 알림·복구 → 채널 발송·인박스 푸시
import { onAudit, type AuditRecord } from '../audit/audit.ts';
import type { ClusterRegistry, ClusterRow, Runtime } from '../clusters/registry.ts';
import type { Db } from '../db/db.ts';
import type { SessionUser } from '../auth/session.ts';
import { log } from '../log.ts';
import { RULES, RULE_BY_ID, type Recipient, type RuleDef } from '../../../shared/rules.js';
import { credNotAfter } from './credexp.ts';
import { clearReads, firingByKey, firingOf, getNotif, insertNotif, markRead, readSet, updateNotif, view } from './inbox.ts';
import { channelsFor, loadPolicy, reAlertDue, serverTz, withinGroup, type ChannelCfg, type Policy } from './policy.ts';
import { AUDIT_RULES, STATE_RULES } from './rules/index.ts';
import { Scheduler } from './scheduler.ts';
import { PvcStats } from './stats.ts';
import type { AuditCountQuery, ChannelType, ClusterInfo, Deliverer, Finding, Notification, OutboundMsg, Params, Sev, StateCtx } from './types.ts';
import { makeVisibility } from './visible.ts';

export interface InboxPusher { pushInbox(build: (user: SessionUser) => unknown): void }

export interface EngineDeps {
  db: Db; registry: ClusterRegistry; deliver: Deliverer;
  hub?: InboxPusher | null; publicOrigin?: string | null;
  now?: () => number; tz?: string;
  /** 재기동 뒤 상태만 맞추고 아무것도 보내지 않는 시간 (기본 60초) */
  graceMs?: number;
  /** 조건이 사라진 뒤 이 시간 동안 다시 나타나지 않아야 해결로 본다 (깜빡임 방지, 기본 60초) */
  resolveDelayMs?: number;
  /** 상태 규칙 평가 주기 (기본 15초, 0 이면 타이머를 만들지 않고 tick() 을 직접 부른다) */
  tickMs?: number;
  /** kubelet stats 조회 주기 (기본 5분) */
  statsMs?: number;
}

export interface RuleCfg { enabled: boolean; sev: Sev; params: Params; scope: 'all' | string[]; to: Recipient; channels: string[] }

const EXTERNAL: readonly string[] = ['slack', 'telegram', 'email', 'webhook'];
export const dedupKey = (f: Pick<Finding, 'rule' | 'cl' | 'tgt' | 'ns' | 'actor'>): string => [f.rule, f.cl, f.ns, f.tgt, f.actor ?? ''].join('|');

/** notify_rules 에 없는 규칙 행, 정책, app·browser 채널 행을 기본값으로 채운다 (이미 있는 값은 건드리지 않는다). */
export function seedNotify(db: Db, now: number = Date.now()): void {
  const ins = db.prepare('INSERT OR IGNORE INTO notify_rules (id,enabled,sev,params,scope,recipients,channels,updated_at) VALUES (?,?,?,?,?,?,?,?)');
  const ch = db.prepare('INSERT OR IGNORE INTO notify_channels (type,enabled,config) VALUES (?,?,?)');
  db.transaction(() => {
    for (const r of RULES) ins.run(r.id, r.on ? 1 : 0, r.sev, JSON.stringify(r.p), '"all"', r.to, JSON.stringify(r.ch), now);
    ch.run('app', 1, '{}');
    ch.run('browser', 0, JSON.stringify({ high: true }));
  })();
}

export function loadRuleCfgs(db: Db): Map<string, RuleCfg> {
  const out = new Map<string, RuleCfg>();
  for (const r of db.prepare('SELECT * FROM notify_rules').all() as { id: string; enabled: number; sev: Sev; params: string; scope: string; recipients: Recipient; channels: string }[]) {
    const def = RULE_BY_ID[r.id] as RuleDef | undefined;
    if (!def) continue;
    out.set(r.id, { enabled: !!r.enabled, sev: r.sev, params: { ...def.p, ...JSON.parse(r.params) }, scope: JSON.parse(r.scope), to: r.recipients, channels: JSON.parse(r.channels) });
  }
  return out;
}

export function loadChannelCfgs(db: Db): Record<string, ChannelCfg> {
  const out: Record<string, ChannelCfg> = {};
  for (const r of db.prepare('SELECT type, enabled, config FROM notify_channels').all() as { type: string; enabled: number; config: string }[]) {
    let high: boolean | undefined;
    try { high = JSON.parse(r.config)?.high; } catch { /* 설정 JSON 이 깨져도 켜짐 여부만 쓴다 */ }
    out[r.type] = { on: !!r.enabled, high };
  }
  return out;
}

export class NotifyEngine {
  readonly db: Db;
  private registry: ClusterRegistry;
  private deliver: Deliverer;
  private hub: InboxPusher | null;
  private origin: string;
  private now: () => number;
  readonly tz: string;
  private graceMs: number;
  private resolveDelayMs: number;
  private tickMs: number;
  private statsMs: number;
  private startedAt = 0;
  private sched = new Scheduler();
  private offAudit: (() => void) | null = null;
  private pending = new Set<Promise<void>>();
  private mems = new Map<string, Map<string, unknown>>();
  private stats = new Map<string, PvcStats>();
  private cred = new WeakMap<Runtime, number | null>();
  private alwaysOn = new WeakSet<Runtime>();
  /** 조건이 사라진 시각 (dedupKey → ms). 깜빡임 방지용이라 메모리에만 둔다. */
  private absent = new Map<string, number>();
  /** 관리자가 수동으로 해결 처리한 조건 (조건이 사라질 때까지 다시 만들지 않음) */
  private acked = new Set<string>();
  /** 규칙별 측정 불가 사유 (클러스터 id → 사유) */
  private unmeas = new Map<string, Map<string, string>>();
  private visible: ReturnType<typeof makeVisibility>;

  constructor(d: EngineDeps) {
    this.db = d.db; this.registry = d.registry; this.deliver = d.deliver; this.hub = d.hub ?? null;
    this.origin = (d.publicOrigin ?? '').replace(/\/+$/, '');
    this.now = d.now ?? Date.now; this.tz = d.tz ?? serverTz();
    this.graceMs = d.graceMs ?? 60_000; this.resolveDelayMs = d.resolveDelayMs ?? 60_000;
    this.tickMs = d.tickMs ?? 15_000; this.statsMs = d.statsMs ?? 300_000;
    this.visible = makeVisibility(d.db);
  }

  start(): void {
    seedNotify(this.db, this.now());
    this.startedAt = this.now();
    this.offAudit = onAudit((rec, db) => { if (db === this.db) this.handleAudit(rec); });
    if (this.tickMs > 0) {
      this.sched.every('eval', this.tickMs, () => this.tick(), { immediate: true });
      this.sched.every('stats', this.statsMs, () => this.pollStats(), { immediate: true });
    }
  }

  stop(): void { this.sched.stop(); this.offAudit?.(); this.offAudit = null; }

  /** 진행 중인 발송이 모두 끝날 때까지 기다린다 (테스트용). */
  async idle(): Promise<void> { while (this.pending.size) await Promise.allSettled([...this.pending]); }

  get inGrace(): boolean { return this.now() - this.startedAt < this.graceMs; }

  /** 규칙의 측정 불가 사유: 카탈로그의 고정 사유(pfd) 또는 모든 클러스터가 측정 불가일 때(pvc) */
  unmeasurable(ruleId: string): { reason: string | null; clusters: string[] } {
    const fixed = RULE_BY_ID[ruleId]?.unmeasurable ?? null;
    if (fixed) return { reason: fixed, clusters: [] };
    const m = this.unmeas.get(ruleId);
    const total = this.registry.rows().length;
    if (!m?.size || m.size < total) return { reason: null, clusters: m ? [...m.keys()] : [] };
    return { reason: [...m.values()][0]!, clusters: [...m.keys()] };
  }

  /* ───────── 상태 규칙 ───────── */

  private info(row: ClusterRow, cred?: number | null): ClusterInfo {
    return { id: row.id, name: row.name, env: row.env, failStreak: row.fail_streak, lastErr: row.last_err ?? '', credNotAfter: cred === undefined ? ((row as { cred_not_after?: number | null }).cred_not_after ?? null) : cred };
  }

  private ctxFor(row: ClusterRow, rt: Runtime | null): StateCtx {
    let mem = this.mems.get(row.id);
    if (!mem) { mem = new Map(); this.mems.set(row.id, mem); }
    let st = this.stats.get(row.id);
    if (!st) { st = new PvcStats(); this.stats.set(row.id, st); }
    const stats = st;
    let cred: number | null | undefined;
    if (rt) {
      if (!this.cred.has(rt)) this.cred.set(rt, credNotAfter(rt.kc));
      cred = this.cred.get(rt) ?? null;
      if (cred !== ((row as { cred_not_after?: number | null }).cred_not_after ?? null)) this.db.prepare('UPDATE clusters SET cred_not_after = ? WHERE id = ?').run(cred, row.id);
    }
    return {
      cluster: this.info(row, cred),
      rows: (kind) => { const lw = rt?.store.get(kind); return lw && lw.state === 'ready' ? [...lw.rows.values()] : null; },
      mem, pvcUsage: (ns, name) => stats.get(ns, name), kubeletStats: stats.allowed, metricsAvailable: rt?.store.metricsAvailable ?? null,
    };
  }

  /** 모든 클러스터에 대해 상태 규칙을 한 번 평가한다. */
  async tick(): Promise<void> {
    const now = this.now(), silent = this.inGrace;
    const cfgs = loadRuleCfgs(this.db), pol = loadPolicy(this.db);
    const rows = this.registry.rows();
    this.unmeas.clear();
    for (const row of rows) {
      const rt = this.registry.runtime(row.id);
      if (rt && !this.alwaysOn.has(rt)) { this.alwaysOn.add(rt); rt.store.startAlwaysOn(); }
      const ctx = this.ctxFor(row, rt);
      for (const rule of STATE_RULES) {
        const cfg = cfgs.get(rule.id);
        if (!cfg?.enabled) continue;
        const why = rule.measurable?.(ctx) ?? null;
        if (why) { (this.unmeas.get(rule.id) ?? this.unmeas.set(rule.id, new Map()).get(rule.id)!).set(row.id, why); continue; }
        if (rule.needs.some((k) => ctx.rows(k) === null)) continue; // 아직 동기화 전/권한 없음: 평가도 해결도 하지 않는다
        const inScope = cfg.scope === 'all' || cfg.scope.includes(row.id);
        let findings: Finding[] = [];
        try { findings = inScope ? rule.evaluate(ctx, cfg.params, now) : []; } catch (e) { log('error', '규칙 평가 오류', { rule: rule.id, err: e instanceof Error ? e.message : String(e) }); continue; }
        this.reconcile(rule.id, row.id, findings, cfg, pol, now, silent);
      }
    }
    this.reapDeletedClusters(new Set(rows.map((r) => r.id)), now);
  }

  private reconcile(rule: string, cl: string, findings: Finding[], cfg: RuleCfg, pol: Policy, now: number, silent: boolean): void {
    const open = firingOf(this.db, rule, cl);
    const byKey = new Map(open.map((n) => [n.dedupKey, n]));
    const present = new Set<string>();
    for (const f of findings) {
      const key = dedupKey(f);
      present.add(key);
      this.absent.delete(key);
      const cur = byKey.get(key);
      if (!cur) { if (!this.acked.has(key)) this.create(f, cfg, pol, now, silent); continue; }
      if (!silent && reAlertDue(pol, cur.lastSentT, now, f.reAlertMs)) this.bump(cur, f, cfg, pol, now, true);
    }
    for (const n of open) {
      if (present.has(n.dedupKey)) continue;
      const since = this.absent.get(n.dedupKey) ?? now;
      this.absent.set(n.dedupKey, since);
      if (now - since >= this.resolveDelayMs) { this.absent.delete(n.dedupKey); this.resolve(n, cfg, pol, now, silent); }
    }
    for (const k of [...this.acked]) if (k.startsWith(`${rule}|${cl}|`) && !present.has(k)) this.acked.delete(k);
  }

  private reapDeletedClusters(live: Set<string>, now: number): void {
    const cfgs = loadRuleCfgs(this.db), pol = loadPolicy(this.db);
    for (const r of this.db.prepare("SELECT DISTINCT cl FROM notifications WHERE state = 'firing' AND cl != ''").all() as { cl: string }[]) {
      if (live.has(r.cl)) continue;
      for (const n of this.db.prepare("SELECT id FROM notifications WHERE state = 'firing' AND cl = ?").all(r.cl) as { id: number }[]) {
        const cur = getNotif(this.db, n.id);
        if (cur) this.resolve(cur, cfgs.get(cur.rule)!, pol, now, true);
      }
    }
  }

  /* ───────── 감사 훅 규칙 ───────── */

  private countAudit(q: AuditCountQuery): number {
    const w = ['t >= ?'], a: (string | number)[] = [q.since];
    for (const [col, v] of [['u', q.u], ['act', q.act], ['res', q.res], ['ip', q.ip]] as const) if (v !== undefined) { w.push(`${col} = ?`); a.push(v); }
    if (q.beforeId !== undefined) { w.push('id < ?'); a.push(q.beforeId); }
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM audit WHERE ${w.join(' AND ')}`).get(...a) as { n: number }).n;
  }

  /** 감사 행 하나로 보안·내 작업 규칙을 평가한다 (audit.ts 의 onAudit 리스너가 부른다). */
  handleAudit(rec: AuditRecord): void {
    const now = this.now(), cfgs = loadRuleCfgs(this.db), pol = loadPolicy(this.db);
    const crow = rec.cl ? this.registry.rows().find((r) => r.name === rec.cl) : undefined;
    const ctx = { event: rec, cluster: crow ? this.info(crow) : null, count: (q: AuditCountQuery) => this.countAudit(q) };
    for (const rule of AUDIT_RULES) {
      const cfg = cfgs.get(rule.id);
      if (!cfg?.enabled) continue;
      for (const f of rule.evaluate(ctx, cfg.params, now)) {
        const key = dedupKey(f), cur = firingByKey(this.db, key);
        if (cur && withinGroup(pol, cur.t, now)) this.bump(cur, f, cfg, pol, now, false);
        else this.create(f, cfg, pol, now, false);
      }
    }
  }

  /* ───────── 알림 생성·갱신·해결 ───────── */

  private channels(sev: Sev, cfg: RuleCfg, pol: Policy, now: number): string[] {
    return channelsFor({ sev, ruleChannels: cfg.channels, channels: loadChannelCfgs(this.db), pol, tz: this.tz, now });
  }

  private create(f: Finding, cfg: RuleCfg, pol: Policy, now: number, silent: boolean): void {
    const chs = silent ? ['app'] : this.channels(cfg.sev, cfg, pol, now);
    const n = insertNotif(this.db, {
      t: now, firstT: now, rule: f.rule, sev: cfg.sev, cl: f.cl, tgt: f.tgt, ns: f.ns, title: RULE_BY_ID[f.rule]!.name, body: f.body, actor: f.actor ?? '',
      state: 'firing', resolvedT: null, cnt: 1, sentTo: chs.filter((c) => !EXTERNAL.includes(c)), dedupKey: dedupKey(f), lastSentT: now,
    });
    this.push(n);
    if (!silent) this.dispatch(n, 'firing', chs);
  }

  /** 같은 알림에 횟수만 올린다. send 이면 외부 채널로도 다시 보낸다 (다시 알림). */
  private bump(cur: Notification, f: Finding, cfg: RuleCfg, pol: Policy, now: number, send: boolean): void {
    const chs = send ? this.channels(cur.sev, cfg, pol, now) : [];
    const n = updateNotif(this.db, cur.id, { cnt: cur.cnt + 1, t: now, body: f.body, ...(send ? { lastSentT: now } : {}) });
    if (!n) return;
    this.push(n);
    if (send) this.dispatch(n, 'firing', chs);
  }

  private resolve(n: Notification, cfg: RuleCfg | undefined, pol: Policy, now: number, silent: boolean): void {
    const r = updateNotif(this.db, n.id, { state: 'resolved', resolvedT: now });
    if (!r) return;
    if (!silent && pol.resolve) clearReads(this.db, n.id);
    this.push(r);
    if (silent || !pol.resolve || !cfg) return;
    const chs = this.channels(r.sev, cfg, pol, now).filter((c) => EXTERNAL.includes(c) && n.sentTo.includes(c));
    this.dispatch(r, 'resolved', chs);
  }

  /** 관리자가 수동으로 해결 처리한다. 조건이 아직 남아 있어도 사라질 때까지 다시 만들지 않는다. 없으면 null. */
  resolveManual(id: number): Notification | null {
    const n = getNotif(this.db, id);
    if (!n) return null;
    if (n.state === 'firing') { this.acked.add(n.dedupKey); this.resolve(n, undefined, loadPolicy(this.db), this.now(), true); }
    return getNotif(this.db, id);
  }

  /** 규칙을 끄면 그 규칙의 활성 알림을 조용히 해결 처리한다. */
  resolveRule(rule: string): void {
    for (const n of this.db.prepare("SELECT id FROM notifications WHERE rule = ? AND state = 'firing'").all(rule) as { id: number }[]) {
      const cur = getNotif(this.db, n.id);
      if (cur) this.resolve(cur, undefined, loadPolicy(this.db), this.now(), true);
    }
  }

  /* ───────── 전달 ───────── */

  private msg(n: Notification, state: 'firing' | 'resolved'): OutboundMsg {
    const c = n.cl ? this.registry.row(n.cl) : undefined;
    return {
      id: n.id, rule: n.rule, ruleName: n.title, sev: n.sev, state, cluster: c?.name ?? '', clusterEnv: c?.env ?? '', ns: n.ns || null, target: n.tgt,
      title: n.title, body: n.body, cnt: n.cnt, firstT: n.firstT, lastT: n.t, link: `${this.origin}/#inbox/${n.id}`,
    };
  }

  /** 외부 채널로 보낸다. 채널마다 deliveries 에 한 줄을 남기고, 성공한 채널을 sent_to 에 더한다. */
  private dispatch(n: Notification, state: 'firing' | 'resolved', channels: string[]): void {
    const targets = channels.filter((c): c is ChannelType => EXTERNAL.includes(c));
    if (!targets.length) return;
    const msg = this.msg(n, state);
    const job = (async () => {
      const ok: string[] = [];
      for (const ch of targets) {
        let r: { ok: boolean; err?: string };
        try { r = await this.deliver(ch, msg); } catch (e) { r = { ok: false, err: e instanceof Error ? e.message : String(e) }; }
        if (!getNotif(this.db, n.id)) return; // 그 사이 상한 때문에 지워짐
        this.db.prepare('INSERT INTO deliveries (notification_id, channel, t, ok, attempt, err) VALUES (?,?,?,?,1,?)').run(n.id, ch, this.now(), r.ok ? 1 : 0, r.ok ? null : (r.err ?? '').slice(0, 300));
        if (r.ok) ok.push(ch);
      }
      const cur = getNotif(this.db, n.id);
      if (cur && ok.some((c) => !cur.sentTo.includes(c))) {
        const u = updateNotif(this.db, n.id, { sentTo: [...new Set([...cur.sentTo, ...ok])] });
        if (u) this.push(u);
      }
    })().catch((e) => log('error', '알림 발송 오류', { err: e instanceof Error ? e.message : String(e) }));
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job));
  }

  /** 설정 화면의 "테스트 알림": 켜진 외부 채널마다 예시 메시지를 보낸다. */
  async sendTest(): Promise<{ channel: string; ok: boolean; err?: string }[]> {
    const now = this.now(), cfgs = loadChannelCfgs(this.db);
    const msg: OutboundMsg = { id: 0, rule: 'test', ruleName: '테스트 알림', sev: 'low', state: 'firing', cluster: '', clusterEnv: '', ns: null, target: 'test', title: 'k9s web 테스트 알림', body: '알림 설정이 잘 동작합니다.', cnt: 1, firstT: now, lastT: now, link: `${this.origin}/` };
    const out: { channel: string; ok: boolean; err?: string }[] = [];
    for (const ch of EXTERNAL) {
      if (!cfgs[ch]?.on) continue;
      try { out.push({ channel: ch, ...(await this.deliver(ch as ChannelType, msg)) }); } catch (e) { out.push({ channel: ch, ok: false, err: e instanceof Error ? e.message : String(e) }); }
    }
    return out;
  }

  /** 열린 WebSocket 중 이 알림을 볼 수 있는 사용자에게 {t:'inbox', n} 을 보낸다. */
  private push(n: Notification): void {
    if (!this.hub) return;
    this.hub.pushInbox((user) => {
      if (!this.visible(n, user)) return null;
      return view(n, readSet(this.db, user.id).has(n.id));
    });
  }

  /** 사용자 한 명이 이 알림을 볼 수 있는가 (API 용) */
  canSee(n: Notification, user: { id: string; role: 'admin' | 'user' }): boolean { return this.visible(n, user); }

  /* ───────── kubelet stats ───────── */

  async pollStats(): Promise<void> {
    const cfg = loadRuleCfgs(this.db).get('pvc');
    if (!cfg?.enabled) return;
    for (const row of this.registry.rows()) {
      const rt = this.registry.runtime(row.id);
      const nodes = rt?.store.get('nodes'), pvcs = rt?.store.get('pvc');
      if (!rt || nodes?.state !== 'ready' || !pvcs || pvcs.rows.size === 0) continue;
      let st = this.stats.get(row.id);
      if (!st) { st = new PvcStats(); this.stats.set(row.id, st); }
      await st.poll(rt.client, [...nodes.rows.values()].map((r) => r.name));
    }
  }

  /** 읽음 처리 (API 용) */
  markRead(id: number, userId: string): void { markRead(this.db, id, userId); }
}


/** 채널 모듈이 연결되기 전까지 쓰는 발송기: 항상 실패로 기록한다 (앱 안 알림은 영향 없음). */
export const unwiredDeliverer: Deliverer = async () => ({ ok: false, err: '채널 발송기가 연결되지 않았습니다' });
