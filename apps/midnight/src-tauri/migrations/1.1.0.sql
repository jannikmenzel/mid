ALTER TABLE categories ADD COLUMN kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense', 'income'));

INSERT OR IGNORE INTO categories (slug, name, color, sort, description, kind) VALUES
  ('income-services', 'Services', '#2E7D4F', 101, 'Project work and services you invoice', 'income'),
  ('income-retainers', 'Maintenance & retainers', '#3A9A7A', 102, 'Monthly fees for maintenance, support or hosting', 'income'),
  ('income-workshops', 'Workshops & training', '#5DAA68', 103, 'Courses, coaching and workshops you give', 'income'),
  ('income-talks', 'Talks & writing', '#1F5E3F', 104, 'Fees for talks, articles and books', 'income'),
  ('income-licences', 'Licences', '#7BAE3E', 105, 'Usage rights and licence fees', 'income'),
  ('income-commissions', 'Commissions', '#A0BE5A', 106, 'Referral and affiliate fees', 'income'),
  ('income-reimbursed', 'Recharged costs', '#5C7F4A', 107, 'Travel or material costs you pass on to customers', 'income'),
  ('income-grants', 'Grants & funding', '#8CC9A0', 108, 'Grants, subsidies and scholarships', 'income'),
  ('income-asset-sales', 'Sale of business assets', '#4F6F52', 109, 'Selling equipment you used for work', 'income'),
  ('income-other', 'Other income', '#A3B5A6', 110, NULL, 'income');

ALTER TABLE invoices ADD COLUMN category_slug TEXT REFERENCES categories(slug) ON DELETE SET NULL;
CREATE INDEX idx_invoices_category ON invoices(category_slug);

UPDATE invoices SET category_slug = 'income-services'
WHERE EXISTS (SELECT 1 FROM categories WHERE slug = 'income-services' AND kind = 'income');
