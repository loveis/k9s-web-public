// WS 재연결 백오프(1초→30초 지수)와 렌더 스로틀 상수 확인
import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error 브라우저용 JS 모듈 (타입 선언 없음)
import { BACKOFF_MAX, BACKOFF_MIN, RENDER_MS, nextDelay } from '../../web/js/data/ws.js';

test('백오프는 1초에서 시작해 두 배씩 늘고 30초를 넘지 않는다', () => {
  assert.equal(BACKOFF_MIN, 1000);
  assert.equal(BACKOFF_MAX, 30000);
  const seq: number[] = [];
  let d: number = BACKOFF_MIN;
  for (let i = 0; i < 8; i++) { seq.push(d); d = nextDelay(d); }
  assert.deepEqual(seq, [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
});

test('증분 렌더는 2초에 한 번으로 제한된다', () => {
  assert.equal(RENDER_MS, 2000);
});
