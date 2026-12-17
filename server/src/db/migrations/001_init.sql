-- k9s web 초기 스키마 (사용자·세션·클러스터·권한·감사·알림·설정)

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL DEFAULT '',
  role          TEXT NOT NULL CHECK (role IN ('admin','user')),
  pw_hash       TEXT NOT NULL,
  tmp           INTEGER NOT NULL DEFAULT 0 CHECK (tmp IN (0,1)),
  enabled       INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  mute          TEXT NOT NULL DEFAULT '{}',
  fail_count    INTEGER NOT NULL DEFAULT 0,
  locked_until  INTEGER NOT NULL DEFAULT 0,
  pw_at         INTEGER,
  last_login_at INTEGER,
  prev_login_at INTEGER,
  created_at    INTEGER NOT NULL
);

CREATE TABLE sessions (
  id_hash      TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  persistent   INTEGER NOT NULL DEFAULT 0 CHECK (persistent IN (0,1)),
  ip           TEXT NOT NULL DEFAULT '',
  ua           TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_exp ON sessions(expires_at);

CREATE TABLE clusters (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL UNIQUE,
  env            TEXT NOT NULL CHECK (env IN ('prod','stg','dev','local')),
  kubeconfig_enc TEXT NOT NULL,
  context        TEXT NOT NULL DEFAULT '',
  server_display TEXT NOT NULL DEFAULT '',
  ro             INTEGER NOT NULL DEFAULT 0 CHECK (ro IN (0,1)),
  is_default     INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)),
  fail_streak    INTEGER NOT NULL DEFAULT 0,
  last_ok_at     INTEGER,
  last_err       TEXT,
  created_at     INTEGER NOT NULL
);

-- "권한 없음" 은 행이 없는 것으로 표현한다.
CREATE TABLE grants (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cluster_id TEXT NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
  level      TEXT NOT NULL CHECK (level IN ('view','edit')),
  PRIMARY KEY (user_id, cluster_id)
);

-- 감사 로그. t 는 epoch ms. u/cl 은 삭제된 사용자·클러스터 이후에도 남아야 하므로 FK 를 걸지 않는다.
CREATE TABLE audit (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  t      INTEGER NOT NULL,
  u      TEXT NOT NULL DEFAULT '',
  act    TEXT NOT NULL,
  tgt    TEXT NOT NULL DEFAULT '',
  ns     TEXT NOT NULL DEFAULT '',
  cl     TEXT NOT NULL DEFAULT '',
  res    TEXT NOT NULL CHECK (res IN ('ok','deny','fail')),
  msg    TEXT NOT NULL DEFAULT '',
  ip     TEXT NOT NULL DEFAULT '',
  req_id TEXT NOT NULL DEFAULT '',
  detail TEXT
);
CREATE INDEX idx_audit_t ON audit(t);
CREATE INDEX idx_audit_ut ON audit(u, t);
CREATE INDEX idx_audit_clt ON audit(cl, t);
CREATE INDEX idx_audit_actt ON audit(act, t);

-- 불변 트리거. 보존 일수는 migrate.ts 가 AUDIT_RETENTION_DAYS 상수를 {{...}} 자리에 치환한다.
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit
BEGIN
  SELECT RAISE(ABORT, 'audit_immutable');
END;

CREATE TRIGGER audit_no_early_delete BEFORE DELETE ON audit
WHEN OLD.t > (CAST(strftime('%s','now') AS INTEGER) * 1000 - {{AUDIT_RETENTION_DAYS}} * 86400000)
BEGIN
  SELECT RAISE(ABORT, 'audit_immutable');
END;

CREATE TABLE notify_rules (
  id         TEXT PRIMARY KEY,
  enabled    INTEGER NOT NULL DEFAULT 1,
  sev        TEXT NOT NULL,
  params     TEXT NOT NULL DEFAULT '{}',
  scope      TEXT NOT NULL DEFAULT '"all"',
  recipients TEXT NOT NULL DEFAULT '',
  channels   TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE notify_channels (
  type       TEXT PRIMARY KEY CHECK (type IN ('app','browser','slack','telegram','email','webhook')),
  enabled    INTEGER NOT NULL DEFAULT 0,
  config     TEXT NOT NULL DEFAULT '{}',
  secret_enc TEXT,
  last_ok_at INTEGER,
  last_err   TEXT
);

CREATE TABLE settings (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

CREATE TABLE notifications (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  t            INTEGER NOT NULL,
  first_t      INTEGER NOT NULL,
  rule         TEXT NOT NULL,
  sev          TEXT NOT NULL,
  cl           TEXT NOT NULL DEFAULT '',
  tgt          TEXT NOT NULL DEFAULT '',
  ns           TEXT NOT NULL DEFAULT '',
  title        TEXT NOT NULL,
  body         TEXT NOT NULL DEFAULT '',
  actor        TEXT NOT NULL DEFAULT '',
  state        TEXT NOT NULL DEFAULT 'firing' CHECK (state IN ('firing','resolved')),
  resolved_t   INTEGER,
  cnt          INTEGER NOT NULL DEFAULT 1,
  sent_to      TEXT NOT NULL DEFAULT '[]',
  dedup_key    TEXT NOT NULL,
  last_sent_t  INTEGER
);
CREATE INDEX idx_notifications_dedup ON notifications(dedup_key, state);
CREATE INDEX idx_notifications_t ON notifications(t);

CREATE TABLE notification_reads (
  notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (notification_id, user_id)
);

CREATE TABLE deliveries (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  notification_id INTEGER REFERENCES notifications(id) ON DELETE CASCADE,
  channel         TEXT NOT NULL,
  t               INTEGER NOT NULL,
  ok              INTEGER NOT NULL DEFAULT 0,
  attempt         INTEGER NOT NULL DEFAULT 1,
  err             TEXT
);

CREATE TABLE digest_runs (
  day     TEXT PRIMARY KEY,
  sent_at INTEGER NOT NULL
);
