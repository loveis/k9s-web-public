// README·Helm 저장소 첫 화면에 쓰는 화면 이미지를 데모 데이터(fixture)로 찍어 screenshots/ 에 저장하는 스크립트
// 사용법: 공개 저장소(k9s-web-public)에서 node scripts/readme-shots.mjs   (Chrome 필요. 실제 클러스터에 붙지 않는다)
// 비공개 저장소에서 찍으면 샘플 데이터의 내부 이름이 이미지에 남는다 — 이미지는 공개 저장소에서만 찍고 커밋한다.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launch } from '../tests/e2e/cdp.mjs';
import { startServer } from '../tests/e2e/server.mjs';

const root = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (existsSync(join(root, 'scripts/export-public.sh'))) { console.error('비공개 저장소입니다. 내보낸 공개 저장소(k9s-web-public)에서 실행하세요.'); process.exit(1); }
const tmp = join(root, '.data/readme-shots'), out = join(root, 'screenshots');
rmSync(tmp, { recursive: true, force: true }); mkdirSync(out, { recursive: true });

const srv = await startServer({ fixture: true });
let h;
try {
  h = await launch({ url: srv.origin + '/', out: tmp, port: 9430, deterministic: true });
  const { ev, key, sleep, shot, clickSel, pick } = h;
  await h.login();
  // 데모 표시(하단 '가상 데이터')와 안내 토스트는 문서용 화면에서 뺀다. CSP 가 <style> 삽입을 막으므로 찍기 직전에 요소를 직접 숨긴다
  const save = async (name) => {
    await sleep(300);
    await ev(`document.querySelector('#toast').innerHTML='';document.querySelectorAll('.keys .ver').forEach(e=>e.style.display='none')`);
    await shot(name); copyFileSync(join(tmp, name + '.png'), join(out, name + '.png'));
  };

  await ev(`document.querySelector('[data-v=pods]').click()`);
  for (let i = 0; i < 14; i++) await key('j');
  await key('Enter'); await key('l'); await sleep(800);
  await save('pods-logs');

  await key('Escape'); await ev(`document.querySelector('[data-v=cm]').click()`); await sleep(200);
  for (let i = 0; i < 3; i++) await key('j');
  await key('y'); await sleep(300);
  await save('configmap-yaml');

  await key('Escape'); await clickSel('#userBtn'); await pick('알림 설정'); await sleep(300);
  await save('notify-rules');
} finally { h?.close(); srv.stop(); }
console.log('저장:', out);
