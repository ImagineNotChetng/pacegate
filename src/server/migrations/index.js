// Ordered schema migrations. Never edit a shipped migration; append a new one.
export default [
  {
    id: 1,
    name: 'init',
    sql: `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE admins (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  hard_expires_at INTEGER NOT NULL
);

CREATE TABLE teams (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  allowed_models TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  pause_message TEXT,
  paused_at TEXT,
  allowed_models TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE INDEX users_team ON users(team_id);

CREATE TABLE budgets (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('user','team','org')),
  subject_id INTEGER,
  per_member INTEGER NOT NULL DEFAULT 1,
  metric TEXT NOT NULL CHECK (metric IN ('usd','tokens')),
  period TEXT NOT NULL CHECK (period IN ('day','week','month')),
  limit_value REAL NOT NULL,
  warn_pct INTEGER,
  hard INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX budgets_subject ON budgets(scope, subject_id);

CREATE TABLE enroll_codes (
  id INTEGER PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  device_id INTEGER
);

CREATE TABLE devices (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  hostname TEXT, platform TEXT, os_user TEXT,
  claude_version TEXT, pacegate_version TEXT,
  strict INTEGER NOT NULL DEFAULT 0,
  fail_mode TEXT,
  account_email TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  last_telemetry_at TEXT,
  revoked_at TEXT
);
CREATE INDEX devices_user ON devices(user_id);

-- One row per Claude Code API request (one usage record from the session transcript). ts = server receive time (ms).
CREATE TABLE requests (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  event_ts INTEGER,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id INTEGER,
  session_id TEXT,
  request_id TEXT,
  model TEXT,
  usd_micros INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  query_source TEXT
);
CREATE INDEX requests_user_ts ON requests(user_id, ts);
CREATE INDEX requests_ts ON requests(ts);
CREATE INDEX requests_session ON requests(session_id, ts);
CREATE UNIQUE INDEX requests_dedup ON requests(device_id, request_id) WHERE request_id IS NOT NULL;

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id INTEGER,
  project TEXT,
  last_model TEXT,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id, last_at);
CREATE INDEX sessions_last ON sessions(last_at);

-- Aggregated Claude Code metrics (delta sums) per org-local day.
CREATE TABLE metric_daily (
  day TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  value REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (day, user_id, name)
);

-- Last cumulative value per series, to turn cumulative counters into deltas.
CREATE TABLE metric_series (
  key TEXT PRIMARY KEY,
  value REAL NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE activity (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  type TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  details TEXT
);
CREATE INDEX activity_ts ON activity(ts);
CREATE INDEX activity_user ON activity(user_id, ts);

CREATE TABLE alert_keys (key TEXT PRIMARY KEY, ts INTEGER NOT NULL);

CREATE TABLE audit (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,
  admin_id INTEGER,
  admin_username TEXT,
  action TEXT NOT NULL,
  target TEXT,
  details TEXT,
  ip TEXT
);
CREATE INDEX audit_ts ON audit(ts);
`,
  },
  {
    id: 2,
    name: 'hook-metering',
    // 12 Dec 2026: usage comes from the Stop/SubagentStop hooks reading the session transcript (no OpenTelemetry).
    // requests.request_id now holds the Claude API message id (msg_...), the de-dup key per device.
    sql: `
ALTER TABLE requests ADD COLUMN cache_creation_1h_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE requests ADD COLUMN web_search_requests INTEGER NOT NULL DEFAULT 0;
ALTER TABLE requests ADD COLUMN price_source TEXT;
ALTER TABLE devices RENAME COLUMN last_telemetry_at TO last_usage_at;
DROP TABLE IF EXISTS metric_daily;
DROP TABLE IF EXISTS metric_series;
`,
  },
];
