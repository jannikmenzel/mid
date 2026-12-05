CREATE TABLE expense_recurring_new (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  description        TEXT,
  amount_cents       INTEGER NOT NULL CHECK (amount_cents > 0),
  currency           TEXT NOT NULL DEFAULT 'EUR',
  category_slug      TEXT REFERENCES categories(slug) ON DELETE SET NULL,
  note               TEXT,
  frequency          TEXT NOT NULL
                     CHECK (frequency IN ('weekly','biweekly','monthly','monthly_last_day','quarterly','half_yearly','yearly','custom')),
  frequency_interval INTEGER,
  anchor_day         INTEGER,
  end_type           TEXT NOT NULL DEFAULT 'never' CHECK (end_type IN ('never','on_date','after_count')),
  end_date           TEXT,
  end_count          INTEGER,
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','completed','canceled')),
  expenses_generated INTEGER NOT NULL DEFAULT 0,
  next_scheduled_at  TEXT NOT NULL,
  last_generated_at  TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  deductible_percent INTEGER NOT NULL DEFAULT 100 CHECK (deductible_percent BETWEEN 0 AND 100)
);

INSERT INTO expense_recurring_new (
  id, name, description, amount_cents, currency, category_slug, note, frequency, frequency_interval,
  anchor_day, end_type, end_date, end_count, status, expenses_generated, next_scheduled_at,
  last_generated_at, created_at, deductible_percent
)
SELECT
  id, name, description, amount_cents, currency, category_slug, note,
  CASE frequency
    WHEN 'monthly_date' THEN 'monthly'
    WHEN 'semi_annual' THEN 'half_yearly'
    WHEN 'annual' THEN 'yearly'
    ELSE frequency
  END,
  CASE WHEN frequency = 'custom' THEN MIN(MAX(COALESCE(frequency_interval, 30), 1), 3660) END,
  anchor_day, end_type, end_date, end_count, status, expenses_generated, next_scheduled_at,
  last_generated_at, created_at, deductible_percent
FROM expense_recurring;

DROP TABLE expense_recurring;
ALTER TABLE expense_recurring_new RENAME TO expense_recurring;
