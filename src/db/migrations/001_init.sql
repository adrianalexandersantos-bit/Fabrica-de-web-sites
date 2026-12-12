-- WebFactory AI — esquema inicial.
-- Convención de procedencia de datos (data_kind):
--   real | estimated | projection | pending | unavailable | demo

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,              -- JSON
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login_at TEXT
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,              -- sha256 del token
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  ip TEXT, user_agent TEXT
);

CREATE TABLE secrets (
  name TEXT PRIMARY KEY,
  ciphertext TEXT NOT NULL, iv TEXT NOT NULL, tag TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE domains (
  id INTEGER PRIMARY KEY,
  hostname TEXT NOT NULL UNIQUE,
  base_url TEXT NOT NULL,           -- https://ejemplo.com
  site_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  default_language TEXT NOT NULL DEFAULT 'en',
  default_country TEXT NOT NULL DEFAULT 'US',
  publish_target TEXT NOT NULL DEFAULT '{}',   -- JSON {type:'localfs'|'ssh', ...}
  adsense_status TEXT NOT NULL DEFAULT 'none'
    CHECK (adsense_status IN ('none','pending','approved','needs_attention','rejected')),
  adsense_status_source TEXT,       -- 'adsense_api' | 'manual'
  adsense_client_id TEXT,           -- ca-pub-XXXXXXXX
  ga4_measurement_id TEXT,          -- G-XXXX
  ga4_property_id TEXT,             -- 123456789
  gsc_site_url TEXT,                -- sc-domain:ejemplo.com | https://ejemplo.com/
  contact_email TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  parent_id INTEGER REFERENCES categories(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE page_type_settings (
  type TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  config TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE opportunities (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  page_type TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  country TEXT NOT NULL DEFAULT 'US',
  language TEXT NOT NULL DEFAULT 'en',
  domain_id INTEGER REFERENCES domains(id),
  keyword TEXT,
  rationale TEXT,
  sources TEXT NOT NULL DEFAULT '[]',   -- JSON [{url,title,kind}]
  scores TEXT NOT NULL DEFAULT '{}',    -- JSON componentes de puntuación
  score REAL NOT NULL DEFAULT 0,
  est_cost_usd REAL,
  risks TEXT NOT NULL DEFAULT '[]',
  research TEXT,                        -- JSON resultado de investigación
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','expansion','discovery','search_console','optimization')),
  is_exploration INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'detected'
    CHECK (status IN ('detected','researching','researched','queued','converted','rejected','discarded','error')),
  status_reason TEXT,
  dedupe_key TEXT NOT NULL UNIQUE,
  data_quality TEXT NOT NULL DEFAULT 'low' CHECK (data_quality IN ('low','medium','high')),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_opp_status ON opportunities(status, score DESC);

-- Producción: cada página en fabricación (columnas 3..11 del Kanban).
CREATE TABLE productions (
  id INTEGER PRIMARY KEY,
  opportunity_id INTEGER REFERENCES opportunities(id),
  page_id INTEGER REFERENCES pages(id),       -- si es una optimización de página existente
  kind TEXT NOT NULL DEFAULT 'new' CHECK (kind IN ('new','optimization')),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  page_type TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  country TEXT NOT NULL,
  language TEXT NOT NULL,
  domain_id INTEGER NOT NULL REFERENCES domains(id),
  stage TEXT NOT NULL DEFAULT 'queued'
    CHECK (stage IN ('queued','building','testing','reviewing','awaiting_approval','publishing','published','optimizing','error','cancelled','rejected')),
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','running','paused','done','failed')),
  priority INTEGER NOT NULL DEFAULT 50,
  steps_done INTEGER NOT NULL DEFAULT 0,
  steps_total INTEGER NOT NULL DEFAULT 6,
  ai_model TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  spec TEXT,                 -- JSON spec generado
  html TEXT,                 -- HTML renderizado (sin inyección de anuncios)
  test_result TEXT,          -- JSON
  review_result TEXT,        -- JSON
  error TEXT,
  failed_stage TEXT,
  feedback TEXT,             -- JSON: problemas a corregir en el siguiente intento
  is_demo INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  stage_started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_prod_stage ON productions(stage);

CREATE TABLE production_logs (
  id INTEGER PRIMARY KEY,
  production_id INTEGER NOT NULL REFERENCES productions(id) ON DELETE CASCADE,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  level TEXT NOT NULL DEFAULT 'info',
  stage TEXT,
  message TEXT NOT NULL,
  data TEXT
);
CREATE INDEX idx_plog_prod ON production_logs(production_id, id);

-- Cola persistente de tareas.
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  priority INTEGER NOT NULL DEFAULT 50,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','dead','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  locked_by TEXT,
  locked_until TEXT,
  dedupe_key TEXT,
  last_error TEXT,
  result TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT
);
CREATE INDEX idx_tasks_claim ON tasks(status, run_at, priority DESC);
CREATE UNIQUE INDEX idx_tasks_dedupe ON tasks(dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('queued','running');

CREATE TABLE pages (
  id INTEGER PRIMARY KEY,
  domain_id INTEGER NOT NULL REFERENCES domains(id),
  production_id INTEGER REFERENCES productions(id),
  slug TEXT NOT NULL,
  path TEXT NOT NULL,                  -- /slug/
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  page_type TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  country TEXT NOT NULL,
  language TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','unpublished')),
  current_version INTEGER NOT NULL DEFAULT 1,
  adsense_enabled INTEGER NOT NULL DEFAULT 0,
  ga_enabled INTEGER NOT NULL DEFAULT 0,
  quality_score REAL,
  content_hash TEXT,
  fingerprint TEXT,                    -- JSON de shingles para detectar duplicados
  indexed INTEGER,                     -- NULL = desconocido
  index_checked_at TEXT,
  published_at TEXT,
  unpublished_at TEXT,
  unpublish_reason TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (domain_id, path)
);
CREATE INDEX idx_pages_pub ON pages(status, published_at);

CREATE TABLE page_versions (
  id INTEGER PRIMARY KEY,
  page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  spec TEXT NOT NULL,
  html TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (page_id, version)
);

CREATE TABLE activity (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  action TEXT NOT NULL,
  label TEXT,
  page TEXT, category TEXT, country TEXT, domain TEXT,
  status TEXT NOT NULL DEFAULT 'info',     -- ok | info | warn | error
  duration_ms INTEGER,
  cost_usd REAL,
  production_id INTEGER, page_id INTEGER, opportunity_id INTEGER,
  data TEXT
);
CREATE INDEX idx_activity_ts ON activity(id DESC);

CREATE TABLE api_usage (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  provider TEXT NOT NULL,
  model TEXT,
  operation TEXT NOT NULL,
  input_tokens INTEGER DEFAULT 0,
  output_tokens INTEGER DEFAULT 0,
  cache_read_tokens INTEGER DEFAULT 0,
  cache_write_tokens INTEGER DEFAULT 0,
  web_searches INTEGER DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  cost_kind TEXT NOT NULL DEFAULT 'estimated',  -- calculado por tokens * tarifa
  production_id INTEGER, opportunity_id INTEGER,
  ok INTEGER NOT NULL DEFAULT 1,
  error TEXT
);
CREATE INDEX idx_usage_ts ON api_usage(ts);

CREATE TABLE costs (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,                     -- YYYY-MM-DD
  category TEXT NOT NULL CHECK (category IN ('hosting','domain','api','software','other')),
  description TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  recurring TEXT NOT NULL DEFAULT 'none' CHECK (recurring IN ('none','monthly','yearly')),
  domain_id INTEGER REFERENCES domains(id),
  data_kind TEXT NOT NULL DEFAULT 'real',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Google Analytics 4, normalizado por dimensión.
-- dimension: total | organic_total | page | organic_page | country | organic_country | city |
--            device | browser | language | channel | hour | weekday | user_type
CREATE TABLE ga4_daily (
  date TEXT NOT NULL, domain_id INTEGER NOT NULL, dimension TEXT NOT NULL, value TEXT NOT NULL,
  users INTEGER DEFAULT 0, new_users INTEGER DEFAULT 0, sessions INTEGER DEFAULT 0,
  pageviews INTEGER DEFAULT 0, engagement_seconds REAL DEFAULT 0,
  data_kind TEXT NOT NULL DEFAULT 'real', synced_at TEXT NOT NULL,
  PRIMARY KEY (date, domain_id, dimension, value)
);

-- Search Console. dimension: total | page | country | query | device
CREATE TABLE gsc_daily (
  date TEXT NOT NULL, domain_id INTEGER NOT NULL, dimension TEXT NOT NULL, value TEXT NOT NULL,
  clicks INTEGER DEFAULT 0, impressions INTEGER DEFAULT 0, ctr REAL DEFAULT 0, position REAL,
  data_kind TEXT NOT NULL DEFAULT 'real', synced_at TEXT NOT NULL,
  PRIMARY KEY (date, domain_id, dimension, value)
);

-- AdSense. dimension: total | domain | country | domain_country ; value = clave.
CREATE TABLE adsense_daily (
  date TEXT NOT NULL, dimension TEXT NOT NULL, value TEXT NOT NULL,
  domain_id INTEGER,
  earnings REAL DEFAULT 0, impressions INTEGER DEFAULT 0, clicks INTEGER DEFAULT 0,
  page_views INTEGER DEFAULT 0, page_rpm REAL, ctr REAL, cpc REAL,
  currency TEXT,
  data_kind TEXT NOT NULL DEFAULT 'real', synced_at TEXT NOT NULL,
  PRIMARY KEY (date, dimension, value)
);

CREATE TABLE adsense_payments (
  id TEXT PRIMARY KEY, date TEXT, amount TEXT, currency TEXT, synced_at TEXT NOT NULL
);

CREATE TABLE sync_runs (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  started_at TEXT NOT NULL, finished_at TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  rows INTEGER DEFAULT 0, error TEXT, range_start TEXT, range_end TEXT
);

CREATE TABLE schedules (
  name TEXT PRIMARY KEY,
  task_kind TEXT NOT NULL,
  interval_seconds INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  payload TEXT NOT NULL DEFAULT '{}',
  description TEXT,
  last_run_at TEXT,
  next_run_at TEXT
);

CREATE TABLE discovery_runs (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL, finished_at TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  proposals INTEGER DEFAULT 0, accepted INTEGER DEFAULT 0,
  cost_usd REAL DEFAULT 0, error TEXT, notes TEXT
);
