// 파드 로그를 K8s 에서 스트리밍해 WS 로 중계한다 (follow·previous·tail, 배압, 클라이언트가 닫으면 중단)
import type { WebSocket } from 'ws';
import { K8sError, type K8sClient } from './client.ts';
import { backpressure } from './backpressure.ts';

export interface LogOpts { ns: string; pod: string; container: string; follow: boolean; previous: boolean; tail: number }

export const DEFAULT_TAIL = 400, MAX_TAIL = 5000;
const MAX_LINE = 65_536;

/** 서버 → 클라이언트 JSON: {t:'lines',lines} · {t:'end'} · {t:'err',status,message} */
export function serveLogs(ws: WebSocket, client: K8sClient, o: LogOpts): void {
  const ac = new AbortController();
  const send = (m: unknown): void => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
  ws.on('close', () => ac.abort());
  ws.on('error', () => ac.abort());
  const query: Record<string, string> = { timestamps: 'true', tailLines: String(o.tail) };
  if (o.container) query.container = o.container;
  if (o.follow) query.follow = 'true';
  if (o.previous) query.previous = 'true';

  client.openStream(`/api/v1/namespaces/${o.ns}/pods/${o.pod}/log`, query, ac.signal).then((res) => {
    const bp = backpressure(ws, res);
    let buf = '';
    res.setEncoding('utf8');
    res.on('data', (s: string) => {
      buf += s;
      const lines = buf.split('\n');
      buf = lines.pop()!;
      if (buf.length > MAX_LINE) { lines.push(buf); buf = ''; }
      const out = lines.map((l) => l.replace(/\r$/, ''));
      if (out.length) { send({ t: 'lines', lines: out }); bp.check(); }
    });
    res.on('end', () => {
      bp.dispose();
      if (buf) send({ t: 'lines', lines: [buf] });
      send({ t: 'end' });
      ws.close(1000, 'end');
    });
    res.on('error', () => { bp.dispose(); if (!ac.signal.aborted) { send({ t: 'err', status: 502, message: '로그 스트림이 끊겼습니다.' }); ws.close(1011, 'stream'); } });
    ws.on('close', () => { bp.dispose(); res.destroy(); });
  }, (e: unknown) => {
    if (ac.signal.aborted) return;
    send({ t: 'err', status: e instanceof K8sError ? e.status : 502, message: e instanceof Error ? e.message : String(e) });
    ws.close(1000, 'err');
  });
}
