use std::collections::HashMap;

use chrono::Datelike;
use serde::{Deserialize, Serialize};

use rusqlite::Connection;

use crate::db::{load_settings, AppState};
use crate::error::AppResult;
use crate::util::{parse_date, today_iso};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(default)]
pub struct Retention {
    #[schemars(description = "Invoices, expenses and their receipts.")]
    pub receipts_years: u32,
    #[schemars(description = "Tax documents and records.")]
    pub records_years: u32,
    #[schemars(description = "Contracts, quotes and correspondence.")]
    pub letters_years: u32,
}

impl Default for Retention {
    fn default() -> Self {
        Self {
            receipts_years: 8,
            records_years: 10,
            letters_years: 6,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Receipt,
    Record,
    Letter,
}

impl Retention {
    pub fn years(&self, kind: Kind) -> u32 {
        match kind {
            Kind::Receipt => self.receipts_years,
            Kind::Record => self.records_years,
            Kind::Letter => self.letters_years,
        }
    }

    pub fn until(&self, kind: Kind, date: &str) -> Option<String> {
        let day = parse_date(date.get(..10)?)?;
        let year = i64::from(day.year()) + i64::from(self.years(kind).clamp(1, 99));
        Some(format!("{year:04}-12-31"))
    }
}

pub fn kind_of_type(doc_type: &str) -> Option<Kind> {
    match doc_type.trim().to_lowercase().as_str() {
        "invoice" | "rechnung" | "receipt" | "beleg" => Some(Kind::Receipt),
        "tax" | "steuer" => Some(Kind::Record),
        "contract" | "vertrag" | "quote" | "angebot" | "correspondence" | "korrespondenz" => {
            Some(Kind::Letter)
        }
        _ => None,
    }
}

pub fn expired(until: Option<&str>, today: &str) -> bool {
    until.is_some_and(|u| u < today)
}

pub fn invoice_until(
    rules: &Retention,
    status: &str,
    issue_date: &str,
    paid_at: Option<&str>,
) -> Option<String> {
    if !crate::vault::is_issued(status) {
        return None;
    }
    let basis = paid_at.filter(|p| *p > issue_date).unwrap_or(issue_date);
    rules.until(Kind::Receipt, basis)
}

type InvoiceRow = (
    String,
    String,
    Option<String>,
    String,
    String,
    Option<String>,
);

fn invoice_rows(conn: &Connection) -> AppResult<Vec<InvoiceRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, invoice_number, customer_id, status, issue_date, paid_at FROM invoices",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            r.get(3)?,
            r.get(4)?,
            r.get(5)?,
        ))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[derive(Debug, Serialize)]
pub struct Expired {
    pub id: String,
    pub name: String,
    pub retention_until: String,
    pub customer_id: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ExpiredCustomer {
    pub id: String,
    pub customer_name: String,
    pub retention_until: String,
}

#[derive(Debug, Serialize)]
pub struct RetentionOverview {
    pub documents: Vec<Expired>,
    pub invoices: Vec<Expired>,
    pub expenses: Vec<Expired>,
    pub customers: Vec<ExpiredCustomer>,
}

pub fn customer_deadlines(
    conn: &Connection,
    rules: &Retention,
) -> AppResult<HashMap<String, String>> {
    let mut map = HashMap::new();
    for (_, _, customer, status, issue, paid) in invoice_rows(conn)? {
        if let Some(customer) = customer {
            latest(
                &mut map,
                customer,
                invoice_until(rules, &status, &issue, paid.as_deref()),
            );
        }
    }
    let mut stmt = conn.prepare(
        "SELECT d.customer_id, d.invoice_id IS NOT NULL, d.receipt_id IS NOT NULL, d.doc_type,
                COALESCE(
                  (SELECT MAX(i.issue_date, COALESCE(i.paid_at, i.issue_date)) FROM invoices i WHERE i.id = d.invoice_id),
                  (SELECT e.date FROM receipts r JOIN expenses e ON e.id = r.expense_id WHERE r.id = d.receipt_id),
                  d.date, d.created_at)
         FROM documents d WHERE d.customer_id IS NOT NULL",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, bool>(1)?,
            r.get::<_, bool>(2)?,
            r.get::<_, Option<String>>(3)?,
            r.get::<_, String>(4)?,
        ))
    })?;
    for row in rows {
        let (customer, invoice, receipt, doc_type, date) = row?;
        let source = (invoice || receipt).then_some(Kind::Receipt);
        let until = crate::vault::retention_of(rules, source, doc_type.as_deref(), &date);
        latest(&mut map, customer, until);
    }
    Ok(map)
}

fn sorted<T>(mut list: Vec<T>, key: impl Fn(&T) -> (&str, &str)) -> Vec<T> {
    list.sort_by(|a, b| key(a).cmp(&key(b)));
    list
}

