-- Hub state. Holds questions and counts, never patient data.
-- queries and tasks together are the audit trail: who asked what and why, and
-- what each site released. Rows are never deleted.

CREATE TABLE IF NOT EXISTS sites (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL,
  manifest    JSONB  -- null until the site first connects
);

CREATE TABLE IF NOT EXISTS queries (
  id          UUID PRIMARY KEY,
  request     JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One question for one site. This table is the mailbox.
CREATE TABLE IF NOT EXISTS tasks (
  id           UUID PRIMARY KEY,
  query_id     UUID NOT NULL REFERENCES queries,
  site_id      TEXT NOT NULL REFERENCES sites,
  expires_at   TIMESTAMPTZ NOT NULL,
  claimed_at   TIMESTAMPTZ,
  answer       JSONB,
  answered_at  TIMESTAMPTZ,
  UNIQUE (query_id, site_id)
);

CREATE INDEX IF NOT EXISTS tasks_open ON tasks (site_id, expires_at) WHERE answer IS NULL;
