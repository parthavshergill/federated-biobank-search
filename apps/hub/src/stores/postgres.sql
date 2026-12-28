-- Hub state. Holds questions and counts, never patient data.
-- queries and tasks together are the audit trail: who asked what and why, and
-- what each site released. Rows are never deleted.

CREATE TABLE IF NOT EXISTS sites (
  id            TEXT COLLATE "C" PRIMARY KEY,
  manifest      JSONB NOT NULL,
  last_seen_at  TIMESTAMPTZ NOT NULL
);

-- What each site last published of its stock, for browsing.
CREATE TABLE IF NOT EXISTS site_stock (
  site_id  TEXT COLLATE "C" PRIMARY KEY REFERENCES sites,
  stock    JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS queries (
  id          UUID PRIMARY KEY,
  request     JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL
);

-- One question for one site. This table is the mailbox.
CREATE TABLE IF NOT EXISTS tasks (
  id           UUID PRIMARY KEY,
  query_id     UUID NOT NULL REFERENCES queries,
  site_id      TEXT COLLATE "C" NOT NULL REFERENCES sites,
  expires_at   TIMESTAMPTZ NOT NULL,  -- copied from the query so the index below covers it
  claimed_at   TIMESTAMPTZ,
  available_at TIMESTAMPTZ NOT NULL,  -- when it may be handed out (again)
  retries      INT NOT NULL,  -- how often the site asked to try again
  answer       JSONB,
  answered_at  TIMESTAMPTZ,
  trace        JSONB,  -- synthetic sites only
  traced_at    TIMESTAMPTZ,
  UNIQUE (query_id, site_id)
);

CREATE INDEX IF NOT EXISTS tasks_open ON tasks (site_id, expires_at) WHERE answer IS NULL;
