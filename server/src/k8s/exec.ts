// K8s exec(WebSocket, v4.channel.k8s.io)를 브라우저 WS 와 바이너리로 이어 주고, 첫 명령을 가려서 감사로 넘긴다
import type { WebSocket } from 'ws';
import { redact } from '../audit/redact.ts';
import type { K8sClient } from './client.ts';
import { backpressure } from './backpressure.ts';

export interface ExecOpts { ns: string; pod: string; container: string }
export type ExecPhase = 'open' | 'cmd' | 'close';
/** 감사 기록 콜백: phase 별로 서버가 감사 행을 한 줄씩 쓴다 */
export type ExecRec = (phase: ExecPhase, msg: string, res: 'ok' | 'fail', detail?: Record<string, unknown>) => void;

const CH_IN = 0, CH_OUT = 1, CH_ERR = 2, CH_STATUS = 3, CH_RESIZE = 4;
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[O\]P^_].?/g;

const fmtDur = (ms: number): string => { const s = Math.round(ms / 1000); return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`; };

/** 입력된 바이트에서 처음 Enter 로 끝난 줄을 뽑아내는 상태 */
export class FirstLine {
  private line = '';
  done = false;
  /** 첫 줄이 완성되면 그 줄을, 아니면 null */
  feed(chunk: string): string | null {
    if (this.done) return null;
    for (const ch of chunk.replace(ANSI, '')) {
      if (ch === '\r' || ch === '\n') {
        const l = this.line.trim();
        this.line = '';
        if (l) { this.done = true; return l; }
      } else if (ch === '\x7f' || ch === '\b') this.line = this.line.slice(0, -1);
      else if (ch === '\x03' || ch === '\x15') this.line = '';
      else if (ch >= ' ') this.line += ch;
    }
    return null;
  }
}

/** K8s 소켓이 열리기 전 브라우저 입력을 모아 두는 버퍼 (합계 상한을 넘으면 push 가 false) */
export const PENDING_MAX = 256 * 1024;
export class PendingBuf {
  private items: [Buffer, boolean][] = [];
  private size = 0;
  private max: number;
  constructor(max = PENDING_MAX) { this.max = max; }
  push(b: Buffer, bin: boolean): boolean {
    if (this.size + b.length > this.max) return false;
    this.size += b.length; this.items.push([b, bin]);
    return true;
  }
  drain(): [Buffer, boolean][] { this.size = 0; return this.items.splice(0); }
}

export function serveExec(ws: WebSocket, client: K8sClient, o: ExecOpts, rec: ExecRec): void {
  const q: Record<string, string> = { command: '/bin/sh', stdin: 'true', stdout: 'true', stderr: 'false', tty: 'true' };
  if (o.container) q.container = o.container;
  const k = client.connectWs(`/api/v1/namespaces/${o.ns}/pods/${o.pod}/exec`, q, ['v4.channel.k8s.io', 'channel.k8s.io']);
  const sendJson = (m: unknown): void => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
  const first = new FirstLine();
  const pending = new PendingBuf();
  const out = backpressure(ws, k);
  const inp = backpressure(k, ws);
  let opened = false, started = 0, closed = false;

  const finish = (): void => {
    if (closed) return;
    closed = true;
    out.dispose(); inp.dispose();
    if (opened) { const ms = Date.now() - started; rec('close', `세션 종료 · ${fmtDur(ms)}`, 'ok', { phase: 'close', ms, cmd: first.done }); }
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(1000, 'exit');
    if (k.readyState === k.OPEN || k.readyState === k.CONNECTING) k.terminate();
  };
  const fail = (message: string, status = 502): void => {
    if (!opened && !closed) rec('open', message, 'fail', { phase: 'open', status });
    sendJson({ t: 'err', status, message });
    finish();
  };

  const onClient = (data: Buffer, isBinary: boolean): void => {
    if (isBinary) {
      const cmd = first.feed(data.toString('utf8'));
      if (cmd !== null) rec('cmd', redact(cmd), 'ok', { phase: 'cmd' });
      k.send(Buffer.concat([Buffer.from([CH_IN]), data]));
      inp.check();
      return;
    }
    let m: any;
    try { m = JSON.parse(data.toString('utf8')); } catch { return; }
    const [cols, rows] = Array.isArray(m?.resize) ? m.resize : [];
    if (Number.isInteger(cols) && Number.isInteger(rows) && cols > 0 && rows > 0 && cols <= 1000 && rows <= 1000) {
      k.send(Buffer.concat([Buffer.from([CH_RESIZE]), Buffer.from(JSON.stringify({ Width: cols, Height: rows }))]));
    }
  };
  ws.on('message', (d, isBinary) => { const b = Buffer.isBuffer(d) ? d : Buffer.concat(d as Buffer[]); if (opened) onClient(b, isBinary); else if (!pending.push(b, isBinary)) fail('연결 전 입력이 너무 큽니다.', 413); });
  ws.on('close', finish);
  ws.on('error', finish);

  k.on('open', () => {
    opened = true; started = Date.now();
    rec('open', `세션 시작 · ${o.container || '(기본 컨테이너)'}`, 'ok', { phase: 'open', container: o.container });
    sendJson({ t: 'ready' });
    for (const [b, bin] of pending.drain()) onClient(b, bin);
  });
  k.on('message', (d: Buffer) => {
    const b = Buffer.isBuffer(d) ? d : Buffer.concat(d as unknown as Buffer[]);
    const ch = b[0];
    if (b.length < 2 && ch !== CH_STATUS) return;
    if (ch === CH_OUT || ch === CH_ERR) {
      if (ws.readyState === ws.OPEN) { ws.send(b.subarray(1), { binary: true }); out.check(); }
    } else if (ch === CH_STATUS) {
      let st: any = {}; try { st = JSON.parse(b.subarray(1).toString('utf8')); } catch { /* 상태가 JSON 이 아님 */ }
      if (st.status !== 'Success') sendJson({ t: 'exit', message: String(st.message ?? '') });
      else sendJson({ t: 'exit', message: '' });
    }
  });
  k.on('unexpected-response', (req, res) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => {
      let msg = `HTTP ${res.statusCode}`; try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8')).message ?? msg; } catch { /* JSON 아님 */ }
      req.destroy();
      fail(msg, res.statusCode ?? 502);
    });
  });
  k.on('error', (e) => fail(e.message));
  k.on('close', finish);
}
