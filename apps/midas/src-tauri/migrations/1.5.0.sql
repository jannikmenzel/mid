CREATE TABLE savings_goals (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  target_cents INTEGER NOT NULL CHECK (target_cents > 0),
  target_date  TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