pub fn overview(conn: &Connection, today: &str) -> AppResult<RetentionOverview> {
    let rules = load_settings(conn)?.retention;
    let gone = |until: &Option<String>| expired(until.as_deref(), today);

    let documents = crate::vault::search_documents(conn, None, None, -1)?
        .into_iter()
        .filter(|d| d.invoice_id.is_none() && d.expense_id.is_none() && gone(&d.retention_until))
        .filter_map(|d| {
            Some(Expired {
                retention_until: d.retention_until?,
                name: d.title.unwrap_or(d.name),
                id: d.id,
                customer_id: d.customer_id,
            })
        })
        .collect();

    let invoices = invoice_rows(conn)?
        .into_iter()
        .filter_map(|(id, number, _, status, issue, paid)| {
            let until = invoice_until(&rules, &status, &issue, paid.as_deref());
            gone(&until).then_some(Expired {
                id,
                name: number,
                retention_until: until?,
                customer_id: None,
            })
        })
        .collect();

    let mut stmt = conn.prepare("SELECT id, name, date FROM expenses")?;
    let expenses = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .filter_map(|(id, name, date)| {
            let until = rules.until(Kind::Receipt, &date);
            gone(&until).then_some(Expired {
                id,
                name,
                retention_until: until?,
                customer_id: None,
            })
        })
        .collect();

    let deadlines = customer_deadlines(conn, &rules)?;
    let mut stmt = conn.prepare("SELECT id, name FROM customers")?;
    let customers = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .filter_map(|(id, customer_name)| {
            let until = deadlines.get(&id).cloned();
            gone(&until).then_some(ExpiredCustomer {
                id,
                customer_name,
                retention_until: until?,
            })
        })
        .collect();

    Ok(RetentionOverview {
        documents: sorted(documents, |e: &Expired| (&e.retention_until, &e.name)),
        invoices: sorted(invoices, |e: &Expired| (&e.retention_until, &e.name)),
        expenses: sorted(expenses, |e: &Expired| (&e.retention_until, &e.name)),
        customers: sorted(customers, |e: &ExpiredCustomer| {
            (&e.retention_until, &e.customer_name)
        }),
    })
}

pub async fn retention_overview(state: &AppState) -> AppResult<RetentionOverview> {
    let conn = state.conn()?;
    overview(&conn, &today_iso())
}

