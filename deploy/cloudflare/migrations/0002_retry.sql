-- available_at: when the task may be handed out (again). retries: how often the
-- site asked to try again.
ALTER TABLE tasks ADD COLUMN available_at TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN retries INTEGER NOT NULL DEFAULT 0;
