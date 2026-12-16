CREATE VIEW business_income AS
SELECT t.id, t.date, t.amount_cents, t.currency,
       COALESCE(t.name, t.counterparty, t.purpose) AS name, t.counterparty, t.purpose
FROM transactions t
JOIN accounts a ON a.id = t.account_id
LEFT JOIN categories c ON c.id = t.category_id
WHERE t.amount_cents > 0
  AND t.status = 'booked'
  AND t.mirror = 0
  AND t.transfer_peer_id IS NULL
  AND t.refund_peer_id IS NULL
  AND COALESCE(c.kind, '') <> 'transfer'
  AND (t.business = 1 OR a.business = 1);
