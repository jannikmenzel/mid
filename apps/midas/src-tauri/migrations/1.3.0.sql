CREATE TABLE security_dividends (
  security_id   TEXT NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  ex_date       TEXT NOT NULL,
  amount_micros INTEGER NOT NULL CHECK (amount_micros > 0),
  PRIMARY KEY (security_id, ex_date)
);

ALTER TABLE securities ADD COLUMN dividends_checked_at TEXT;
