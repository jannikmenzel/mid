ALTER TABLE accounts ADD COLUMN business INTEGER NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN business INTEGER NOT NULL DEFAULT 0;

CREATE VIEW business_expenses AS
SELECT t.id, t.date, -t.amount_cents AS amount_cents, t.currency,
       COALESCE(t.name, t.counterparty, t.purpose) AS name, t.purpose,
       t.category_id, c.parent_id AS category_parent_id
FROM transactions t
JOIN accounts a ON a.id = t.account_id
LEFT JOIN categories c ON c.id = t.category_id
WHERE t.amount_cents < 0
  AND t.status = 'booked'
  AND t.mirror = 0
  AND t.transfer_peer_id IS NULL
  AND COALESCE(c.kind, '') <> 'transfer'
  AND (t.business = 1
       OR (a.business = 1
           AND COALESCE(t.category_id, '') NOT IN ('taxes', 'cash-withdrawal')
           AND COALESCE(c.parent_id, '') NOT IN ('taxes', 'cash-withdrawal')));
