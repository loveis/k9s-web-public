// 헤드리스 Chrome 을 CDP 로 조작하는 E2E 공용 도우미 (페이지 열기, 평가, 키 입력, 스크린샷, 콘솔 오류 수집)
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

export const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 결정적 비교용: 시계 고정, 타이머(setInterval) 정지, Math.random 시드 고정. 디자인과 web 에 똑같이 주입한다. */
export const DETERMINISM = `(()=>{
  const RD=Date,base=RD.UTC(2026,11,16,3,0,0);
  class FD extends RD{constructor(...a){a.length?super(...a):super(base)}static now(){return base}}
  window.Date=FD;
  let s=1234567;Math.random=()=>{s=(s*1664525+1013904223)>>>0;return s/4294967296};
  window.setInterval=()=>0;
  const st=window.setTimeout;window.setTimeout=(f,d,...a)=>d===2600?0:st(f,d,...a); // 토스트 자동 숨김(2600ms)은 실행 속도에 따라 캡처가 달라지므로 끈다
})()`;

/**
 * @param {{url:string,out:string,port:number,deterministic?:boolean,ready?:string}} o
 * ready: 첫 렌더가 끝났음을 알리는 셀렉터 (기본 #login 안 폼 또는 #userBtn)
 */
export async function launch(o) {
  const prof = `${o.out}/prof-${o.port}`;
  rmSync(prof, { recursive: true, force: true });
  mkdirSync(o.out, { recursive: true });
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${o.port}`, '--window-size=1600,940', '--user-data-dir=' + prof, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
  let tabs;
  for (let i = 0; i < 60; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${o.port}/json`)).json(); break; } catch { await sleep(250); } }
  if (!tabs) throw new Error('Chrome 에 연결하지 못했습니다');
  const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pend = {}; const errs = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pend[d.id]) { pend[d.id](d); delete pend[d.id]; }
    if (d.method === 'Runtime.exceptionThrown') errs.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errs.push(d.params.args.map((a) => a.value || a.description).join(' '));
    if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') errs.push(`${d.params.entry.text} ${d.params.entry.url ?? ''}`);
  };
  const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  await cmd('Runtime.enable'); await cmd('Page.enable'); await cmd('Log.enable');
  await cmd('Emulation.setDeviceMetricsOverride', { width: 1600, height: 940, deviceScaleFactor: 1, mobile: false });
  if (o.deterministic) await cmd('Page.addScriptToEvaluateOnNewDocument', { source: DETERMINISM });
  await cmd('Page.navigate', { url: o.url });

  const raw = async (js) => {
    const r = await cmd('Runtime.evaluate', { expression: js, awaitPromise: true });
    if (r.result.exceptionDetails) errs.push('EVAL: ' + js.slice(0, 160) + ' → ' + r.result.exceptionDetails.exception?.description);
    return r.result.result?.value;
  };
  // web 은 ES 모듈이라 전역이 없다. 모든 모듈 export 를 모은 __G 안에서 평가해 디자인과 같은 식을 쓴다.
  const ev = o.modules ? (js) => raw(`with(window.__G){${js}\n}`) : raw;
  // 첫 렌더 대기 (디자인은 동기, web 은 모듈·fixture 를 불러온 뒤)
  const ready = o.ready ?? '#lgForm,#userBtn i,#userBtn';
  for (let i = 0; i < 80; i++) { if (await raw(`!!document.querySelector(${JSON.stringify(ready)})`)) break; await sleep(150); }
  await sleep(300);

  const h = {
    ws, cmd, ev, raw, errs, sleep, out: o.out, shots: [],
    key: (k) => ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true}))`),
    ctrl: (k) => ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},ctrlKey:true,bubbles:true}))`),
    login: async (u = 'admin', pw = 'admin1234') => { await ev(`document.querySelector('#lgId').value=${JSON.stringify(u)};document.querySelector('#lgPw').value=${JSON.stringify(pw)};document.querySelector('#lgForm').requestSubmit()`); await sleep(400); },
    shot: async (n) => { await sleep(350); const r = await cmd('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${o.out}/${n}.png`, Buffer.from(r.result.data, 'base64')); h.shots.push(n); console.log('shot', n); },
    logout_: async () => { await ev(`document.querySelector('#userBtn').click()`); await ev(`[...document.querySelectorAll('#cmenu .ci')].find(c=>c.textContent.includes('로그아웃')).click()`); await sleep(300); },
    clickSel: (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click()`),
    setv: (sel, v) => ev(`(()=>{const i=document.querySelector(${JSON.stringify(sel)});i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input',{bubbles:true}))})()`),
    chg: (sel, v) => ev(`(()=>{const s=document.querySelector(${JSON.stringify(sel)});s.value=${JSON.stringify(v)};s.dispatchEvent(new Event('change',{bubbles:true}))})()`),
    txt: (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.textContent.trim()`),
    menuT: () => ev(`[...document.querySelectorAll('#cmenu .ci')].map(s=>s.textContent.trim()).join(' | ')`),
    menu: () => ev(`[...document.querySelectorAll('#cmenu .ci span')].map(s=>s.textContent).join(' | ')`),
    rclick: (sel) => ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});const r=el.getBoundingClientRect();el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+260,clientY:r.top+r.height/2}))})()`),
    pick: async (t) => { await ev(`[...document.querySelectorAll('#cmenu .ci')].find(c=>c.textContent.includes(${JSON.stringify(t)})).click()`); await sleep(200); },
    log: (k, v) => console.log(k + ':', v),
    close: () => { try { ws.close(); } catch { /* 이미 닫힘 */ } chrome.kill(); },
  };
  if (o.modules) {
    await raw(`(async()=>{const G=window.__G={};for(const m of ${JSON.stringify(o.modules)}){const ns=await import(m);for(const k of Object.keys(ns))Object.defineProperty(G,k,{get:()=>ns[k],enumerable:true,configurable:true})}})()`);
  }
  return h;
}
