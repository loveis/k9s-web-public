// P4 통합 테스트 공용: 시험 네임스페이스의 셸 파드, /ws/logs·/ws/exec 연결 도우미
import WebSocket from 'ws';
import { kubectl, until, type App } from './harness.ts';
import { setupNs } from './p3-support.ts';

export const NS = 'k9sweb-p4';
export const POD = 'talker';
export const CTN = 'main';

/** 1초마다 한 줄씩 쓰는 파드(sh 가 있는 앱 이미지, 외부 pull 없음) */
export const p4Objects = (): unknown[] => [{
  apiVersion: 'v1', kind: 'Pod', metadata: { name: POD }, spec: {
    terminationGracePeriodSeconds: 1,
    containers: [{ name: CTN, image: 'k9s-web:dev', imagePullPolicy: 'Never', command: ['sh', '-c', 'i=0; while true; do echo "tick $i"; i=$((i+1)); sleep 1; done'] }],
  },
}];

export function setupP4(): void {
  setupNs(NS, p4Objects());
  kubectl('-n', NS, 'wait', '--for=condition=Ready', `pod/${POD}`, '--timeout=120s');
}

export interface Stream { sock: WebSocket; json: any[]; bins: Buffer[]; text(): string; send(d: string | Buffer): void; sendJson(m: unknown): void; closed: Promise<number>; waitText(re: RegExp, ms?: number): Promise<void>; waitJson(pred: (m: any) => boolean, ms?: number): Promise<any> }

/** /ws/logs·/ws/exec 에 연결한다. 업그레이드가 거절되면 {status} 를 가진 오류로 reject. */
export function openStream(app: App, path: string, cookie: string | null, o: { origin?: string } = {}): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const sock = new WebSocket(`ws://${new URL(app.origin).host}${path}`, { headers: { ...(cookie ? { cookie } : {}), origin: o.origin ?? app.origin } });
    const json: any[] = [], bins: Buffer[] = [];
    const closed = new Promise<number>((r) => sock.on('close', (c) => r(c)));
    sock.on('message', (d: Buffer, bin: boolean) => { if (bin) bins.push(Buffer.from(d)); else json.push(JSON.parse(d.toString())); });
    const s: Stream = {
      sock, json, bins, closed,
      text: () => Buffer.concat(bins).toString('utf8'),
      send: (d) => sock.send(d, { binary: true }),
      sendJson: (m) => sock.send(JSON.stringify(m)),
      waitText: (re, ms = 20_000) => until(() => re.test(s.text()), ms, String(re)).then(() => undefined),
      waitJson: (pred, ms = 20_000) => until(() => json.find(pred), ms, 'ws json'),
    };
    sock.on('open', () => resolve(s));
    sock.on('unexpected-response', (_req, res) => reject(Object.assign(new Error(`upgrade ${res.statusCode}`), { status: res.statusCode })));
    sock.on('error', () => undefined);
  });
}
