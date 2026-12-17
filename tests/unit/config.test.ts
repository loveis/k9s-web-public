// 설정 로딩과 fixture 모드 프로덕션 차단 단위 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertFixtureSafe, loadConfig } from '../../server/src/config.ts';

test('K9SWEB_FIXTURE + NODE_ENV=production 이면 기동 거부', () => {
  assert.throws(() => assertFixtureSafe({ K9SWEB_FIXTURE: '1', NODE_ENV: 'production' }), /K9SWEB_FIXTURE/);
  assert.throws(() => loadConfig({ K9SWEB_FIXTURE: '1', NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://k.example' }), /K9SWEB_FIXTURE/);
});

test('fixture 는 개발 환경에서는 허용, 프로덕션 단독은 허용', () => {
  assert.equal(loadConfig({ K9SWEB_FIXTURE: '1' }).fixture, true);
  assert.equal(loadConfig({ NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://k.example' }).fixture, false);
});

test('프로덕션은 PUBLIC_ORIGIN 필수, https 면 Secure 쿠키', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /PUBLIC_ORIGIN/);
  assert.equal(loadConfig({ PUBLIC_ORIGIN: 'https://k.example/' }).secureCookie, true);
  assert.equal(loadConfig({ PUBLIC_ORIGIN: 'https://k.example/' }).publicOrigin, 'https://k.example');
  assert.equal(loadConfig({ PUBLIC_ORIGIN: 'http://localhost:8080' }).secureCookie, false);
  assert.equal(loadConfig({}).metricsPort, 9090);
});
