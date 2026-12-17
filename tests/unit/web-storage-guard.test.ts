// AC-F2 가드: localStorage·sessionStorage 는 web/js/data/prefs.js 에서만 쓰고, 키는 허용 목록(theme, cur)에 있어야 한다
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const ALLOWED = ['theme', 'cur'];

test('web/ 에서 localStorage·sessionStorage 는 prefs.js 와 index.html 의 테마 선적용 한 줄에서만 쓴다', () => {
  for (const f of walk('web').map((x) => x.replaceAll('\\', '/')).filter((x) => /\.(js|html)$/.test(x))) {
    const src = readFileSync(f, 'utf8');
    const uses = src.match(/(localStorage|sessionStorage|indexedDB|document\.cookie)/g) ?? [];
    if (f === 'web/js/data/prefs.js') continue;
    if (f === 'web/index.html') { // 테마 선적용 스크립트는 허용 키 하나만 읽는다
      assert.ok(uses.every((u) => u === 'localStorage') && uses.length === 1, `index.html 의 저장소 사용: ${uses}`);
      assert.match(src, /localStorage\.getItem\('k9sweb\.theme'\)/);
      continue;
    }
    assert.deepEqual(uses, [], `${f} 가 저장소를 직접 쓴다: ${uses}`);
  }
});

test('prefs.get/set 호출의 키는 모두 허용 목록에 있다', () => {
  const keys = new Set<string>();
  for (const f of walk('web/js').filter((x) => x.endsWith('.js')))
    for (const m of readFileSync(f, 'utf8').matchAll(/prefs\.(?:get|set)\(\s*(['"`])([^'"`]+)\1/g)) keys.add(m[2]!);
  assert.ok(keys.size > 0);
  for (const k of keys) assert.ok(ALLOWED.includes(k), `허용 목록에 없는 키: ${k}`);
});

test('prefs.js 의 PREF_KEYS 는 허용 목록과 같고, 목록 밖 키는 저장하지 않는다', async () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  // @ts-ignore 브라우저 모듈이라 선언 파일이 없다
  const { prefs, PREF_KEYS } = await import('../../web/js/data/prefs.js');
  assert.deepEqual([...PREF_KEYS].sort(), [...ALLOWED].sort());
  prefs.set('cur', 'c1'); prefs.set('token', 'x'); prefs.setTheme('dark');
  assert.deepEqual([...store.keys()].sort(), ['k9sweb.cur', 'k9sweb.theme']);
  assert.equal(prefs.get('token', 'd'), 'd');
});
