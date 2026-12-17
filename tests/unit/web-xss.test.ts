// 서버가 준 문자열(Event reason·message·이름 등)이 상세 패널에서 HTML 이 아니라 글자로 그려지는지 확인하는 단위 시험
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// 브라우저 모듈의 '/shared/…' 절대 경로(서버 루트 기준)를 저장소의 shared/ 로 이어 준다
const SHARED = new URL('../../shared/', import.meta.url);
registerHooks({ resolve: (spec, ctx, next) => next(spec.startsWith('/shared/') ? new URL(spec.slice(8), SHARED).href : spec, ctx) });

const body = { innerHTML: '' };
const stub: any = { querySelector: () => body, querySelectorAll: () => [], addEventListener() {}, getElementById: () => body, documentElement: { dataset: {} }, createElement: () => ({ style: {}, classList: { add() {}, remove() {} } }) };
Object.assign(globalThis, { document: stub, window: globalThis, location: { hash: '', search: '', origin: 'http://x' }, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} } });
(globalThis as any).addEventListener = () => {};
const web = (p: string): Promise<any> => import(p); // 타입 선언이 없는 브라우저 모듈
const { renderTab, describe } = await web('../../web/js/views/drawer.js');
const { S } = await web('../../web/js/core/state.js');

const EVIL = '<b>x</b>';
const hasRawTag = (html: string): boolean => html.includes('<b>x</b>') || html.includes('<img');

test('Events 탭: reason·message 의 HTML 은 이스케이프된다', () => {
  S.dr = { kind: 'deploy', row: { name: 'web', ns: 'default' }, tab: 'events', edit: false,
    det: { events: [{ type: 'Warning', reason: EVIL, message: EVIL, count: 1, last: Date.now() }], describe: EVIL, yaml: '' } };
  renderTab();
  assert.ok(body.innerHTML.includes('&lt;b&gt;x&lt;/b&gt;'), body.innerHTML);
  assert.ok(!hasRawTag(body.innerHTML), body.innerHTML);
});

test('Describe 탭: Pod 이름·네임스페이스·노드·이미지가 이스케이프된다', () => {
  const r = { name: EVIL, ns: EVIL, node: EVIL, ip: EVIL, status: 'Running', restarts: 0, w: { kind: 'deploy', name: EVIL, hash: 'h' }, ctn: [{ name: EVIL, image: EVIL, ports: [EVIL] }] };
  const html: string = describe('pods', r);
  assert.ok(!hasRawTag(html), html.slice(0, 600));
});

test('Describe 탭: Event 객체 reason·kind 가 이스케이프된다', () => {
  const html: string = describe('events', { type: 'Normal', reason: EVIL, kind: EVIL, name: EVIL, count: 1, msg: EVIL });
  assert.ok(!hasRawTag(html), html);
});
