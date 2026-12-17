// 감사 조회(필터·커서·통계·상세)와 CSV 직렬화 단위 테스트 (AC-L2)
import test from 'node:test';
import assert from 'node:assert/strict';
import { auditStats, getAudit, iterateAudit, queryAudit } from '../../server/src/audit/query.ts';
import { csvCell, csvHeader, csvRow } from '../../server/src/audit/csv.ts';
import { writeAudit } from '../../server/src/audit/audit.ts';
import { AACT, ACAT, actsOf, audCat } from '../../shared/audit-acts.js';
import { tempDb } from './helpers.ts';

function seeded() {
  const t = tempDb();
  const w = (act: string, o: Partial<{ u: string; cl: string; res: 'ok' | 'deny' | 'fail'; tgt: string; msg: string; t: number; ip: string }> = {}) =>
    writeAudit(t.db, { act, u: o.u ?? 'kim', cl: o.cl ?? 'prod', res: o.res ?? 'ok', tgt: o.tgt ?? '', msg: o.msg ?? '', ip: o.ip ?? '10.0.0.1', detail: { k: 1 } }, o.t ?? Date.now());
  const now = Date.now();
  w('login', { u: 'kim', cl: '', t: now - 5000 });
  w('login-fail', { u: 'ghost', cl: '', res: 'deny', msg: '비밀번호 틀림', t: now - 4000 });
  w('scale', { u: 'lee', tgt: 'deployment/api', msg: '1 → 3', t: now - 3000 });
  w('delete', { u: 'lee', res: 'deny', tgt: 'pod/x', msg: '보기 권한만', t: now - 2000 });
  w('decode', { u: 'lee', tgt: 'secret/db', t: now - 1000 });
  w('user-add', { u: 'admin', cl: '', t: now });
  return t;
}

test('AACT 는 33종이고 분류가 ACAT 안에 있다', () => {
  assert.equal(Object.keys(AACT).length, 33);
  for (const [, c] of Object.values(AACT)) assert.ok(c in ACAT);
  assert.equal(audCat('nope'), 'access');
  assert.deepEqual(actsOf('auth').sort(), ['locked', 'login', 'login-fail', 'logout', 'password']);
});

test('필터: cat·u·cl·bad·기간', () => {
  const t = seeded();
  try {
    const names = (f: object) => queryAudit(t.db, f).items.map((r) => r.act);
    assert.deepEqual(names({ cat: 'res' }), ['delete', 'scale']);
    assert.deepEqual(names({ cat: 'access' }), ['decode']);
    assert.deepEqual(names({ cat: 'admin' }), ['user-add']);
    assert.deepEqual(names({ cat: 'auth' }), ['login-fail', 'login']);
    assert.deepEqual(names({ u: 'lee' }), ['decode', 'delete', 'scale']);
    assert.deepEqual(names({ cl: 'prod', u: 'lee', bad: true }), ['delete']);
    assert.deepEqual(names({ bad: true }), ['delete', 'login-fail']);
    assert.equal(queryAudit(t.db, { from: Date.now() + 10_000 }).items.length, 0);
    assert.equal(queryAudit(t.db, { to: Date.now() - 3500 }).items.length, 2);
  } finally { t.cleanup(); }
});

test('검색 q: 대상·내용·IP·사용자·라벨(한글) 에 걸리고 % _ 는 문자 그대로', () => {
  const t = seeded();
  try {
    const q = (s: string) => queryAudit(t.db, { q: s }).items.map((r) => r.act);
    assert.deepEqual(q('DEPLOYMENT/api'), ['scale']);
    assert.deepEqual(q('보기 권한'), ['delete']);
    assert.deepEqual(q('스케일'), ['scale']);
    assert.equal(q('10.0.0.1').length, 6);
    assert.deepEqual(q('%'), []);
    assert.deepEqual(q('_'), []);
    assert.deepEqual(q("'; DROP TABLE audit;--"), []);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS n FROM audit').get() as { n: number }).n, 6);
  } finally { t.cleanup(); }
});

test('커서 페이지: 겹침 없이 끝까지, total 은 필터 전체', () => {
  const t = seeded();
  try {
    const p1 = queryAudit(t.db, {}, { limit: 4 });
    assert.equal(p1.items.length, 4); assert.equal(p1.total, 6); assert.ok(p1.next);
    const p2 = queryAudit(t.db, {}, { limit: 4, cursor: p1.next! });
    assert.equal(p2.items.length, 2); assert.equal(p2.next, null);
    const ids = [...p1.items, ...p2.items].map((r) => r.id);
    assert.equal(new Set(ids).size, 6);
    assert.deepEqual(ids, [...ids].sort((a, b) => b - a));
    assert.equal(queryAudit(t.db, {}, { limit: 99999 }).items.length, 6, '상한으로 잘림');
  } finally { t.cleanup(); }
});

test('통계: 로그인 실패·권한 거부·리소스 변경(성공만)·관리', () => {
  const t = seeded();
  try {
    assert.deepEqual(auditStats(t.db, {}), { events: 6, loginFail: 1, deny: 2, resChange: 1, admin: 1 });
  } finally { t.cleanup(); }
});

test('상세: detail JSON·분류·라벨, 없으면 null', () => {
  const t = seeded();
  try {
    const id = queryAudit(t.db, { q: 'deployment/api' }).items[0]!.id;
    const d = getAudit(t.db, id)!;
    assert.equal(d.label, '스케일'); assert.equal(d.cat, 'res'); assert.deepEqual(d.detail, { k: 1 });
    assert.equal(d.time, new Date(d.t).toISOString());
    assert.equal(getAudit(t.db, 99999), null);
  } finally { t.cleanup(); }
});

test('CSV: 같은 필터, 배치 순회, 따옴표·수식 주입 방지', () => {
  const t = seeded();
  try {
    writeAudit(t.db, { act: 'apply', u: 'lee', tgt: '=HYPERLINK("x")', msg: 'a "q", b' });
    const rows = [...iterateAudit(t.db, {}, 2)].flat();
    assert.equal(rows.length, 7);
    assert.equal(iterateAudit(t.db, { cat: 'res' }).next().value!.length, 3);
    const line = csvRow(rows[0]!);
    assert.ok(line.includes(`"'=HYPERLINK(""x"")"`) && line.includes('"a ""q"", b"'), line);
    assert.equal(csvCell('+1'), `"'+1"`);
    assert.ok(csvHeader().startsWith('﻿"시간"'));
    assert.ok(csvRow(rows[rows.length - 1]!).includes('"성공"'));
  } finally { t.cleanup(); }
});

test('브라우저의 AACT·ACAT 표(web/js/admin/audit.js)가 shared 와 같은 33종·분류다', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../web/js/admin/audit.js', import.meta.url), 'utf8');
  const block = /export const AACT=\{([\s\S]*?)\};/.exec(src)![1]!;
  const web = [...block.matchAll(/(?:'([a-z-]+)'|\b([a-z]+)):\['([^']*)','([a-z]+)'\]/g)].map((m) => [m[1] ?? m[2], m[3], m[4]]);
  assert.equal(web.length, 33);
  for (const [k, label, cat] of web) assert.deepEqual(AACT[k!], [label, cat], k);
  const acat = /export const ACAT=\{([\s\S]*?)\};/.exec(src)![1]!;
  for (const k of Object.keys(ACAT)) assert.ok(acat.includes(`${k}:['${ACAT[k as keyof typeof ACAT][0]}','${ACAT[k as keyof typeof ACAT][1]}']`), k);
});
