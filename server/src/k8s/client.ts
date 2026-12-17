// 정화된 kubeconfig 만으로 만드는 최소 K8s REST 클라이언트 (node:https). 파일·exec·프록시를 쓰지 않는다
import { Agent, request as httpsRequest, type RequestOptions } from 'node:https';
import type { IncomingMessage } from 'node:http';
import WebSocket from 'ws';
import type { SanitizedKc } from '../clusters/kubeconfig.ts';

export class K8sError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export interface WatchEvent { type: 'ADDED' | 'MODIFIED' | 'DELETED' | 'BOOKMARK' | 'ERROR'; object: any }

/** ListWatch 와 단위 테스트가 쓰는 최소 인터페이스 */
export interface KubeApi {
  getJson(path: string, query?: Record<string, string>): Promise<any>;
  watch(path: string, query: Record<string, string>, onEvent: (e: WatchEvent) => void, signal: AbortSignal): Promise<void>;
}

const b64 = (s: string): Buffer => Buffer.from(s, 'base64');

export class K8sClient implements KubeApi {
  private url: URL;
  private agent: Agent;
  private token?: string;

  constructor(kc: SanitizedKc) {
    this.url = new URL(kc.server);
    this.token = kc.token;
    this.agent = new Agent({
      ca: kc.caData ? b64(kc.caData) : undefined,
      cert: kc.certData ? b64(kc.certData) : undefined,
      key: kc.keyData ? b64(kc.keyData) : undefined,
      rejectUnauthorized: !kc.insecure,
      servername: kc.tlsServerName,
      keepAlive: true,
      maxSockets: 64,
    });
  }

  close(): void { this.agent.destroy(); }

  private opts(method: string, path: string, query: Record<string, string> | undefined, headers: Record<string, string>): RequestOptions {
    const qs = query && Object.keys(query).length ? '?' + new URLSearchParams(query).toString() : '';
    return {
      method, agent: this.agent, hostname: this.url.hostname, port: this.url.port || 443,
      path: this.url.pathname.replace(/\/$/, '') + path + qs,
      headers: { accept: 'application/json', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...headers },
    };
  }

  /** JSON 요청. 2xx 가 아니면 K8sError (Status.message 사용). */
  request(method: string, path: string, o: { query?: Record<string, string>; body?: unknown; contentType?: string; timeoutMs?: number } = {}): Promise<any> {
    return new Promise((resolve, reject) => {
      const data = o.body === undefined ? undefined : JSON.stringify(o.body);
      const headers: Record<string, string> = data ? { 'content-type': o.contentType ?? 'application/json', 'content-length': String(Buffer.byteLength(data)) } : {};
      const req = httpsRequest(this.opts(method, path, o.query, headers), (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: any; try { json = text ? JSON.parse(text) : {}; } catch { json = { message: text.slice(0, 200) }; }
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300) resolve(json);
          else reject(new K8sError(status, json?.message ?? `HTTP ${status}`));
        });
      });
      req.setTimeout(o.timeoutMs ?? 15_000, () => req.destroy(new Error('요청 시간 초과')));
      req.on('error', (e) => reject(e));
      if (data) req.write(data);
      req.end();
    });
  }

  /** 응답 본문을 스트림으로 돌려준다 (로그 등). 2xx 가 아니면 K8sError. signal 로 끊는다. */
  openStream(path: string, query: Record<string, string>, signal: AbortSignal): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const req = httpsRequest(this.opts('GET', path, query, { accept: '*/*' }), (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 200 && status < 300) return resolve(res);
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          let m = `HTTP ${status}`; try { m = JSON.parse(Buffer.concat(chunks).toString('utf8')).message ?? m; } catch { /* 본문이 JSON 이 아님 */ }
          reject(new K8sError(status, m));
        });
      });
      const onAbort = (): void => { req.destroy(); reject(new Error('aborted')); };
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
      req.on('error', reject);
      req.end();
    });
  }

  /** exec 같은 WebSocket 하위 자원에 같은 TLS·인증으로 연결한다. */
  connectWs(path: string, query: Record<string, string>, protocols: string[]): WebSocket {
    const host = this.url.hostname.includes(':') ? `[${this.url.hostname}]` : this.url.hostname;
    const u = `wss://${host}:${this.url.port || 443}${this.url.pathname.replace(/\/$/, '')}${path}?${new URLSearchParams(query).toString()}`;
    return new WebSocket(u, protocols, {
      handshakeTimeout: 15_000, // 응답 없는 API 서버에 소켓이 무기한 매달리지 않게
      agent: this.agent, // TLS 재료·servername·검증 옵션은 에이전트가 가진다
      headers: this.token ? { authorization: `Bearer ${this.token}` } : {},
    });
  }

  getJson(path: string, query?: Record<string, string>): Promise<any> {
    return this.request('GET', path, { query });
  }

  /** watch 스트림 (줄 단위 JSON). signal 로 끊으면 정상 종료, 서버가 닫으면 resolve, 오류면 reject. */
  watch(path: string, query: Record<string, string>, onEvent: (e: WatchEvent) => void, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const req = httpsRequest(this.opts('GET', path, { ...query, watch: 'true' }, {}), (res: IncomingMessage) => {
        if ((res.statusCode ?? 0) >= 300) {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            let m = `HTTP ${res.statusCode}`; try { m = JSON.parse(Buffer.concat(chunks).toString('utf8')).message ?? m; } catch { /* 본문이 JSON 이 아님 */ }
            reject(new K8sError(res.statusCode ?? 0, m));
          });
          return;
        }
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (s: string) => {
          buf += s;
          let i: number;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (line) { try { onEvent(JSON.parse(line)); } catch { /* 깨진 줄은 건너뜀 */ } }
          }
        });
        res.on('end', () => resolve());
        res.on('error', (e) => (signal.aborted ? resolve() : reject(e)));
      });
      const onAbort = (): void => { req.destroy(); resolve(); };
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
      req.on('error', (e) => (signal.aborted ? resolve() : reject(e)));
      req.end();
    });
  }
}
