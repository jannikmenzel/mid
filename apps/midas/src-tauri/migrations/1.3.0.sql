CREATE TABLE security_classes (
  security_id TEXT NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  taxonomy    TEXT NOT NULL CHECK (taxonomy IN ('sectors', 'regions', 'risk')),
  category    TEXT NOT NULL,
  weight_bp   INTEGER NOT NULL CHECK (weight_bp > 0 AND weight_bp <= 10000),
  source      TEXT NOT NULL DEFAULT 'manual',
  PRIMARY KEY (security_id, taxonomy, category)
);

CREATE TABLE allocation_targets (
  taxonomy  TEXT NOT NULL CHECK (taxonomy IN ('sectors', 'regions', 'risk')),
  category  TEXT NOT NULL,
  target_bp INTEGER NOT NULL CHECK (target_bp >= 0 AND target_bp <= 10000),
  PRIMARY KEY (taxonomy, category)
);

CREATE TABLE custom_targets (
  security_id TEXT PRIMARY KEY REFERENCES securities(id) ON DELETE CASCADE,
  target_bp   INTEGER NOT NULL CHECK (target_bp >= 0 AND target_bp <= 10000)
);

CREATE TABLE security_dividends (
  security_id   TEXT NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
  ex_date       TEXT NOT NULL,
  amount_micros INTEGER NOT NULL CHECK (amount_micros > 0),
  PRIMARY KEY (security_id, ex_date)
);

ALTER TABLE securities ADD COLUMN dividends_checked_at TEXT;
