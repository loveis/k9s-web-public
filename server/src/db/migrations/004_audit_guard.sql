-- 감사 불변 트리거의 오류 문구를 구분한다 (UPDATE 는 항상 금지, 보존 기간 안의 DELETE 는 금지). 보존 일수는 migrate.ts 가 치환한다.
DROP TRIGGER audit_no_update;
DROP TRIGGER audit_no_early_delete;

CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit
BEGIN
  SELECT RAISE(ABORT, 'audit is append-only');
END;

CREATE TRIGGER audit_no_early_delete BEFORE DELETE ON audit
WHEN OLD.t > (CAST(strftime('%s','now') AS INTEGER) * 1000 - {{AUDIT_RETENTION_DAYS}} * 86400000)
BEGIN
  SELECT RAISE(ABORT, 'audit retention: row too new');
END;
