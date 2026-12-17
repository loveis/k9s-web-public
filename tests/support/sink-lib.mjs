// 테스트용 HTTP sink 공통부: 받은 요청을 기록하고 /__requests 로 돌려준다 (DELETE 로 비움, POST /__quit 로 종료)
import { createServer } from 'node:http';

/** handler(req, rawBody) → {status, body, headers}. 기록 항목은 {method, url, headers, body} */
export function startSink(name, port, handler) {
  const seen = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      if (req.url === '/__requests') {
        if (req.method === 'DELETE') seen.length = 0;
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(seen));
      }
      if (req.url === '/__quit') { res.end('bye'); return setImmediate(() => process.exit(0)); }
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      const r = handler(req, body) ?? {};
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json', ...r.headers });
      res.end(r.body ?? '{}');
    });
  });
  server.listen(port, '127.0.0.1', () => console.log(`${name} listening on ${port}`));
  return server;
}
