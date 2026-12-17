// 감사 훅 규칙(lfail·newip·prodw·secret·perm·deny·mine) 평가 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import * as lfail from '../../../server/src/notify/rules/lfail.ts';
import * as newip from '../../../server/src/notify/rules/newip.ts';
import * as prodw from '../../../server/src/notify/rules/prodw.ts';
import * as secret from '../../../server/src/notify/rules/secret.ts';
import * as perm from '../../../server/src/notify/rules/perm.ts';
import * as deny from '../../../server/src/notify/rules/deny.ts';
import * as mine from '../../../server/src/notify/rules/mine.ts';
import { auditCtx, cluster, NOW } from './helpers.ts';

const prod = cluster({ id: 'cp', name: 'acme-prod', env: 'prod' });

test('lfail: locked 는 발화, 일반 login 은 비발화', () => {
  const f = lfail.evaluate(auditCtx({ act: 'locked', u: 'admin', ip: '10.20.9.77', msg: '30초' }), { n: 5 }, NOW);
  assert.equal(f.length, 1);
  assert.equal(f[0]!.tgt, 'user/admin');
  assert.match(f[0]!.body, /10\.20\.9\.77/);
  assert.deepEqual(lfail.evaluate(auditCtx({ act: 'login' }), { n: 5 }, NOW), []);
});

test('lfail: login-fail 이 n 번을 넘으면 발화', () => {
  assert.equal(lfail.evaluate(auditCtx({ act: 'login-fail', res: 'fail' }, { count: () => 5 }), { n: 5 }, NOW).length, 0);
  assert.equal(lfail.evaluate(auditCtx({ act: 'login-fail', res: 'fail' }, { count: () => 6 }), { n: 5 }, NOW).length, 1);
});

test('newip: 처음 보는 IP 는 발화, 본 적 있으면 비발화', () => {
  const f = newip.evaluate(auditCtx({ act: 'login', u: 'lee.ops', ip: '10.30.4.18' }, { count: () => 0 }), { d: 30 }, NOW);
  assert.equal(f.length, 1);
  assert.match(f[0]!.body, /lee\.ops.*10\.30\.4\.18/);
  assert.deepEqual(newip.evaluate(auditCtx({ act: 'login' }, { count: () => 2 }), { d: 30 }, NOW), []);
  assert.deepEqual(newip.evaluate(auditCtx({ act: 'login-fail', res: 'fail' }, { count: () => 0 }), { d: 30 }, NOW), []);
});

test('prodw: 운영 클러스터의 성공한 쓰기는 발화, dev 와 읽기는 비발화', () => {
  const f = prodw.evaluate(auditCtx({ act: 'delete', u: 'lee.ops', tgt: 'pod/collector-1', ns: 'prod', cl: 'acme-prod' }, { cluster: prod }));
  assert.equal(f.length, 1);
  assert.equal(f[0]!.cl, 'cp');
  assert.match(f[0]!.body, /lee\.ops 가 acme-prod 에서 pod\/collector-1 삭제/);
  assert.deepEqual(prodw.evaluate(auditCtx({ act: 'delete', cl: 'dev-cluster' }, { cluster: cluster() })), []);
  assert.deepEqual(prodw.evaluate(auditCtx({ act: 'switch', cl: 'acme-prod' }, { cluster: prod })), []);
  assert.deepEqual(prodw.evaluate(auditCtx({ act: 'delete', res: 'deny', cl: 'acme-prod' }, { cluster: prod })), []);
});

test('secret: 운영의 decode·exec 는 발화, dev 는 비발화', () => {
  const d = secret.evaluate(auditCtx({ act: 'decode', u: 'lee.ops', tgt: 'secret/db-credentials', cl: 'acme-prod' }, { cluster: prod }));
  assert.match(d[0]!.body, /secret\/db-credentials 값을 열어 봄/);
  const x = secret.evaluate(auditCtx({ act: 'exec', u: 'lee.ops', tgt: 'pod/api-0', msg: 'ls /', cl: 'acme-prod' }, { cluster: prod }));
  assert.match(x[0]!.body, /운영 파드 pod\/api-0 에서 셸 실행: ls \//);
  assert.deepEqual(secret.evaluate(auditCtx({ act: 'decode', cl: 'dev-cluster' }, { cluster: cluster() })), []);
});

test('perm: 권한·역할·읽기 전용 변경은 발화, 다른 관리 작업은 비발화', () => {
  const f = perm.evaluate(auditCtx({ act: 'user-grant', u: 'admin', tgt: 'kim.dev', msg: '없음 → 읽기·쓰기' }));
  assert.equal(f[0]!.tgt, 'user/kim.dev');
  assert.equal(perm.evaluate(auditCtx({ act: 'cluster-ro', u: 'admin', tgt: 'dev-cluster', msg: '켬' }))[0]!.tgt, 'cluster/dev-cluster');
  assert.deepEqual(perm.evaluate(auditCtx({ act: 'user-add' })), []);
});

test('deny: 거부가 n 번을 넘으면 발화, 이하이거나 거부가 아니면 비발화', () => {
  const ev = { act: 'delete', res: 'deny' as const, u: 'kim.dev', msg: '보기 권한만' };
  assert.equal(deny.evaluate(auditCtx(ev, { count: () => 3 }), { n: 3, min: 10 }, NOW).length, 0);
  const f = deny.evaluate(auditCtx(ev, { count: () => 4 }), { n: 3, min: 10 }, NOW);
  assert.equal(f.length, 1);
  assert.match(f[0]!.body, /10분 안에 4번 거부 \(보기 권한만\)/);
  assert.deepEqual(deny.evaluate(auditCtx({ act: 'delete', res: 'ok' }, { count: () => 99 }), { n: 3, min: 10 }, NOW), []);
});

test('mine: 내가 시작한 재시작·스케일·수동 실행은 작업자에게 발화, 삭제는 비발화', () => {
  const f = mine.evaluate(auditCtx({ act: 'restart', u: 'kim.dev', tgt: 'deployment/api', msg: '3/3 준비' }, { cluster: cluster() }));
  assert.equal(f[0]!.actor, 'kim.dev');
  assert.match(f[0]!.body, /deployment\/api 재시작 완료 · 3\/3 준비/);
  assert.match(mine.evaluate(auditCtx({ act: 'scale', res: 'fail', tgt: 'deployment/api' }))[0]!.body, /스케일 실패/);
  assert.deepEqual(mine.evaluate(auditCtx({ act: 'delete', tgt: 'pod/x' })), []);
});
