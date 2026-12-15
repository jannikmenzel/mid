CREATE TABLE midas_contracts (
  contract_id TEXT PRIMARY KEY,
  series_id   TEXT REFERENCES expense_recurring(id) ON DELETE SET NULL,
  imported_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_midas_contracts_series ON midas_contracts(series_id);
