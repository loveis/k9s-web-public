// 이 사용자가 이 알림을 받나 (디자인 nVisible 의 서버판): 규칙의 받는 사람 + 클러스터 권한 + 개인 끄기
import type { Db } from '../db/db.ts';
import { effectiveLevel, grantOf, type Level } from '../authz/perm.ts';
import type { Recipient } from '../../../shared/rules.js';
import { loadPolicy } from './policy.ts';

export interface VisUser { id: string; role: 'admin' | 'user'; mute: Record<string, number> }
export interface VisNotif { rule: string; sev: 'high' | 'mid' | 'low'; t: number; cl: string; actor: string }
export interface VisEnv {
  /** 규칙의 받는 사람 */
  to: Recipient;
  /** 공통 정책의 "일반 사용자가 낮음·보통을 직접 끔" */
  self: boolean;
  /** 이 사용자의 이 클러스터 유효 권한 (min(grant, ro)). 클러스터가 없으면 null */
  level(cid: string): Level | null;
  clusterExists(cid: string): boolean;
}

export function isVisible(n: VisNotif, u: VisUser, e: VisEnv): boolean {
  const mt = u.mute[n.rule];
  if (mt && n.t >= mt && n.sev !== 'high' && e.self) return false;
  if (e.to === 'admin') return u.role === 'admin';
  if (e.to === 'actor') return n.actor === u.id;
  if (!e.clusterExists(n.cl)) return u.role === 'admin';
  const lv = e.level(n.cl);
  return e.to === 'edit' ? lv === 'edit' : lv !== null;
}

export const parseMute = (raw: string | null | undefined): Record<string, number> => {
  try { const v = JSON.parse(raw ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
};

/** DB 에서 규칙의 받는 사람·정책·권한을 읽어 판정하는 함수를 만든다. */
export function makeVisibility(db: Db): (n: VisNotif, user: { id: string; role: 'admin' | 'user' }) => boolean {
  return (n, user) => {
    const rr = db.prepare('SELECT recipients FROM notify_rules WHERE id = ?').get(n.rule) as { recipients: string } | undefined;
    if (!rr) return false;
    const u = db.prepare('SELECT mute FROM users WHERE id = ?').get(user.id) as { mute: string } | undefined;
    return isVisible(n, { id: user.id, role: user.role, mute: parseMute(u?.mute) }, {
      to: rr.recipients as Recipient,
      self: loadPolicy(db).self,
      clusterExists: (cid) => !!cid && !!db.prepare('SELECT 1 FROM clusters WHERE id = ?').get(cid),
      level: (cid) => {
        const row = db.prepare('SELECT ro FROM clusters WHERE id = ?').get(cid) as { ro: number } | undefined;
        return row ? effectiveLevel(grantOf(db, user, cid), row.ro) : null;
      },
    });
  };
}
