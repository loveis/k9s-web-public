// 웹훅 HMAC 서명·검증과 형식별 페이로드 단위 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import { signWebhook, verifyWebhook, webhookPayload } from '../../server/src/notify/channels/webhook.ts';
import type { OutboundMsg } from '../../server/src/notify/channels/types.ts';

const m: OutboundMsg = { id: 9, rule: 'crash', ruleName: '파드 재시작 반복', sev: 'high', state: 'firing', cluster: 'c1', clusterEnv: 'prod', ns: 'ns1', target: 'pod/a', title: 't', body: 'b', cnt: 3, firstT: 1_700_000_000_000, lastT: 1_700_000_600_000, link: 'https://k9s/#inbox/9' };

test('서명은 sha256=<hex> 이고 "<ts>.<body>" 에 대해 계산된다', () => {
  const sig = signWebhook('s3cret', '1700000000', '{"a":1}');
  assert.match(sig, /^sha256=[0-9a-f]{64}$/);
  assert.equal(sig, signWebhook('s3cret', '1700000000', '{"a":1}'));
  assert.notEqual(sig, signWebhook('other', '1700000000', '{"a":1}'));
});

test('검증: 올바른 서명은 통과, 본문·시각·키 변조와 오래된 타임스탬프는 거부', () => {
  const now = 1_700_000_100_000, ts = '1700000050', body = '{"x":"y"}';
  const sig = signWebhook('k', ts, body);
  assert.ok(verifyWebhook('k', ts, body, sig, now));
  assert.ok(!verifyWebhook('k', ts, body + ' ', sig, now));
  assert.ok(!verifyWebhook('k', '1700000051', body, sig, now));
  assert.ok(!verifyWebhook('x', ts, body, sig, now));
  assert.ok(!verifyWebhook('k', ts, body, 'sha256=00', now));
  assert.ok(!verifyWebhook('k', ts, body, sig, now + 3_600_000), '1시간 지난 요청은 재전송으로 본다');
});

test('json 형식 필드', () => {
  const p = webhookPayload('json', m);
  assert.equal(p.event, 'alert');
  assert.equal(p.severity, 'high');
  assert.equal(p.namespace, 'ns1');
  assert.equal(p.firstAt, new Date(1_700_000_000_000).toISOString());
});

test('Alertmanager 호환 형식', () => {
  const p = webhookPayload('am', { ...m, state: 'resolved' }) as any;
  assert.equal(p.version, '4');
  assert.equal(p.status, 'resolved');
  assert.equal(p.alerts[0].labels.severity, 'critical');
  assert.equal(p.alerts[0].labels.alertname, '파드 재시작 반복');
  assert.ok(p.alerts[0].endsAt);
});

test('Teams MessageCard 형식', () => {
  const p = webhookPayload('teams', m) as any;
  assert.equal(p['@type'], 'MessageCard');
  assert.equal(p.themeColor, 'F04438');
  assert.equal(p.potentialAction[0].targets[0].uri, 'https://k9s/#inbox/9');
});
