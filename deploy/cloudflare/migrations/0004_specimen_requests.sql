-- Requests saved from the search page. body is the whole request, as JSON.
CREATE TABLE specimen_requests (reference TEXT PRIMARY KEY, created_at TEXT NOT NULL, body TEXT NOT NULL);
