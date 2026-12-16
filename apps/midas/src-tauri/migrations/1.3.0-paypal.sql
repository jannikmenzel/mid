CREATE TABLE connections (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('fints', 'wealthfolio', 'paypal')),
  name          TEXT NOT NULL,
  blz           TEXT,
  user_id       TEXT,
  url           TEXT,
  folder        TEXT,
  last_sync_at  TEXT,
  last_error    TEXT,
  created_at    TEXT NOT NULL
);

INSERT INTO connections (id, kind, name, blz, user_id, url, last_sync_at, last_error, created_at)
  SELECT id, kind, name, blz, user_id, url, last_sync_at, last_error, created_at FROM bank_connections;

DROP TABLE bank_connections;

ALTER TABLE connections RENAME TO bank_connections;
