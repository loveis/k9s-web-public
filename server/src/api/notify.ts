// 알림 설정 API(관리자): 규칙·정책 조회/수정, 앱·브라우저 채널, 테스트 알림. 외부 채널 PUT/test/getme 는 주입된 channelsApi 로 넘긴다.
import { CHANNEL_KEYS, RULES, RULE_BY_ID, RECIPIENTS, type ChannelKey, type RuleDef } from '../../../shared/rules.js';
import { loadChannelCfgs, loadRuleCfgs, type NotifyEngine, type RuleCfg } from '../notify/engine.ts';
import { loadPolicy, parsePolicy, savePolicy } from '../notify/policy.ts';
import { channelView, loadChannel } from '../notify/channels/store.ts';
import { isChannelType } from '../notify/channels/types.ts';
import type { ChannelType } from '../notify/types.ts';
import { audit, requireAdmin, send, sendErr, type ApiCtx, type Obj } from './http.ts';

/** 채널 쪽(parallel agent)이 구현해 주입하는 라우트 처리기. 요청 본문 읽기·응답·감사까지 스스로 한다. */
export interface ChannelsApi {
  put(c: ApiCtx, type: ChannelType): Promise<void> | void;
  test(c: ApiCtx, type: ChannelType): Promise<void> | void;
  telegramGetMe(c: ApiCtx): Promise<void> | void;
}

const EXTERNAL = new Set<string>(['slack', 'telegram', 'email', 'webhook']);
const RULE_CH: ChannelKey[] = ['browser', 'slack', 'telegram', 'email', 'webhook'];
const SEV = new Set(['high', 'mid', 'low']);

function ruleView(engine: NotifyEngine, def: RuleDef, cfg: RuleCfg): Obj {
  const um = engine.unmeasurable(def.id);
  return {
    id: def.id, cat: def.cat, sev: cfg.sev, name: def.name, cond: def.cond, on: cfg.enabled, p: cfg.params, pf: def.pf, scope: cfg.scope, to: cfg.to,
    ch: Object.fromEntries(RULE_CH.map((k) => [k, cfg.channels.includes(k)])), ex: def.ex, scoped: def.scoped, unmeasurable: um.reason, unmeasurableCl: um.clusters,
  };
}

