CREATE TABLE contracts_new (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  category_id        TEXT REFERENCES categories(id) ON DELETE SET NULL,
  account_id         TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  amount_cents       INTEGER NOT NULL,
  currency           TEXT NOT NULL DEFAULT 'EUR',
  frequency          TEXT NOT NULL CHECK (frequency IN ('weekly', 'biweekly', 'monthly', 'monthly_last_day', 'quarterly', 'half_yearly', 'yearly', 'custom')),
  interval_days      INTEGER,
  first_due          TEXT NOT NULL,
  start_date         TEXT,
  min_term_months    INTEGER,
  renewal_months     INTEGER,
  notice_value       INTEGER,
  notice_unit        TEXT CHECK (notice_unit IN ('days', 'weeks', 'months')),
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'cancelled')),
  end_date           TEXT,
  contract_number    TEXT,
  customer_number    TEXT,
  match_counterparty TEXT,
  note               TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

INSERT INTO contracts_new (
  id, name, category_id, account_id, amount_cents, currency, frequency, interval_days, first_due,
  start_date, min_term_months, renewal_months, notice_value, notice_unit, status, end_date,
  contract_number, customer_number, match_counterparty, note, created_at, updated_at
)
SELECT
  id, name, category_id, account_id, amount_cents, currency, frequency, interval_days, first_due,
  start_date, min_term_months, renewal_months, notice_value, notice_unit, status, end_date,
  contract_number, customer_number, match_counterparty, note, created_at, updated_at
FROM contracts;

DROP TABLE contracts;
ALTER TABLE contracts_new RENAME TO contracts;
