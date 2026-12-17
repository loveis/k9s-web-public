// migrations/NNN_*.sql 을 트랜잭션으로 순서대로 적용하고 schema_migrations 에 기록하는 모듈
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUDIT_RETENTION_DAYS } from '../constants.ts';
import type { Db } from './db.ts';

const DEFAULT_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

/** SQL 안의 {{AUDIT_RETENTION_DAYS}} 를 상수 값으로 치환한다. (이미 적용된 트리거는 바뀌지 않는다.) */
function render(sql: string): string {
  return sql.replaceAll('{{AUDIT_RETENTION_DAYS}}', String(AUDIT_RETENTION_DAYS));
}

/** 적용한 마이그레이션 버전 목록을 반환한다. */
export function migrate(db: Db, dir: string = DEFAULT_DIR): number[] {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)');
  const done = new Set((db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version));
  const files = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  const applied: number[] = [];
  for (const f of files) {
    const version = Number(f.slice(0, 3));
    if (done.has(version)) continue;
    const sql = render(readFileSync(join(dir, f), 'utf8'));
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(version, f, Date.now());
    })();
    applied.push(version);
  }
  return applied;
}

export function currentVersion(db: Db): number {
  const r = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null } | undefined;
  return r?.v ?? 0;
}
