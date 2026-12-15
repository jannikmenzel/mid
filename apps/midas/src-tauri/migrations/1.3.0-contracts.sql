ALTER TABLE contracts ADD COLUMN business INTEGER NOT NULL DEFAULT 0;

DROP VIEW business_expenses;

CREATE VIEW business_expenses AS
SELECT t.id, t.date, -t.amount_cents AS amount_cents, t.currency,
       COALESCE(t.name, t.counterparty, t.purpose) AS name, t.purpose,
       t.category_id, c.parent_id AS category_parent_id, t.contract_id
FROM transactions t
JOIN accounts a ON a.id = t.account_id
LEFT JOIN categories c ON c.id = t.category_id
LEFT JOIN contracts k ON k.id = t.contract_id
WHERE t.amount_cents < 0
  AND t.status = 'booked'
  AND t.mirror = 0
  AND t.transfer_peer_id IS NULL
  AND COALESCE(c.kind, '') <> 'transfer'
  AND (t.business = 1
       OR COALESCE(k.business, 0) = 1
       OR (a.business = 1
           AND COALESCE(t.category_id, '') NOT IN ('taxes', 'cash-withdrawal')
           AND COALESCE(c.parent_id, '') NOT IN ('taxes', 'cash-withdrawal')));

CREATE VIEW business_contracts AS
SELECT k.id, k.name, -k.amount_cents AS amount_cents, k.currency,
       k.category_id, c.parent_id AS category_parent_id,
       k.frequency, k.interval_days, k.first_due, k.end_date, k.status
FROM contracts k
LEFT JOIN accounts a ON a.id = k.account_id
LEFT JOIN categories c ON c.id = k.category_id
WHERE k.amount_cents < 0
  AND COALESCE(c.kind, '') <> 'transfer'
  AND (k.business = 1
       OR (COALESCE(a.business, 0) = 1
           AND COALESCE(k.category_id, '') NOT IN ('taxes', 'cash-withdrawal')
           AND COALESCE(c.parent_id, '') NOT IN ('taxes', 'cash-withdrawal')));
