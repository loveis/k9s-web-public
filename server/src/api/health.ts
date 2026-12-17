// /healthz /readyz 와 별도 포트의 Prometheus /metrics
import { createServer, type Server } from 'node:http';
import type { Db } from '../db/db.ts';
import { currentVersion } from '../db/migrate.ts';
import { verifyKeyCanary, type Secretbox } from '../crypto/secretbox.ts';
import { auditCounter } from '../audit/audit.ts';
import { log } from '../log.ts';

export const metrics = { http: new Map<string, number>() };

export function countHttp(route: string, status: number): void {
  const k = `${route}\u0000${status}`;
  metrics.http.set(k, (metrics.http.get(k) ?? 0) + 1);
}

let lastKeyLog = 0;

/** DB 열림 + 마이그레이션 완료 + 마스터 키 canary 검증. */
export function readiness(db: Db, box: Secretbox): { ready: boolean; checks: Record<string, boolean>; reason?: string } {
  const checks = { db: false, migrations: false, masterKey: false };
  let reason: string | undefined;
  try {
    db.prepare('SELECT 1').get();
    checks.db = true;
    checks.migrations = currentVersion(db) > 0;
    const k = verifyKeyCanary(db, box);
    checks.masterKey = k.ok;
    if (!k.ok) {
      reason = 'master_key_mismatch';
      if (Date.now() - lastKeyLog > 30_000) {
        lastKeyLog = Date.now();
        log('error', `master key mismatch (kid=${box.kid}): ${k.reason} — K9SWEB_MASTER_KEY 를 저장된 데이터를 만든 키로 되돌리세요. DB 는 덮어쓰지 않았습니다.`);
      }
    }
  } catch (e) {
    reason = 'db_error';
    log('error', 'readyz 검사 실패', { err: e instanceof Error ? e.message : String(e) });
  }
  return { ready: checks.db && checks.migrations && checks.masterKey, checks, reason };
}

export function renderMetrics(): string {
  const lines = [
    '# HELP k9sweb_up 프로세스가 떠 있으면 1',
    '# TYPE k9sweb_up gauge',
    'k9sweb_up 1',
    '# HELP k9sweb_http_requests_total HTTP 요청 수',
    '# TYPE k9sweb_http_requests_total counter',
  ];
  for (const [k, n] of metrics.http) {
    const [route, status] = k.split('\u0000');
    lines.push(`k9sweb_http_requests_total{route="${route}",status="${status}"} ${n}`);
  }
  lines.push('# HELP k9sweb_audit_writes_total 감사 기록 수 (프로세스 시작 이후)', '# TYPE k9sweb_audit_writes_total counter',
    `k9sweb_audit_writes_total ${auditCounter.writes}`);
  const extra = metricSources.flatMap((f) => f());
  if (extra.length) lines.push('# HELP k9sweb_informer_last_event_age_seconds 마지막 watch 이벤트 이후 경과 초', '# TYPE k9sweb_informer_last_event_age_seconds gauge', ...extra);
  return lines.join('\n') + '\n';
}

export function startMetricsServer(port: number, host: string): Server {
  const s = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/metrics') {
      res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' });
      res.end(renderMetrics());
    } else { res.writeHead(404); res.end(); }
  });
  s.listen(port, host);
  return s;
}

/** 다른 모듈(informer 등)이 /metrics 줄을 보태는 훅 */
export const metricSources: (() => string[])[] = [];
