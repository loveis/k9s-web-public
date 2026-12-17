// 규칙 카탈로그(shared/rules.js)와 서버 규칙 모듈의 일치 검사
import test from 'node:test';
import assert from 'node:assert/strict';
import { RULES, RULE_BY_ID, DEFAULT_POLICY, PFD_UNMEASURABLE } from '../../../shared/rules.js';
import { AUDIT_RULES, STATE_RULES } from '../../../server/src/notify/rules/index.ts';

test('카탈로그는 디자인의 22개 규칙이고 id 가 서버 규칙 모듈과 일대일로 맞는다', () => {
  assert.equal(RULES.length, 22);
  const ids = [...STATE_RULES, ...AUDIT_RULES].map((r) => r.id).sort();
  assert.deepEqual(ids, RULES.map((r) => r.id).sort());
});

test('기본값: cpu·newip 만 꺼져 있고 pfd 만 측정 불가', () => {
  assert.deepEqual(RULES.filter((r) => !r.on).map((r) => r.id).sort(), ['cpu', 'newip']);
  assert.deepEqual(RULES.filter((r) => r.unmeasurable).map((r) => r.id), ['pfd']);
  assert.equal(RULE_BY_ID.pfd!.unmeasurable, PFD_UNMEASURABLE);
});

test('받는 사람 기본값: 보안·연결은 관리자, 내 작업은 작업자, 나머지는 클러스터 권한자', () => {
  for (const r of RULES) assert.equal(r.to, r.cat === 'sec' || r.cat === 'conn' ? 'admin' : r.cat === 'job' ? 'actor' : 'perm', r.id);
});

test('파라미터 기본값은 자기 범위 안에 있다', () => {
  for (const r of RULES) for (const [k, , min, max] of r.pf) assert.ok((r.p[k] ?? NaN) >= min && (r.p[k] ?? NaN) <= max, `${r.id}.${k}`);
  assert.equal(DEFAULT_POLICY.grp, 10);
});