pub fn latest(map: &mut HashMap<String, String>, key: String, until: Option<String>) {
    let Some(until) = until else { return };
    let entry = map.entry(key).or_default();
    if *entry < until {
        *entry = until;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn periods_end_with_the_calendar_year() {
        let r = Retention::default();
        assert_eq!(
            r.until(Kind::Receipt, "2026-05-03").as_deref(),
            Some("2034-12-31")
        );
        assert_eq!(
            r.until(Kind::Record, "2026-12-31").as_deref(),
            Some("2036-12-31")
        );
        assert_eq!(
            r.until(Kind::Letter, "2026-01-01T09:00:00Z").as_deref(),
            Some("2032-12-31"),
            "timestamps count by their day"
        );
        assert_eq!(r.until(Kind::Record, "kein Datum"), None);
    }

    #[test]
    fn periods_follow_the_settings() {
        let r = Retention {
            receipts_years: 10,
            records_years: 12,
            letters_years: 0,
        };
        assert_eq!(r.years(Kind::Receipt), 10);
        assert_eq!(
            r.until(Kind::Record, "2020-06-01").as_deref(),
            Some("2032-12-31")
        );
        assert_eq!(
            r.until(Kind::Letter, "2020-06-01").as_deref(),
            Some("2021-12-31"),
            "periods last at least one year"
        );
        let huge = Retention {
            receipts_years: u32::MAX,
            ..Retention::default()
        };
        assert_eq!(
            huge.until(Kind::Receipt, "2020-06-01").as_deref(),
            Some("2119-12-31"),
            "periods are capped at 99 years"
        );
    }

    #[test]
    fn document_types_map_in_both_languages() {
        assert_eq!(kind_of_type("Rechnung"), Some(Kind::Receipt));
        assert_eq!(kind_of_type(" receipt "), Some(Kind::Receipt));
        assert_eq!(kind_of_type("Steuer"), Some(Kind::Record));
        assert_eq!(kind_of_type("Contract"), Some(Kind::Letter));
        assert_eq!(kind_of_type("Angebot"), Some(Kind::Letter));
        assert_eq!(kind_of_type("Korrespondenz"), Some(Kind::Letter));
        assert_eq!(kind_of_type("Versicherung"), None);
        assert_eq!(kind_of_type(""), None);
    }

    #[test]
    fn expires_the_day_after_the_deadline() {
        assert!(!expired(Some("2026-12-31"), "2026-12-31"));
        assert!(expired(Some("2026-12-31"), "2027-01-01"));
        assert!(!expired(None, "2099-01-01"));
    }

    #[test]
    fn invoices_count_from_the_later_of_issue_and_payment() {
        let r = Retention::default();
        assert_eq!(
            invoice_until(&r, "paid", "2025-12-20", Some("2026-01-05")).as_deref(),
            Some("2034-12-31")
        );
        assert_eq!(
            invoice_until(&r, "unpaid", "2025-12-20", None).as_deref(),
            Some("2033-12-31")
        );
        let short = Retention {
            receipts_years: 1,
            ..Retention::default()
        };
        assert_eq!(
            invoice_until(&short, "paid", "2025-12-20", Some("2026-01-05")).as_deref(),
            Some("2027-12-31"),
            "invoices follow the period for receipts, not the one for records"
        );
        assert_eq!(invoice_until(&r, "draft", "2010-01-01", None), None);
        assert_eq!(invoice_until(&r, "scheduled", "2010-01-01", None), None);
    }

    fn seed() -> Connection {
        let conn = crate::db::open_in_memory().unwrap();
        conn.execute_batch(
            "INSERT INTO customers (id, name) VALUES ('old', 'Altkunde GmbH'), ('new', 'Neukunde AG'), ('none', 'Interessent');
             INSERT INTO invoices (id, invoice_number, customer_id, status, issue_date, due_date, paid_at) VALUES
               ('i-old', 'RE-2014-1', 'old', 'paid', '2014-03-01', '2014-03-15', '2014-04-01'),
               ('i-new', 'RE-2025-1', 'new', 'unpaid', '2025-01-10', '2025-01-24', NULL),
               ('i-draft', 'RE-2010-1', 'new', 'draft', '2010-01-01', '2010-01-15', NULL);
             INSERT INTO expenses (id, date, name, amount_cents) VALUES
               ('e-old', '2015-02-01', 'Druckerpapier', 1990),
               ('e-new', '2020-02-01', 'Monitor', 19900);
             INSERT INTO documents (id, name, path, date, doc_type, customer_id) VALUES
               ('doc-old', 'angebot.pdf', '/x', '2019-05-01', 'Angebot', 'old'),
               ('doc-own', 'steuer.pdf', '/x', '2010-05-01', 'Steuer', NULL),
               ('doc-new', 'vertrag.pdf', '/x', '2024-05-01', 'Vertrag', 'new');
             INSERT INTO documents (id, name, path, date, invoice_id) VALUES ('doc-linked', 'RE-2014-1.pdf', '/x', '2014-03-01', 'i-old');",
        )
        .unwrap();
        conn
    }

    #[test]
    fn customers_are_kept_as_long_as_their_longest_deadline() {
        let conn = seed();
        let map = customer_deadlines(&conn, &Retention::default()).unwrap();
        assert_eq!(map.get("old").map(String::as_str), Some("2025-12-31"));
        assert_eq!(map.get("new").map(String::as_str), Some("2033-12-31"));
        assert!(!map.contains_key("none"), "no records, no deadline");
    }

    #[test]
    fn ledger_entries_follow_the_period_for_receipts() {
        let conn = seed();
        let page = crate::ledger::query_ledger(&conn, &Default::default()).unwrap();
        let until = |id: &str| {
            page.items
                .iter()
                .find(|e| e.id == id)
                .and_then(|e| e.retention_until.clone())
        };
        assert_eq!(until("i-old").as_deref(), Some("2022-12-31"));
        assert_eq!(until("e-old").as_deref(), Some("2023-12-31"));
    }

    #[test]
    fn overview_lists_what_may_be_deleted() {
        let conn = seed();
        let o = overview(&conn, "2026-12-15").unwrap();
        let ids = |list: &[Expired]| list.iter().map(|e| e.id.clone()).collect::<Vec<_>>();
        assert_eq!(
            ids(&o.documents),
            ["doc-old"],
            "synced and own documents stay"
        );
        assert_eq!(ids(&o.invoices), ["i-old"]);
        assert_eq!(o.invoices[0].name, "RE-2014-1");
        assert_eq!(o.invoices[0].retention_until, "2022-12-31");
        assert_eq!(ids(&o.expenses), ["e-old"]);
        assert_eq!(o.customers.len(), 1);
        assert_eq!(o.customers[0].id, "old");
        assert_eq!(o.customers[0].customer_name, "Altkunde GmbH");
    }

    #[test]
    fn latest_keeps_the_longest_deadline() {
        let mut map = HashMap::new();
        latest(&mut map, "c".into(), Some("2030-12-31".into()));
        latest(&mut map, "c".into(), Some("2028-12-31".into()));
        latest(&mut map, "c".into(), None);
        latest(&mut map, "d".into(), None);
        assert_eq!(map.get("c").map(String::as_str), Some("2030-12-31"));
        assert!(!map.contains_key("d"));
    }
}
