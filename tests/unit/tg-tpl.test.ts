// Telegram 메시지 형식(HTML·MarkdownV2 이스케이프) 단위 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import { tgEscHtml, tgEscMd, tgMessage } from '../../shared/tg-tpl.js';

const m = { sev: 'high' as const, state: 'firing' as const, title: '파드 <재시작> 반복', body: 'pod/a_b CrashLoopBackOff · 10분 안에 5번 (x)', cluster: 'acme-dev-cluster', ns: 'acme-dev', link: 'https://k9s.example.com/#inbox/1?a=1&b=2' };

test('HTML: 제목은 굵게, 본문은 code, 링크는 a 태그, 특수문자는 이스케이프', () => {
  const { text, parse_mode } = tgMessage(m, 'html');
  assert.equal(parse_mode, 'HTML');
  assert.match(text, /^🔴 <b>\[높음\] 파드 &lt;재시작&gt; 반복<\/b>\nacme-dev-cluster · acme-dev\n<code>pod\/a_b CrashLoopBackOff · 10분 안에 5번 \(x\)<\/code>\n<a href="https:\/\/k9s\.example\.com\/#inbox\/1\?a=1&amp;b=2">k9s web 에서 열기<\/a>$/);
});

test('MarkdownV2: 예약 문자를 모두 이스케이프하고 code 안은 ` 와 \\ 만', () => {
  const { text, parse_mode } = tgMessage({ ...m, title: 'a_b*c.d!' }, 'md');
  assert.equal(parse_mode, 'MarkdownV2');
  assert.match(text, /\*\\\[높음\\\] a\\_b\\\*c\\\.d\\!\*/);
  assert.match(text, /`pod\/a_b CrashLoopBackOff · 10분 안에 5번 \(x\)`/);
  assert.match(text, /\[k9s web 에서 열기\]\(https:\/\/k9s\.example\.com\/#inbox\/1\?a=1&b=2\)/);
  assert.equal(tgEscMd('_*[]()~`>#+-=|{}.!\\'), '\\_\\*\\[\\]\\(\\)\\~\\`\\>\\#\\+\\-\\=\\|\\{\\}\\.\\!\\\\');
  assert.equal(tgEscHtml('<a href="x">&</a>'), '&lt;a href="x"&gt;&amp;&lt;/a&gt;');
});

test('해결됨은 초록 표시와 [해결됨], 클러스터가 없으면 줄을 뺀다', () => {
  const { text } = tgMessage({ ...m, state: 'resolved', cluster: '', link: '' }, 'html');
  assert.match(text, /^🟢 <b>\[해결됨\] /);
  assert.equal(text.split('\n').length, 2);
});
