// U4 테스트 모드: SLACK_BASE_URL·TELEGRAM_API_BASE 는 K9SWEB_TEST_MODE=1 이고 production 이 아닐 때만 적용된다
import test from 'node:test';
import assert from 'node:assert/strict';
import { isTestMode } from '../../server/src/notify/channels/ssrf.ts';
import { SLACK_URL_RE, slackTarget } from '../../server/src/notify/channels/slack.ts';
import { telegramBase } from '../../server/src/notify/channels/telegram.ts';

const URL_ = 'https://hooks.slack.com/services/T0ACME/B07K9S/9fK2mQx7Lr';

test('테스트 모드 판정', () => {
  assert.ok(isTestMode({ K9SWEB_TEST_MODE: '1' }));
  assert.ok(isTestMode({ K9SWEB_TEST_MODE: '1', NODE_ENV: 'test' }));
  assert.ok(!isTestMode({ K9SWEB_TEST_MODE: '1', NODE_ENV: 'production' }));
  assert.ok(!isTestMode({}));
  assert.ok(!isTestMode({ K9SWEB_TEST_MODE: 'true' }));
});

test('Slack: 테스트 모드에서만 origin 을 바꾸고 경로는 유지, 저장 URL 은 디자인 검증을 통과', () => {
  assert.ok(SLACK_URL_RE.test(URL_));
  const base = 'http://127.0.0.1:18082';
  assert.equal(slackTarget(URL_, { K9SWEB_TEST_MODE: '1', SLACK_BASE_URL: base }), `${base}/services/T0ACME/B07K9S/9fK2mQx7Lr`);
  assert.equal(slackTarget(URL_, { SLACK_BASE_URL: base }), URL_, '테스트 모드가 아니면 무시');
  assert.equal(slackTarget(URL_, { K9SWEB_TEST_MODE: '1', NODE_ENV: 'production', SLACK_BASE_URL: base }), URL_, 'production 에서는 무시');
  assert.equal(slackTarget(URL_, { K9SWEB_TEST_MODE: '1' }), URL_, '덮어쓸 값이 없으면 그대로');
});

test('Telegram: 테스트 모드에서만 TELEGRAM_API_BASE 를 쓴다', () => {
  assert.equal(telegramBase({ K9SWEB_TEST_MODE: '1', TELEGRAM_API_BASE: 'http://127.0.0.1:18083/' }), 'http://127.0.0.1:18083');
  assert.equal(telegramBase({ TELEGRAM_API_BASE: 'http://127.0.0.1:18083' }), 'https://api.telegram.org');
  assert.equal(telegramBase({ K9SWEB_TEST_MODE: '1', NODE_ENV: 'production', TELEGRAM_API_BASE: 'http://evil' }), 'https://api.telegram.org');
});
