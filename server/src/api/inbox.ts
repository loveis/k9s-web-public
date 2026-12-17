// 알림함 API: 내 알림 목록(보이는 것만), 읽음 처리, 관리자 수동 해결, 개인 끄기(mute)
import { RULES, RULE_BY_ID } from '../../../shared/rules.js';
import { loadRuleCfgs, type NotifyEngine } from '../notify/engine.ts';
import { getNotif, listFor, markRead, markUnread, readSet, view, type InboxFilter } from '../notify/inbox.ts';
import { loadPolicy } from '../notify/policy.ts';
import { parseMute } from '../notify/visible.ts';
import { audit, requireAdmin, send, sendErr, type ApiCtx } from './http.ts';

export function createInboxHandler(engine: NotifyEngine): (c: ApiCtx) => Promise<boolean> {
  return async (c) => {
    const { method, path, db } = c;
    const me = c.auth.user;
    const sees = (n: Parameters<NotifyEngine['canSee']>[0]): boolean => engine.canSee(n, me);

    if (method === 'GET' && path === '/api/inbox') {
      const q = c.url.searchParams;
      const f: InboxFilter = { f: q.get('f') === 'unread' ? 'unread' : 'all', st: q.get('st') || undefined, sev: q.get('sev') || undefined, q: q.get('q') || undefined, cl: q.get('cl') || undefined, rule: q.get('rule') || undefined };
      send(c.res, 200, listFor(db, me.id, sees, f));
      return true;
    }

    if (method === 'POST' && path === '/api/inbox/read-all') {
      const rows = db.prepare('SELECT id FROM notifications').all() as { id: number }[];
      db.transaction(() => { for (const r of rows) { const n = getNotif(db, r.id); if (n && sees(n)) markRead(db, n.id, me.id); } })();
      send(c.res, 200, { ok: true, unread: 0 });
      return true;
    }

    // 내 알림 받기 설정 화면용: 관리자가 끈 규칙(on=false)과 개인 설정 허용 여부(policy.self)를 비관리자에게도 알려 준다
    if (method === 'GET' && path === '/api/me/notify') {
      const cfgs = loadRuleCfgs(db);
      const rules = RULES.filter((d) => cfgs.has(d.id) && (me.role === 'admin' || cfgs.get(d.id)!.to !== 'admin'))
        .map((d) => ({ id: d.id, cat: d.cat, name: d.name, sev: cfgs.get(d.id)!.sev, on: cfgs.get(d.id)!.enabled, to: cfgs.get(d.id)!.to }));
      send(c.res, 200, { rules, policy: { self: loadPolicy(db).self }, mute: parseMute(me.mute) });
      return true;
    }

    const m = /^\/api\/inbox\/(\d+)\/(read|unread|resolve)$/.exec(path);
    if (m && method === 'POST') {
      const n = getNotif(db, Number(m[1]));
      if (!n || !sees(n)) { sendErr(c, 404, 'not_found'); return true; }
      if (m[2] === 'read') { markRead(db, n.id, me.id); send(c.res, 200, { ok: true }); return true; }
      if (m[2] === 'unread') { markUnread(db, n.id, me.id); send(c.res, 200, { ok: true }); return true; }
      if (!requireAdmin(c)) return true;
      const r = engine.resolveManual(n.id)!;
      audit(c, { act: 'notify-resolve', tgt: n.title, cl: '', msg: n.tgt });
      send(c.res, 200, { n: view(r, readSet(db, me.id).has(r.id)) });
      return true;
    }

    if (method === 'PUT' && path === '/api/me/mute') {
      const b = await c.body();
      const rule = typeof b?.rule === 'string' ? b.rule : '';
      if (!b || !RULE_BY_ID[rule]) { sendErr(c, 400, 'invalid', '알 수 없는 규칙입니다.'); return true; }
      if (loadRuleCfgs(db).get(rule)?.sev === 'high') { sendErr(c, 400, 'high_locked', '높음 알림은 끌 수 없습니다.'); return true; }
      if (me.role !== 'admin' && !loadPolicy(db).self) { sendErr(c, 403, 'forbidden', '관리자가 개인 설정을 막아 두었습니다.'); return true; }
      const mute = parseMute(me.mute);
      if (b.on === true) mute[rule] = Date.now(); else delete mute[rule];
      db.prepare('UPDATE users SET mute = ? WHERE id = ?').run(JSON.stringify(mute), me.id);
      send(c.res, 200, { mute });
      return true;
    }

    if (path === '/api/inbox' || path.startsWith('/api/inbox/')) { sendErr(c, 404, 'not_found'); return true; }
    return false;
  };
}
