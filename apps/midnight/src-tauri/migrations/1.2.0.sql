CREATE TABLE midas_imports (
  transaction_id TEXT PRIMARY KEY,
  expense_id     TEXT REFERENCES expenses(id) ON DELETE SET NULL,
  imported_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_midas_imports_expense ON midas_imports(expense_id);
