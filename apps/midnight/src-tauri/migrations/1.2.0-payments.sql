CREATE TABLE midas_payments (
  transaction_id TEXT PRIMARY KEY,
  invoice_id     TEXT REFERENCES invoices(id) ON DELETE SET NULL,
  date           TEXT NOT NULL,
  amount_cents   INTEGER NOT NULL,
  imported_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_midas_payments_invoice ON midas_payments(invoice_id);
