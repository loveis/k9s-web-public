// 스크린샷 시나리오 실행기: --mode=fixture 는 디자인(design/v1)과 web 을 같은 순서로 찍어 픽셀 diff 를 낸다
// 사용법: node tests/e2e/shots/run.mjs --mode=fixture --compare design/v1/index.html [--only=main,xray] [--max-diff=0.001] [--out=dir]
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from '../cdp.mjs';
import { startServer } from '../server.mjs';
import { decodePng, diffRatio } from './png.mjs';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const m = /^--([^=]+)(?:=(.*))?$/.exec(process.argv[i]);
  if (!m) continue;
  const next = process.argv[i + 1];
  if (m[2] !== undefined) args[m[1]] = m[2];
  else if (next !== undefined && !next.startsWith('--')) { args[m[1]] = next; i++; } else args[m[1]] = true;
}
const mode = args.mode ?? 'fixture';
const root = resolve(new URL('../../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const out = resolve(args.out ?? join(root, '.data/shots'));
const maxDiff = Number(args['max-diff'] ?? 0.001);
const ALL = ['main', 'xray', 'ctx', 'admin', 'users', 'audit', 'notify', 'inbox', 'email'];
const only = args.only ? String(args.only).split(',') : ALL;

/** 시나리오 한 번 실행: console.log 줄도 같이 모은다 */
async function runScenario(name, h) {
  const lines = []; const orig = console.log;
  console.log = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); if (!s.startsWith('shot ')) lines.push(s); orig(...a); };
  try { await (await import(pathToFileURL(join(root, `tests/e2e/shots/${name}.mjs`)).href)).default(h); } finally { console.log = orig; }
  await h.sleep(300);
  return lines;
}

async function fixtureMode() {
  if (!args.compare) throw new Error('--compare <design html> 가 필요합니다');
  const designUrl = pathToFileURL(resolve(root, String(args.compare))).href;
  const srv = await startServer({ fixture: true });
  const modules = readdirSync(join(root, 'web/js'), { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).filter((f) => f.endsWith('.js')).map((f) => '/js/' + f);
  const results = [];
  try {
    for (const name of only) {
      const dir = join(out, name); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
      const d = await launch({ url: designUrl, out: join(dir, 'design'), port: Number(process.env.K9S_CDP_PORT ?? 9400), deterministic: true });
      const dl = await runScenario(name, d); const derr = d.errs.slice(); d.close();
      const w = await launch({ url: srv.origin + '/', out: join(dir, 'web'), port: Number(process.env.K9S_CDP_PORT ?? 9400) + 1, deterministic: true, modules });
      const wl = await runScenario(name, w); const werr = w.errs.slice(); w.close();
      const ratios = d.shots.map((s) => {
        const a = decodePng(readFileSync(join(dir, 'design', s + '.png'))), b = decodePng(readFileSync(join(dir, 'web', s + '.png')));
        return [s, diffRatio(a, b)];
      });
      const worst = ratios.reduce((m, r) => (r[1] > m[1] ? r : m), ['-', 0]);
      const logDiff = dl.map((l, i) => (l === wl[i] ? null : `  design: ${l}\n  web   : ${wl[i]}`)).filter(Boolean);
      results.push({ name, worst, ok: worst[1] <= maxDiff && !werr.length, shots: ratios.length, werr, derr, logDiff, ratios });
      console.log(`[${name}] shots=${ratios.length} worst=${worst[0]} ${(worst[1] * 100).toFixed(4)}% ${worst[1] <= maxDiff ? 'OK' : 'FAIL'} web-errors=${werr.length} log-diff=${logDiff.length}`);
      for (const [s, r] of ratios) if (r > 0) console.log(`    ${s}: ${(r * 100).toFixed(4)}%`);
      if (werr.length) console.log('  web errors:\n   ' + werr.join('\n   '));
      if (logDiff.length) console.log('  log differences:\n' + logDiff.join('\n'));
    }
  } finally { srv.stop(); }
  console.log('\nSUMMARY');
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name} worst=${r.worst[0]} ${(r.worst[1] * 100).toFixed(4)}% (threshold ${(maxDiff * 100).toFixed(2)}%)`);
  console.log(`${results.filter((r) => r.ok).length} of ${results.length} scenarios pass`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

if (mode === 'fixture') await fixtureMode();
else if (mode === 'real') await (await import('./real.mjs')).realMode({ root, out });
else if (mode === 'notify-real') await (await import('./notify-real.mjs')).notifyRealMode({ root, out });
else throw new Error('알 수 없는 --mode ' + mode);
