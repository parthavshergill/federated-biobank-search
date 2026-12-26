-- The D1 twin of apps/hub/src/stores/postgres.sql. JSON and ISO 8601 UTC times
-- are kept as text, which sorts correctly.
CREATE TABLE sites (
  id        TEXT PRIMARY KEY,
  manifest  TEXT NOT NULL
);

CREATE TABLE queries (
  id          TEXT PRIMARY KEY,
  request     TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);

CREATE TABLE tasks (
  id           TEXT PRIMARY KEY,
  query_id     TEXT NOT NULL REFERENCES queries,
  site_id      TEXT NOT NULL REFERENCES sites,
  expires_at   TEXT NOT NULL,
  claimed_at   TEXT,
  answer       TEXT,
  answered_at  TEXT,
  UNIQUE (query_id, site_id)
);

CREATE INDEX tasks_open ON tasks (site_id, expires_at) WHERE answer IS NULL;
