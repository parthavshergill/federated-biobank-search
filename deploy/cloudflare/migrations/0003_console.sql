-- For the dev console. last_seen_at: the site's last call. trace: how a synthetic
-- site worked on the question.
ALTER TABLE sites ADD COLUMN last_seen_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z';
ALTER TABLE tasks ADD COLUMN trace TEXT;
ALTER TABLE tasks ADD COLUMN traced_at TEXT;