function channelsView(c: ApiCtx): Obj {
  const out: Obj = {};
  const rows = c.db.prepare('SELECT type, enabled, config, secret_enc, last_ok_at, last_err FROM notify_channels').all() as { type: string; enabled: number; config: string; secret_enc: string | null; last_ok_at: number | null; last_err: string | null }[];
  for (const k of CHANNEL_KEYS) {
    // 외부 채널은 저장된 행이 없어도 기본값(auth·sec·digest 등)을 채워 내려 준다 (PUT 응답·channels API 와 같은 모양)
    if (isChannelType(k)) { const { type: _t, ...v } = channelView(loadChannel(c.db, c.box, k)); out[k] = v; continue; }
    const r = rows.find((x) => x.type === k);
    out[k] = { ...(r ? JSON.parse(r.config) : {}), on: k === 'app' ? true : !!r?.enabled, ok: r?.last_ok_at ?? null, err: r?.last_err ?? null, hasSecret: !!r?.secret_enc };
  }
  return out;
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** 규칙 수정 본문을 검사해 새 설정을 만든다. 실패하면 사용자에게 보일 문구. */
function applyRulePatch(c: ApiCtx, def: RuleDef, cur: RuleCfg, b: Obj): RuleCfg | string {
  const next: RuleCfg = { ...cur, params: { ...cur.params }, channels: [...cur.channels] };
  if (b.on !== undefined) { if (typeof b.on !== 'boolean') return 'on 은 true/false 여야 합니다.'; next.enabled = b.on; }
  if (b.sev !== undefined) { if (typeof b.sev !== 'string' || !SEV.has(b.sev)) return '심각도는 high/mid/low 중 하나입니다.'; next.sev = b.sev as RuleCfg['sev']; }
  if (b.to !== undefined) { if (typeof b.to !== 'string' || !Object.hasOwn(RECIPIENTS, b.to)) return '받는 사람이 올바르지 않습니다.'; next.to = b.to as RuleCfg['to']; }
  if (b.p !== undefined) {
    if (!b.p || typeof b.p !== 'object') return '파라미터가 올바르지 않습니다.';
    for (const [k, v] of Object.entries(b.p as Obj)) {
      const f = def.pf.find((x) => x[0] === k);
      if (!f) return `알 수 없는 파라미터 ${k}`;
      if (!isInt(v) || v < f[2] || v > f[3]) return `${k} 는 ${f[2]}~${f[3]}${f[1]} 사이의 정수여야 합니다.`;
      next.params[k] = v;
    }
  }
  if (b.scope !== undefined) {
    if (b.scope === 'all') next.scope = 'all';
    else if (Array.isArray(b.scope) && b.scope.every((x) => typeof x === 'string' && !!c.registry.row(x))) next.scope = b.scope as string[];
    else return '클러스터 범위가 올바르지 않습니다.';
    if (!def.scoped && next.scope !== 'all') return '이 규칙은 클러스터 범위를 고를 수 없습니다.';
  }
  if (b.ch !== undefined) {
    if (!b.ch || typeof b.ch !== 'object' || Array.isArray(b.ch)) return '채널 선택이 올바르지 않습니다.';
    const m = b.ch as Obj;
    for (const [k, v] of Object.entries(m)) if (!RULE_CH.includes(k as ChannelKey) || typeof v !== 'boolean') return `알 수 없는 채널 ${k}`;
    next.channels = RULE_CH.filter((k) => (k in m ? m[k] === true : cur.channels.includes(k)));
  }
  return next;
}

export function createNotifyHandler(engine: NotifyEngine, channelsApi?: ChannelsApi): (c: ApiCtx) => Promise<boolean> {
  const noChannels = (c: ApiCtx): void => sendErr(c, 501, 'channels_unavailable', '채널 설정 기능이 연결되지 않았습니다.');

  return async (c) => {
    const { method, path, db } = c;
    if (path !== '/api/notify' && !path.startsWith('/api/notify/')) return false;
    if (!requireAdmin(c)) return true;

    if (method === 'GET' && path === '/api/notify') {
      const cfgs = loadRuleCfgs(db);
      send(c.res, 200, {
        rules: RULES.filter((d) => cfgs.has(d.id)).map((d) => ruleView(engine, d, cfgs.get(d.id)!)),
        channels: channelsView(c), policy: loadPolicy(db), timezone: engine.tz,
      });
      return true;
    }

    let m = /^\/api\/notify\/rules\/([a-z]+)$/.exec(path);
    if (m && method === 'PUT') {
      const def = RULE_BY_ID[m[1]!];
      const cur = loadRuleCfgs(db).get(m[1]!);
      if (!def || !cur) { sendErr(c, 404, 'not_found', '없는 규칙입니다.'); return true; }
      const b = await c.body();
      if (!b) { sendErr(c, 400, 'bad_json'); return true; }
      const next = applyRulePatch(c, def, cur, b);
      if (typeof next === 'string') { sendErr(c, 400, 'invalid', next); return true; }
      db.prepare('UPDATE notify_rules SET enabled=?, sev=?, params=?, scope=?, recipients=?, channels=?, updated_at=? WHERE id=?')
        .run(next.enabled ? 1 : 0, next.sev, JSON.stringify(next.params), JSON.stringify(next.scope), next.to, JSON.stringify(next.channels), Date.now(), def.id);
      audit(c, { act: 'notify-rule', tgt: def.name, msg: next.enabled !== cur.enabled ? (next.enabled ? '켬' : '끔') : '설정 저장' });
      if (!next.enabled) engine.resolveRule(def.id);
      send(c.res, 200, { rule: ruleView(engine, def, next) });
      return true;
    }

    if (method === 'PUT' && path === '/api/notify/policy') {
      const b = await c.body();
      if (!b) { sendErr(c, 400, 'bad_json'); return true; }
      const r = parsePolicy(b);
      if (!r.ok) { sendErr(c, 400, 'invalid', r.message); return true; }
      savePolicy(db, r.pol);
      const p = r.pol;
      audit(c, { act: 'notify-policy', tgt: '공통 정책', msg: `묶기 ${p.grp}분 · 다시 알림 ${p.re || '안 함'}${p.re ? '분' : ''} · 조용한 시간 ${p.quiet ? `${p.qf}–${p.qt}` : '끔'}` });
      send(c.res, 200, { policy: p, timezone: engine.tz });
      return true;
    }

    if (method === 'POST' && path === '/api/notify/test') {
      const results = await engine.sendTest();
      audit(c, { act: 'notify-test', tgt: '테스트 알림', msg: results.length ? results.map((r) => `${r.channel} ${r.ok ? '성공' : '실패'}`).join(' · ') : '켜진 외부 채널 없음' });
      send(c.res, 200, { results });
      return true;
    }

    if (method === 'POST' && path === '/api/notify/channels/telegram/getme') {
      if (!channelsApi) noChannels(c); else await channelsApi.telegramGetMe(c);
      return true;
    }

    m = /^\/api\/notify\/channels\/([a-z]+)(\/test)?$/.exec(path);
    if (m && CHANNEL_KEYS.includes(m[1] as ChannelKey)) {
      const type = m[1]!;
      if (m[2] && method === 'POST' && EXTERNAL.has(type)) { if (!channelsApi) noChannels(c); else await channelsApi.test(c, type as ChannelType); return true; }
      if (!m[2] && method === 'PUT') {
        if (EXTERNAL.has(type)) { if (!channelsApi) noChannels(c); else await channelsApi.put(c, type as ChannelType); return true; }
        // app·browser 는 비밀이 없어 여기서 처리한다 (app 은 항상 켜짐, browser 는 on/high 만)
        const b = await c.body();
        if (!b) { sendErr(c, 400, 'bad_json'); return true; }
        if (type === 'browser') {
          const was = !!loadChannelCfgs(db).browser?.on, on = b.on === true;
          db.prepare("INSERT INTO notify_channels (type,enabled,config) VALUES ('browser',?,?) ON CONFLICT(type) DO UPDATE SET enabled=excluded.enabled, config=excluded.config")
            .run(on ? 1 : 0, JSON.stringify({ high: b.high !== false }));
          audit(c, { act: 'notify-channel', tgt: '브라우저 알림', msg: on !== was ? (on ? '켬' : '끔') : '설정 저장' });
        }
        send(c.res, 200, { channels: channelsView(c) });
        return true;
      }
    }

    sendErr(c, 404, 'not_found');
    return true;
  };
}
