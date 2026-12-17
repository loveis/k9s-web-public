// 이메일 템플릿(제목·HTML·텍스트·하루 요약) 단위 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import { emDigest, emDoc, emHtml, emModel, emText, type EmMsg } from '../../shared/email-tpl.js';

const msg: EmMsg = {
  sev: 'high', state: 'firing', title: '파드 재시작 반복', body: 'pod/agent <b>x</b> CrashLoopBackOff & 5번', cluster: 'acme-dev-cluster', clusterEnv: 'dev', ns: 'acme-dev',
  target: 'pod/agent-x', cnt: 5, firstT: Date.UTC(2026, 0, 2, 3, 0), lastT: Date.UTC(2026, 0, 2, 3, 20), link: 'https://k9s.example.com/#inbox/7', ruleName: '파드 재시작 반복', cond: '10분 안에 5번',
};
const cfg = { from: 'k9s-alerts@acme.local', fromName: 'k9s web 알림', to: 'a@x.com, b@x.com', user: true };

test('즉시 알림 제목은 [k9s] [높음] 제목 — 클러스터', () => {
  const m = emModel({ kind: 'instant', cfg, msg });
  assert.equal(m.subj, '[k9s] [높음] 파드 재시작 반복 — acme-dev-cluster');
  assert.equal(m.from, 'k9s web 알림 <k9s-alerts@acme.local>');
});

test('해결됨 제목과 HTML 은 해결됨 표기', () => {
  const m = emModel({ kind: 'resolved', cfg, msg: { ...msg, state: 'resolved', resolvedT: msg.lastT } });
  assert.equal(m.subj, '[k9s] [해결됨] 파드 재시작 반복 — acme-dev-cluster');
  assert.match(emHtml(m), /해결됨 — 파드 재시작 반복/);
  assert.match(emText(m), /^\[해결됨\] 파드 재시작 반복/);
});

test('받는 사람: 설정 주소 + user 가 켜지면 사용자 이메일, 중복 제거', () => {
  const m = emModel({ kind: 'instant', cfg, userEmails: ['u@x.com', 'a@x.com'], msg });
  assert.deepEqual(m.rcpt, ['u@x.com', 'a@x.com', 'b@x.com']);
  assert.equal(m.toTxt, 'u@x.com 외 2명');
  assert.deepEqual(emModel({ kind: 'instant', cfg: { ...cfg, user: false }, userEmails: ['u@x.com'], msg }).rcpt, ['a@x.com', 'b@x.com']);
  assert.equal(emModel({ kind: 'instant', cfg: { user: false }, msg }).toTxt, '(받는 사람 없음)');
});

test('HTML 은 본문을 이스케이프하고 고정 밝은 색을 인라인으로 쓴다', () => {
  const html = emHtml(emModel({ kind: 'instant', cfg, msg }));
  assert.doesNotMatch(html, /<b>x<\/b>/);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt; CrashLoopBackOff &amp; 5번/);
  assert.match(html, /background:#F04438/);
  assert.match(html, /background:#fff/);
  assert.doesNotMatch(html, /prefers-color-scheme|var\(--/);
  assert.match(html, /href="https:\/\/k9s\.example\.com\/#inbox\/7"/);
  assert.match(html, /5번 묶임/);
  assert.match(emDoc(emModel({ kind: 'instant', cfg, msg })), /^<!doctype html>.*color-scheme/s);
});

test('텍스트 본문에는 클러스터·대상·횟수가 있다', () => {
  const t = emText(emModel({ kind: 'instant', cfg, msg }));
  assert.match(t, /클러스터    acme-dev-cluster/);
  assert.match(t, /대상        pod\/agent-x/);
  assert.match(t, /\(5번\)/);
  assert.match(t, /열기: https:\/\/k9s\.example\.com\/#inbox\/7/);
});

test('emDigest 는 높음을 빼고 24시간 안만, 최대 10건', () => {
  const now = Date.UTC(2026, 0, 3);
  const L = Array.from({ length: 14 }, (_, i) => ({ sev: i === 0 ? 'high' : 'mid', t: now - i * 60_000 }));
  const d = emDigest(L, now);
  assert.equal(d.length, 10);
  assert.ok(d.every((n) => n.sev !== 'high'));
  assert.equal(emDigest([{ sev: 'mid', t: now - 30 * 3600_000 }], now).length, 1, '24시간 안이 없으면 최근 것으로 대체');
});

test('하루 요약 제목과 본문', () => {
  const now = Date.UTC(2026, 0, 3, 0, 0);
  const items = [
    { sev: 'mid' as const, t: now - 3600_000, title: '노드 압박', body: 'node/n1 MemoryPressure', cnt: 2, state: 'firing' as const, cluster: 'c1', clusterEnv: 'prod' },
    { sev: 'low' as const, t: now - 7200_000, title: '권한 거부', body: 'kim 삭제 4번', cnt: 1, state: 'resolved' as const, cluster: 'c1', clusterEnv: 'prod' },
    { sev: 'low' as const, t: now - 7300_000, title: '포트포워드 끊김', body: 'svc/pg', cnt: 1, state: 'firing' as const, cluster: '', clusterEnv: '' },
  ];
  const m = emModel({ kind: 'digest', cfg, items, now });
  assert.match(m.subj, /^\[k9s\] 하루 요약 — .+ · 보통 1건 · 낮음 2건$/);
  const html = emHtml(m);
  assert.match(html, /지난 24시간 알림 요약/);
  assert.match(html, /c1 · PROD/);
  assert.match(html, /클러스터 밖/);
  assert.match(html, /×2/);
  assert.match(emText(m), /\[낮음\] 권한 거부 \(해결됨\)/);
});

test('푸터는 조용한 시간 정책과 그만 받기를 반영한다', () => {
  const ctx = { pol: { quiet: true, qhigh: true, qf: '22:00', qt: '08:00', self: true }, toLabel: '관리자만', host: 'k9s.x', base: 'https://k9s.x' };
  const html = emHtml(emModel({ kind: 'instant', cfg, msg, ctx }));
  assert.match(html, /「파드 재시작 반복」 규칙에 따라 <b>관리자만<\/b>에게/);
  assert.match(html, /22:00–08:00.*높음만 보내고/);
  assert.match(html, /이 알림 그만 받기/);
});
