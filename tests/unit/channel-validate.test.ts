// 채널 설정 검증(디자인 chValidate)과 저장소(비밀 암호화·API 응답에 비밀 없음) 단위 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyInput, channelView, loadChannel, saveChannel, validateChannel } from '../../server/src/notify/channels/store.ts';
import { tempDb, testBox } from './helpers.ts';

const v = (type: Parameters<typeof validateChannel>[0], config: Record<string, any>, secret: string | null = null, on = true, o = {}) => validateChannel(type, { on, config, secret }, o);
const okEmail = { smtp: 'smtp.example.com:587', sec: 'starttls', auth: true, login: 'a@x.com', from: 'k9s@x.com', to: '', user: true, digest: true, digestHour: 9 };
const TOKEN = '123456789:AAH_abcdefghijklmnopqrstuvwxyz0123456';

test('꺼진 채널은 검사하지 않는다', () => {
  assert.deepEqual(v('slack', {}, null, false), {});
});

test('Slack: hooks.slack.com 주소와 # 채널', () => {
  assert.deepEqual(Object.keys(v('slack', { chan: 'k8s' }, 'https://evil.com/services/x')).sort(), ['chan', 'url']);
  assert.deepEqual(v('slack', { chan: '#k8s' }, 'https://hooks.slack.com/services/T/B/x'), {});
  assert.ok(v('slack', { chan: '#k8s' }, 'http://hooks.slack.com/services/T/B/x').url);
});

test('이메일: 정상값 통과, SMTP 규칙 (계정·비밀번호·From)', () => {
  assert.deepEqual(v('email', okEmail, 'pw'), {});
  assert.ok(v('email', { ...okEmail, login: ' ' }, 'pw').login, 'auth 켜면 login 필수');
  assert.ok(v('email', okEmail, null).pass, 'auth 켜면 pass 필수');
  assert.deepEqual(v('email', { ...okEmail, auth: false, login: '' }, null), {}, 'auth 끄면 둘 다 불필요');
  assert.ok(v('email', { ...okEmail, from: 'not-an-address' }, 'pw').from);
  assert.ok(v('email', { ...okEmail, from: '' }, 'pw').from);
  assert.ok(v('email', { ...okEmail, smtp: 'smtp.example.com' }, 'pw').smtp);
  assert.ok(v('email', { ...okEmail, to: 'a@x.com, bad' }, 'pw').to);
  assert.ok(v('email', { ...okEmail, user: false, to: '' }, 'pw').to, '받는 곳이 없음');
  assert.deepEqual(v('email', { ...okEmail, user: false, to: 'a@x.com, b@y.org' }, 'pw'), {});
  assert.ok(v('email', { ...okEmail, sec: 'tls' }, 'pw').sec);
  assert.ok(v('email', { ...okEmail, sec: 'none', auth: true }, 'pw').sec, '인증을 켠 채 암호화 없음은 거절');
  assert.deepEqual(v('email', { ...okEmail, sec: 'none', auth: false, login: '' }, null), {}, '인증 없는 사내 릴레이는 허용');
  assert.ok(v('email', { ...okEmail, digestHour: 24 }, 'pw').digestHour);
  assert.ok(v('email', { ...okEmail, smtp: '169.254.169.254:25' }, 'pw').smtp, 'SMTP 메타데이터 주소 차단');
  assert.deepEqual(v('email', { ...okEmail, smtp: '10.0.0.5:25' }, 'pw'), {}, '사설망 허용');
});

test('Telegram: 토큰·chat id 형식', () => {
  assert.deepEqual(v('telegram', { chat: '-1001234567890', fmt: 'html' }, TOKEN), {});
  assert.deepEqual(v('telegram', { chat: '@my_channel', fmt: 'md' }, TOKEN), {});
  assert.ok(v('telegram', { chat: '-100123', fmt: 'html' }, 'abc').token);
  assert.ok(v('telegram', { chat: 'room', fmt: 'html' }, TOKEN).chat);
  assert.ok(v('telegram', { chat: '12345', fmt: 'xml' }, TOKEN).fmt);
});

test('웹훅: https 만 (테스트 모드는 http 도), 메타데이터 차단, 형식', () => {
  assert.deepEqual(v('webhook', { url: 'https://gw.example.com/k9s', fmt: 'json' }), {});
  assert.ok(v('webhook', { url: 'http://gw.example.com/k9s', fmt: 'json' }).url);
  assert.deepEqual(v('webhook', { url: 'http://127.0.0.1:18081/h', fmt: 'am' }, null, true, { testMode: true }), {});
  assert.ok(v('webhook', { url: 'https://169.254.169.254/latest', fmt: 'json' }).url);
  assert.ok(v('webhook', { url: 'https://metadata.google.internal/x', fmt: 'json' }).url);
  assert.ok(v('webhook', { url: 'https://gw.example.com/k9s', fmt: 'xml' }).fmt);
});

test('저장소: 비밀은 secret_enc 에 암호문으로만, config 와 API 뷰에는 없다', () => {
  const { db, cleanup } = tempDb();
  try {
    const box = testBox();
    const cur = loadChannel(db, box, 'slack');
    const n = applyInput('slack', cur, { on: true, chan: '#k8s', url: 'https://hooks.slack.com/services/T/B/SECRETVALUE' });
    saveChannel(db, box, 'slack', n);
    const row = db.prepare("SELECT enabled, config, secret_enc FROM notify_channels WHERE type='slack'").get() as { enabled: number; config: string; secret_enc: string };
    assert.equal(row.enabled, 1);
    assert.ok(!row.config.includes('SECRETVALUE'));
    assert.ok(!row.secret_enc.includes('SECRETVALUE') && row.secret_enc.startsWith('v1:'));
    const back = loadChannel(db, box, 'slack');
    assert.equal(back.secret, 'https://hooks.slack.com/services/T/B/SECRETVALUE');
    const view = channelView(back);
    assert.equal(view.hasSecret, true);
    assert.ok(!JSON.stringify(view).includes('SECRETVALUE'));
    // 비밀 필드를 비우거나 생략하면 유지, 다른 필드만 바꾼다
    const n2 = applyInput('slack', back, { chan: '#other', url: '' });
    assert.equal(n2.secret, back.secret);
    saveChannel(db, box, 'slack', { on: n2.on, config: n2.config });
    const again = loadChannel(db, box, 'slack');
    assert.equal(again.secret, back.secret);
    assert.equal(again.config.chan, '#other');
    assert.equal(again.on, true);
  } finally { cleanup(); }
});

test('저장소: 행이 없으면 기본값과 hasSecret=false', () => {
  const { db, cleanup } = tempDb();
  try {
    const v = channelView(loadChannel(db, testBox(), 'email'));
    assert.equal(v.on, false);
    assert.equal(v.hasSecret, false);
    assert.equal(v.sec, 'starttls');
    assert.equal(v.digestHour, 9);
  } finally { cleanup(); }
});
