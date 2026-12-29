use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::{Datelike, NaiveDate};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::activities;
use crate::db::{load_settings, AppState};
use crate::error::AppResult;
use crate::expenses::{suggested_deductible_percent, upsert_expense, ExpenseInput};
use crate::i18n::tr;
use crate::util::{iso, new_id, parse_date, today};
use mid_core::schedule::Frequency;

#[derive(Debug, Clone, Default, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(default)]
pub struct MidasSync {
    #[schemars(
        description = "Takes over the business expenses marked in Midas on this computer in the background."
    )]
    pub enabled: bool,
    #[schemars(
        description = "Only bookings from this date on (YYYY-MM-DD). Empty means 1 January of the current year."
    )]
    pub since: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum MidasState {
    Missing,
    Outdated,
    Found,
}

#[derive(Debug, Serialize)]
pub struct MidasStatus {
    pub state: MidasState,
    pub imported: i64,
    pub payments: i64,
}

#[derive(Debug, Default, Serialize)]
pub struct MidasSynced {
    pub expenses: Vec<String>,
    pub invoices: Vec<String>,
    #[serde(skip)]
    pub(crate) paid: Vec<String>,
}

struct Booking {
    id: String,
    date: String,
    amount_cents: i64,
    currency: String,
    name: Option<String>,
    purpose: Option<String>,
    category: Option<String>,
    parent: Option<String>,
    contract: Option<String>,
}

struct Payment {
    id: String,
    date: String,
    amount_cents: i64,
    currency: String,
    name: Option<String>,
    counterparty: Option<String>,
    purpose: Option<String>,
}

struct Billed {
    id: String,
    number: String,
    amount_cents: i64,
    currency: String,
    customer: Option<String>,
    issue_date: String,
    received: i64,
    paid: bool,
}

struct Contract {
    id: String,
    name: String,
    amount_cents: i64,
    currency: String,
    category: Option<String>,
    parent: Option<String>,
    frequency: String,
    interval_days: Option<i64>,
    first_due: String,
    end_date: Option<String>,
    status: String,
}

const CATEGORIES: &[(&str, &str)] = &[
    ("software", "software"),
    ("subscriptions", "software"),
    ("electronics", "hardware"),
    ("internet-phone", "telecom"),
    ("education", "training"),
    ("public-transport", "travel"),
    ("sharing", "travel"),
    ("travel", "travel"),
    ("dining", "meals"),
    ("insurance", "insurance"),
    ("memberships", "insurance"),
    ("fees", "banking-fees"),
];

pub fn midas_db(own_dir: &Path) -> PathBuf {
    locate(own_dir, std::env::var_os("MIDAS_DATA_DIR"))
}

fn locate(own_dir: &Path, env: Option<OsString>) -> PathBuf {
    env.map(PathBuf::from)
        .unwrap_or_else(|| own_dir.with_file_name("app.midas"))
        .join("midas.db")
}

fn open(path: &Path) -> AppResult<Option<Connection>> {
    if !path.is_file() {
        return Ok(None);
    }
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(Duration::from_secs(5))?;
    Ok(Some(conn))
}

fn has_view(midas: &Connection) -> AppResult<bool> {
    let found: i64 = midas.query_row(
        "SELECT COUNT(*) FROM sqlite_master
         WHERE name IN ('business_expenses', 'business_contracts', 'business_income')",
        [],
        |r| r.get(0),
    )?;
    Ok(found == 3)
}

fn imported_count(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row("SELECT COUNT(*) FROM midas_imports", [], |r| r.get(0))?)
}

fn payment_count(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row(
        "SELECT COUNT(*) FROM midas_payments WHERE invoice_id IS NOT NULL",
        [],
        |r| r.get(0),
    )?)
}

pub fn status_of(conn: &Connection, midas_db: &Path) -> AppResult<MidasStatus> {
    let state = match open(midas_db).ok().flatten() {
        None => MidasState::Missing,
        Some(midas) if !has_view(&midas)? => MidasState::Outdated,
        Some(_) => MidasState::Found,
    };
    Ok(MidasStatus {
        state,
        imported: imported_count(conn)?,
        payments: payment_count(conn)?,
    })
}

fn start(since: &str, today: NaiveDate) -> String {
    parse_date(since.trim())
        .map(iso)
        .unwrap_or_else(|| format!("{}-01-01", today.year()))
}

fn bookings(midas: &Connection, from: &str) -> AppResult<Vec<Booking>> {
    let mut stmt = midas.prepare(
        "SELECT id, date, amount_cents, currency, name, purpose, category_id, category_parent_id, contract_id
         FROM business_expenses WHERE date >= ?1 AND amount_cents > 0 ORDER BY date, id",
    )?;
    let rows = stmt.query_map(params![from], |r| {
        Ok(Booking {
            id: r.get(0)?,
            date: r.get(1)?,
            amount_cents: r.get(2)?,
            currency: r.get(3)?,
            name: r.get(4)?,
            purpose: r.get(5)?,
            category: r.get(6)?,
            parent: r.get(7)?,
            contract: r.get(8)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn payments(midas: &Connection, from: &str) -> AppResult<Vec<Payment>> {
    let mut stmt = midas.prepare(
        "SELECT id, date, amount_cents, currency, name, counterparty, purpose
         FROM business_income WHERE date >= ?1 AND amount_cents > 0 ORDER BY date, id",
    )?;
    let rows = stmt.query_map(params![from], |r| {
        Ok(Payment {
            id: r.get(0)?,
            date: r.get(1)?,
            amount_cents: r.get(2)?,
            currency: r.get(3)?,
            name: r.get(4)?,
            counterparty: r.get(5)?,
            purpose: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn billed(conn: &Connection) -> AppResult<Vec<Billed>> {
    let mut stmt = conn.prepare(
        "SELECT i.id, i.invoice_number, i.amount_cents, i.currency, COALESCE(i.customer_name, c.name), i.issue_date,
                (SELECT COALESCE(SUM(p.amount_cents), 0) FROM midas_payments p WHERE p.invoice_id = i.id),
                i.status = 'paid'
         FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id
         WHERE i.status IN ('unpaid', 'overdue', 'paid') AND i.amount_cents > 0
         ORDER BY i.issue_date, i.invoice_number",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Billed {
            id: r.get(0)?,
            number: r.get(1)?,
            amount_cents: r.get(2)?,
            currency: r.get(3)?,
            customer: r.get(4)?,
            issue_date: r.get(5)?,
            received: r.get(6)?,
            paid: r.get(7)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[derive(Clone, Copy)]
enum Gap {
    Adjacent,
    Joined,
    Apart,
}

fn mentions(text: &str, number: &str) -> bool {
    let upper = |c: char| c.to_uppercase().next().unwrap_or(c);
    let want: Vec<char> = number
        .chars()
        .filter(|c| c.is_alphanumeric())
        .map(upper)
        .collect();
    if want.len() < 3 {
        return false;
    }
    let mut stream: Vec<(char, Gap)> = Vec::new();
    let mut between = String::new();
    for c in text.chars() {
        if c.is_alphanumeric() {
            let gap = match between.as_str() {
                _ if stream.is_empty() => Gap::Apart,
                "" => Gap::Adjacent,
                "-" | "." | "/" | "_" => Gap::Joined,
                _ => Gap::Apart,
            };
            stream.push((upper(c), gap));
            between.clear();
        } else {
            between.push(c);
        }
    }
    let digit = |c: char| c.is_ascii_digit();
    let apart = |near: char, gap: Gap, own: char| match gap {
        Gap::Apart => true,
        Gap::Joined => !(digit(near) && digit(own)),
        Gap::Adjacent => digit(near) != digit(own),
    };
    let n = want.len();
    (0..stream.len().saturating_sub(n - 1)).any(|start| {
        let end = start + n;
        stream[start..end]
            .iter()
            .map(|(c, _)| *c)
            .eq(want.iter().copied())
            && (start == 0 || apart(stream[start - 1].0, stream[start].1, want[0]))
            && (end == stream.len() || apart(stream[end].0, stream[end].1, want[n - 1]))
    })
}

fn squash(text: &str) -> String {
    text.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn from_customer(payment: &Payment, customer: Option<&str>) -> bool {
    let customer = squash(customer.unwrap_or_default());
    customer.len() >= 3
        && [&payment.counterparty, &payment.name]
            .into_iter()
            .flatten()
            .map(|p| squash(p))
            .any(|payer| {
                payer.contains(&customer) || (payer.len() >= 6 && customer.contains(&payer))
            })
}

fn settles(payment: &Payment, billed: &[Billed]) -> Option<usize> {
    let text = [&payment.purpose, &payment.name]
        .into_iter()
        .flatten()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .join(" ");
    let same = |i: &Billed| i.currency == payment.currency;
    let named: Vec<usize> = (0..billed.len())
        .filter(|&k| same(&billed[k]) && mentions(&text, &billed[k].number))
        .collect();
    if !named.is_empty() {
        let open = |i: &Billed| !i.paid || i.received < i.amount_cents;
        return (named.len() == 1 && open(&billed[named[0]])).then(|| named[0]);
    }
    let fitting: Vec<usize> = (0..billed.len())
        .filter(|&k| {
            let i = &billed[k];
            same(i)
                && !i.paid
                && i.received == 0
                && i.amount_cents == payment.amount_cents
                && i.issue_date <= payment.date
                && from_customer(payment, i.customer.as_deref())
        })
        .collect();
    (fitting.len() == 1).then(|| fitting[0])
}

fn settle(conn: &Connection, found: &[Payment], synced: &mut MidasSynced) -> AppResult<()> {
    let mut billed = billed(conn)?;
    for payment in found {
        let known = conn
            .query_row(
                "SELECT 1 FROM midas_payments WHERE transaction_id = ?1",
                params![payment.id],
                |_| Ok(()),
            )
            .optional()?
            .is_some();
        if known {
            continue;
        }
        let Some(k) = settles(payment, &billed) else {
            continue;
        };
        let invoice = &mut billed[k];
        invoice.received += payment.amount_cents;
        let paid = !invoice.paid && invoice.received >= invoice.amount_cents;
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "INSERT INTO midas_payments (transaction_id, invoice_id, date, amount_cents) VALUES (?1, ?2, ?3, ?4)",
            params![payment.id, invoice.id, payment.date, payment.amount_cents],
        )?;
        if paid {
            crate::invoices::apply_status(&tx, &invoice.id, "paid", Some(&payment.date))?;
        }
        tx.commit()?;
        if paid {
            let number = invoice.number.clone();
            let logged = activities::log(
                conn,
                "invoice_paid",
                &tr!(
                    "Invoice {number} marked as paid with a payment from Midas",
                    "Rechnung {number} mit Zahlungseingang aus Midas als bezahlt markiert"
                ),
                Some(serde_json::json!({ "invoice_id": invoice.id })),
            );
            if let Err(e) = logged {
                eprintln!("[midas] activity: {e}");
            }
            invoice.paid = true;
            synced.paid.push(invoice.id.clone());
            synced.invoices.push(number);
        }
    }
    Ok(())
}

fn contracts(midas: &Connection) -> AppResult<Vec<Contract>> {
    let mut stmt = midas.prepare(
        "SELECT id, name, amount_cents, currency, category_id, category_parent_id, frequency, interval_days,
                first_due, end_date, status
         FROM business_contracts WHERE amount_cents > 0 ORDER BY id",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Contract {
            id: r.get(0)?,
            name: r.get(1)?,
            amount_cents: r.get(2)?,
            currency: r.get(3)?,
            category: r.get(4)?,
            parent: r.get(5)?,
            frequency: r.get(6)?,
            interval_days: r.get(7)?,
            first_due: r.get(8)?,
            end_date: r.get(9)?,
            status: r.get(10)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn category(
    conn: &Connection,
    category: &Option<String>,
    parent: &Option<String>,
) -> AppResult<Option<String>> {
    let mapped = [category, parent]
        .into_iter()
        .flatten()
        .find_map(|id| CATEGORIES.iter().find(|(from, _)| from == id))
        .map(|(_, to)| *to);
    let Some(slug) = mapped else {
        return Ok(None);
    };
    Ok(conn
        .query_row(
            "SELECT slug FROM categories WHERE slug = ?1 AND kind = 'expense'",
            params![slug],
            |r| r.get(0),
        )
        .optional()?)
}

fn take_over(conn: &Connection, booking: &Booking) -> AppResult<String> {
    let trim = |v: &Option<String>| {
        v.as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
    };
    let purpose = trim(&booking.purpose);
    let name = trim(&booking.name)
        .or_else(|| purpose.clone())
        .unwrap_or_else(|| tr!("Payment", "Zahlung"));
    let description = purpose.filter(|p| *p != name);
    let tx = conn.unchecked_transaction()?;
    let id = upsert_expense(
        &tx,
        &ExpenseInput {
            id: None,
            date: booking.date.clone(),
            name: name.clone(),
            description,
            amount_cents: booking.amount_cents,
            currency: Some(booking.currency.clone()),
            category_slug: category(&tx, &booking.category, &booking.parent)?,
            note: None,
            deductible_percent: None,
        },
    )?;
    tx.execute(
        "INSERT INTO midas_imports (transaction_id, expense_id) VALUES (?1, ?2)",
        params![booking.id, id],
    )?;
    tx.commit()?;
    Ok(name)
}

fn series_status(contract: &Contract, today: NaiveDate) -> &'static str {
    let end = contract.end_date.as_deref().and_then(parse_date);
    if end.is_some_and(|end| end < today) {
        return "completed";
    }
    match contract.status.as_str() {
        "active" => "active",
        "paused" => "paused",
        _ if end.is_some() => "active",
        _ => "canceled",
    }
}

fn take_over_contract(
    conn: &Connection,
    contract: &Contract,
    today: NaiveDate,
) -> AppResult<Option<String>> {
    let Some(first) = parse_date(&contract.first_due) else {
        return Ok(None);
    };
    let frequency = Frequency::parse(&contract.frequency, contract.interval_days)?;
    let next = iso(frequency.next_on_or_after(first, today));
    let interval = matches!(frequency, Frequency::Custom(_))
        .then_some(contract.interval_days)
        .flatten();
    let end_type = if contract.end_date.is_some() {
        "on_date"
    } else {
        "never"
    };
    let status = series_status(contract, today);
    let known: Option<Option<String>> = conn
        .query_row(
            "SELECT series_id FROM midas_contracts WHERE contract_id = ?1",
            params![contract.id],
            |r| r.get(0),
        )
        .optional()?;
    match known {
        Some(Some(series)) => {
            conn.execute(
                "UPDATE expense_recurring SET name = ?2, amount_cents = ?3, currency = ?4, frequency = ?5,
                    frequency_interval = ?6, anchor_day = ?7, end_type = ?8, end_date = ?9, status = ?10,
                    next_scheduled_at = ?11
                 WHERE id = ?1",
                params![series, contract.name, contract.amount_cents, contract.currency, frequency.key(), interval,
                    first.day(), end_type, contract.end_date, status, next],
            )?;
            Ok(None)
        }
        Some(None) => Ok(None),
        None => {
            let category = category(conn, &contract.category, &contract.parent)?;
            let percent = suggested_deductible_percent(conn, category.as_deref())?;
            let id = new_id();
            let tx = conn.unchecked_transaction()?;
            tx.execute(
                "INSERT INTO expense_recurring (id, name, amount_cents, currency, category_slug, frequency,
                    frequency_interval, anchor_day, end_type, end_date, status, next_scheduled_at, deductible_percent)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![id, contract.name, contract.amount_cents, contract.currency, category, frequency.key(),
                    interval, first.day(), end_type, contract.end_date, status, next, percent],
            )?;
            tx.execute(
                "INSERT INTO midas_contracts (contract_id, series_id) VALUES (?1, ?2)",
                params![contract.id, id],
            )?;
            tx.commit()?;
            Ok(Some(contract.name.clone()))
        }
    }
}

fn sync_contracts(
    conn: &Connection,
    found: &[Contract],
    today: NaiveDate,
) -> AppResult<Vec<String>> {
    let mut created = Vec::new();
    for contract in found {
        match take_over_contract(conn, contract, today) {
            Ok(Some(name)) => created.push(name),
            Ok(None) => {}
            Err(e) => eprintln!("[midas] {}: {e}", contract.id),
        }
    }
    let gone: Vec<String> = conn
        .prepare("SELECT contract_id FROM midas_contracts WHERE series_id IS NOT NULL")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for id in gone.iter().filter(|id| !found.iter().any(|c| &c.id == *id)) {
        conn.execute(
            "UPDATE expense_recurring SET status = 'canceled'
             WHERE id = (SELECT series_id FROM midas_contracts WHERE contract_id = ?1)
               AND status IN ('active', 'paused')",
            params![id],
        )?;
    }
    Ok(created)
}

fn link(conn: &Connection, found: &[Booking]) -> AppResult<()> {
    for booking in found {
        let Some(contract) = &booking.contract else {
            continue;
        };
        conn.execute(
            "UPDATE expenses SET expense_recurring_id = (SELECT series_id FROM midas_contracts WHERE contract_id = ?2)
             WHERE id = (SELECT expense_id FROM midas_imports WHERE transaction_id = ?1)
               AND expense_recurring_id IS NULL",
            params![booking.id, contract],
        )?;
    }
    conn.execute(
        "UPDATE expense_recurring SET
            expenses_generated = (SELECT COUNT(*) FROM expenses e WHERE e.expense_recurring_id = expense_recurring.id),
            last_generated_at = (SELECT MAX(e.date) FROM expenses e WHERE e.expense_recurring_id = expense_recurring.id)
         WHERE id IN (SELECT series_id FROM midas_contracts)",
        [],
    )?;
    Ok(())
}

pub fn sync_from(
    conn: &Connection,
    midas_db: &Path,
    settings: &MidasSync,
    today: NaiveDate,
) -> AppResult<MidasSynced> {
    let mut synced = MidasSynced::default();
    if !settings.enabled {
        return Ok(synced);
    }
    let Some(midas) = open(midas_db)? else {
        return Ok(synced);
    };
    if !has_view(&midas)? {
        return Ok(synced);
    }
    let from = start(&settings.since, today);
    let found = bookings(&midas, &from)?;
    let agreed = contracts(&midas)?;
    let received = payments(&midas, &from).unwrap_or_else(|e| {
        eprintln!("[midas] payments: {e}");
        Vec::new()
    });
    drop(midas);
    let series = sync_contracts(conn, &agreed, today)?;
    for booking in &found {
        let known = conn
            .query_row(
                "SELECT 1 FROM midas_imports WHERE transaction_id = ?1",
                params![booking.id],
                |_| Ok(()),
            )
            .optional()?
            .is_some();
        if known {
            continue;
        }
        match take_over(conn, booking) {
            Ok(name) => synced.expenses.push(name),
            Err(e) => eprintln!("[midas] {}: {e}", booking.id),
        }
    }
    link(conn, &found)?;
    if let Err(e) = settle(conn, &received, &mut synced) {
        eprintln!("[midas] payments: {e}");
    }
    for name in series {
        let logged = activities::log(
            conn,
            "midas_imported",
            &tr!(
                "Recurring expense \"{name}\" taken over from Midas",
                "Wiederkehrende Ausgabe „{name}“ aus Midas übernommen"
            ),
            None,
        );
        if let Err(e) = logged {
            eprintln!("[midas] activity: {e}");
        }
    }
    Ok(synced)
}

pub fn sync(conn: &Connection, own_dir: &Path) -> AppResult<MidasSynced> {
    let settings = load_settings(conn)?.midas;
    let synced = sync_from(conn, &midas_db(own_dir), &settings, today())?;
    if !synced.expenses.is_empty() {
        let n = synced.expenses.len();
        let logged = activities::log(
            conn,
            "midas_imported",
            &if n == 1 {
                tr!(
                    "1 business expense taken over from Midas",
                    "1 Betriebsausgabe aus Midas übernommen"
                )
            } else {
                tr!(
                    "{n} business expenses taken over from Midas",
                    "{n} Betriebsausgaben aus Midas übernommen"
                )
            },
            None,
        );
        if let Err(e) = logged {
            eprintln!("[midas] activity: {e}");
        }
    }
    Ok(synced)
}

pub async fn midas_status(state: &AppState) -> AppResult<MidasStatus> {
    let conn = state.conn()?;
    status_of(&conn, &midas_db(&state.dir))
}

pub async fn sync_midas(state: &AppState) -> AppResult<MidasSynced> {
    let synced = sync(&*state.conn()?, &state.dir)?;
    for id in &synced.paid {
        crate::invoices::sync_vault(&state.db, &state.files_dir(), id, false);
    }
    Ok(synced)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::expenses::load_expense;

    type Row<'a> = (
        &'a str,
        &'a str,
        i64,
        Option<&'a str>,
        Option<&'a str>,
        Option<&'a str>,
        Option<&'a str>,
    );

    fn midas(dir: &Path, rows: &[Row]) -> PathBuf {
        let path = dir.join("midas.db");
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(
            "CREATE TABLE business_expenses (id TEXT, date TEXT, amount_cents INTEGER, currency TEXT, name TEXT,
                 purpose TEXT, category_id TEXT, category_parent_id TEXT, contract_id TEXT);
             CREATE TABLE business_contracts (id TEXT, name TEXT, amount_cents INTEGER, currency TEXT, category_id TEXT,
                 category_parent_id TEXT, frequency TEXT, interval_days INTEGER, first_due TEXT, end_date TEXT, status TEXT);
             CREATE TABLE business_income (id TEXT, date TEXT, amount_cents INTEGER, currency TEXT, name TEXT,
                 counterparty TEXT, purpose TEXT);",
        )
        .unwrap();
        for (id, date, cents, name, purpose, category, parent) in rows {
            conn.execute(
                "INSERT INTO business_expenses (id, date, amount_cents, currency, name, purpose, category_id, category_parent_id)
                 VALUES (?1, ?2, ?3, 'EUR', ?4, ?5, ?6, ?7)",
                params![id, date, cents, name, purpose, category, parent],
            )
            .unwrap();
        }
        path
    }

    fn on(since: &str) -> MidasSync {
        MidasSync {
            enabled: true,
            since: since.into(),
        }
    }

    fn day(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    fn imported(conn: &Connection, transaction: &str) -> Option<String> {
        conn.query_row(
            "SELECT expense_id FROM midas_imports WHERE transaction_id = ?1",
            params![transaction],
            |r| r.get(0),
        )
        .optional()
        .unwrap()
        .flatten()
    }

    #[test]
    fn takes_over_business_expenses_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(
            dir.path(),
            &[
                (
                    "t1",
                    "2026-02-03",
                    1440,
                    Some("Figma"),
                    Some("Plan Pro"),
                    Some("software"),
                    Some("subscriptions"),
                ),
                ("t0", "2025-12-30", 999, Some("Old"), None, None, None),
            ],
        );
        let conn = crate::db::open_in_memory().unwrap();
        let created = sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-01")).unwrap();
        assert_eq!(created.expenses, ["Figma"]);
        let e = load_expense(&conn, &imported(&conn, "t1").unwrap()).unwrap();
        assert_eq!(
            (
                e.date.as_str(),
                e.name.as_str(),
                e.amount_cents,
                e.currency.as_str()
            ),
            ("2026-02-03", "Figma", 1440, "EUR")
        );
        assert_eq!(e.description.as_deref(), Some("Plan Pro"));
        assert_eq!(e.category_slug.as_deref(), Some("software"));
        assert_eq!(e.deductible_percent, 100);
        assert!(e.from_midas);
        let ledger =
            crate::ledger::query_ledger(&conn, &crate::ledger::LedgerFilter::default()).unwrap();
        assert!(!ledger.items.is_empty() && ledger.items.iter().all(|e| e.from_midas));
        assert_eq!(imported(&conn, "t0"), None, "older than the start date");

        assert!(
            sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-01"))
                .unwrap()
                .expenses
                .is_empty()
        );
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM expenses", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn a_deleted_expense_does_not_come_back() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(
            dir.path(),
            &[("t1", "2026-02-03", 1440, Some("Figma"), None, None, None)],
        );
        let conn = crate::db::open_in_memory().unwrap();
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-01")).unwrap();
        conn.execute("DELETE FROM expenses", []).unwrap();
        assert!(
            sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-01"))
                .unwrap()
                .expenses
                .is_empty()
        );
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM expenses", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }

    #[test]
    fn maps_midas_categories_to_expense_categories() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(
            dir.path(),
            &[
                (
                    "dining",
                    "2026-02-01",
                    5000,
                    Some("Bistro"),
                    None,
                    Some("dining"),
                    Some("food"),
                ),
                (
                    "custom",
                    "2026-02-02",
                    2000,
                    Some("Club"),
                    None,
                    Some("my-club"),
                    Some("subscriptions"),
                ),
                (
                    "phone",
                    "2026-02-03",
                    3000,
                    Some("Telco"),
                    None,
                    Some("internet-phone"),
                    Some("housing"),
                ),
                (
                    "rent",
                    "2026-02-04",
                    90000,
                    Some("Landlord"),
                    None,
                    Some("rent"),
                    Some("housing"),
                ),
                (
                    "none",
                    "2026-02-05",
                    100,
                    None,
                    Some("Card payment"),
                    None,
                    None,
                ),
            ],
        );
        let conn = crate::db::open_in_memory().unwrap();
        conn.execute("DELETE FROM categories WHERE slug = 'telecom'", [])
            .unwrap();
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-01")).unwrap();
        let expense = |id: &str| load_expense(&conn, &imported(&conn, id).unwrap()).unwrap();
        let meals = expense("dining");
        assert_eq!(meals.category_slug.as_deref(), Some("meals"));
        assert_eq!(
            meals.deductible_percent, 70,
            "business meals get their usual share"
        );
        assert_eq!(
            expense("custom").category_slug.as_deref(),
            Some("software"),
            "falls back to the parent"
        );
        assert_eq!(
            expense("phone").category_slug,
            None,
            "the category was deleted in Midnight"
        );
        assert_eq!(expense("rent").category_slug, None);
        let unnamed = expense("none");
        assert_eq!(unnamed.name, "Card payment");
        assert_eq!(
            unnamed.description, None,
            "no description when it repeats the name"
        );
    }

    #[test]
    fn does_nothing_while_switched_off_or_without_midas() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(
            dir.path(),
            &[("t1", "2026-02-03", 1440, Some("Figma"), None, None, None)],
        );
        let conn = crate::db::open_in_memory().unwrap();
        let off = MidasSync {
            enabled: false,
            since: "2026-01-01".into(),
        };
        assert!(sync_from(&conn, &path, &off, day("2026-03-01"))
            .unwrap()
            .expenses
            .is_empty());
        let missing = dir.path().join("nowhere").join("midas.db");
        assert!(
            sync_from(&conn, &missing, &on("2026-01-01"), day("2026-03-01"))
                .unwrap()
                .expenses
                .is_empty()
        );
        assert!(!missing.exists(), "reading never creates a database");
    }

    #[test]
    fn without_a_start_date_the_current_year_counts() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(
            dir.path(),
            &[
                ("new", "2026-01-01", 100, Some("New"), None, None, None),
                ("old", "2025-12-31", 100, Some("Old"), None, None, None),
            ],
        );
        let conn = crate::db::open_in_memory().unwrap();
        let created = sync_from(&conn, &path, &on(""), day("2026-06-15")).unwrap();
        assert_eq!(created.expenses, ["New"]);
    }

    #[test]
    fn reports_whether_midas_is_there_and_new_enough() {
        let dir = tempfile::tempdir().unwrap();
        let conn = crate::db::open_in_memory().unwrap();
        let missing = dir.path().join("midas.db");
        assert_eq!(
            status_of(&conn, &missing).unwrap().state,
            MidasState::Missing
        );
        Connection::open(&missing)
            .unwrap()
            .execute_batch(
                "CREATE TABLE transactions (id TEXT); CREATE VIEW business_expenses AS SELECT 1",
            )
            .unwrap();
        assert_eq!(
            status_of(&conn, &missing).unwrap().state,
            MidasState::Outdated
        );
        std::fs::remove_file(&missing).unwrap();
        let path = midas(
            dir.path(),
            &[("t1", "2026-02-03", 1440, Some("Figma"), None, None, None)],
        );
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-01")).unwrap();
        let status = status_of(&conn, &path).unwrap();
        assert_eq!((status.state, status.imported), (MidasState::Found, 1));
    }

    fn contract(path: &Path, id: &str, cents: i64, status: &str, end: Option<&str>) {
        let conn = Connection::open(path).unwrap();
        conn.execute("DELETE FROM business_contracts WHERE id = ?1", params![id])
            .unwrap();
        conn.execute(
            "INSERT INTO business_contracts VALUES (?1, 'Figma', ?2, 'EUR', 'software', 'subscriptions', 'monthly', NULL, '2026-01-05', ?4, ?3)",
            params![id, cents, status, end],
        )
        .unwrap();
    }

    fn paid(path: &Path, id: &str, date: &str, contract: &str) {
        Connection::open(path)
            .unwrap()
            .execute(
                "INSERT INTO business_expenses VALUES (?1, ?2, 1440, 'EUR', 'Figma', NULL, 'software', 'subscriptions', ?3)",
                params![id, date, contract],
            )
            .unwrap();
    }

    fn series(conn: &Connection) -> Vec<crate::expense_recurring::ExpenseRecurring> {
        crate::expense_recurring::load_series(conn).unwrap()
    }

    #[test]
    fn contracts_become_series_that_book_nothing_themselves() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        contract(&path, "k1", 1440, "active", None);
        let conn = crate::db::open_in_memory().unwrap();
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-10")).unwrap();
        let s = &series(&conn)[0];
        assert_eq!(
            (
                s.name.as_str(),
                s.amount_cents,
                s.frequency.as_str(),
                s.status.as_str()
            ),
            ("Figma", 1440, "monthly", "active")
        );
        assert_eq!(s.category_slug.as_deref(), Some("software"));
        assert_eq!(s.next_scheduled_at, "2026-04-05");
        assert!(s.from_midas);

        let booked = crate::expense_recurring::run_due_on(&conn, day("2026-06-01")).unwrap();
        assert!(booked.is_empty(), "the payments come from Midas");
        let expected =
            crate::expense_recurring::expected(&conn, day("2026-03-10"), day("2026-06-30"))
                .unwrap();
        assert_eq!(expected.len(), 3, "the forecast still counts the contract");
    }

    #[test]
    fn date_name_and_amount_of_an_expense_stay_as_in_midas() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(
            dir.path(),
            &[("t1", "2026-02-03", 1440, Some("Figma"), None, None, None)],
        );
        let conn = crate::db::open_in_memory().unwrap();
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-01")).unwrap();
        let id = imported(&conn, "t1").unwrap();
        upsert_expense(
            &conn,
            &ExpenseInput {
                id: Some(id.clone()),
                date: "2026-02-28".into(),
                name: "Design".into(),
                description: Some("Team plan".into()),
                amount_cents: 9900,
                currency: Some("USD".into()),
                category_slug: Some("software".into()),
                note: None,
                deductible_percent: Some(50),
            },
        )
        .unwrap();
        let e = load_expense(&conn, &id).unwrap();
        assert_eq!(
            (
                e.date.as_str(),
                e.name.as_str(),
                e.amount_cents,
                e.currency.as_str()
            ),
            ("2026-02-03", "Figma", 1440, "EUR")
        );
        assert_eq!(
            (e.description.as_deref(), e.deductible_percent),
            (Some("Team plan"), 50)
        );

        let repeat = crate::expense_recurring::create_series(
            &conn,
            &crate::expense_recurring::ExpenseRecurringInput {
                expense_id: id,
                frequency: "monthly".into(),
                frequency_interval: None,
                end_type: "never".into(),
                end_date: None,
                end_count: None,
                next_date: None,
            },
        );
        assert!(repeat.is_err(), "the rhythm comes from Midas");
    }

    #[test]
    fn a_series_from_midas_only_takes_its_bookkeeping_details() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        contract(&path, "k1", 1440, "active", None);
        let conn = crate::db::open_in_memory().unwrap();
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-10")).unwrap();
        let s = &series(&conn)[0];
        crate::expense_recurring::update_series(
            &conn,
            &crate::expense_recurring::ExpenseRecurringUpdate {
                id: s.id.clone(),
                name: "Design".into(),
                description: Some("Team plan".into()),
                amount_cents: 9900,
                category_slug: Some("training".into()),
                deductible_percent: 50,
                note: None,
                frequency: "yearly".into(),
                frequency_interval: None,
                next_scheduled_at: "2027-01-01".into(),
                end_type: "never".into(),
                end_date: None,
                end_count: None,
            },
        )
        .unwrap();
        let s = &series(&conn)[0];
        assert_eq!(
            (
                s.name.as_str(),
                s.amount_cents,
                s.frequency.as_str(),
                s.next_scheduled_at.as_str()
            ),
            ("Figma", 1440, "monthly", "2026-04-05")
        );
        assert_eq!(
            (
                s.category_slug.as_deref(),
                s.deductible_percent,
                s.description.as_deref()
            ),
            (Some("training"), 50, Some("Team plan"))
        );
    }

    #[test]
    fn bookings_of_a_contract_join_its_series() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        paid(&path, "t1", "2026-02-05", "k1");
        let conn = crate::db::open_in_memory().unwrap();
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-10")).unwrap();
        let first = load_expense(&conn, &imported(&conn, "t1").unwrap()).unwrap();
        assert_eq!(first.expense_recurring_id, None, "no business contract yet");

        contract(&path, "k1", 1440, "active", None);
        paid(&path, "t2", "2026-03-05", "k1");
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-10")).unwrap();
        let s = &series(&conn)[0];
        for t in ["t1", "t2"] {
            let e = load_expense(&conn, &imported(&conn, t).unwrap()).unwrap();
            assert_eq!(e.expense_recurring_id.as_deref(), Some(s.id.as_str()));
        }
        assert_eq!(s.expenses_generated, 2);
        assert_eq!(s.last_expense_date.as_deref(), Some("2026-03-05"));
    }

    #[test]
    fn the_series_follows_the_contract() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        contract(&path, "k1", 1440, "active", None);
        let conn = crate::db::open_in_memory().unwrap();
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-10")).unwrap();
        conn.execute(
            "UPDATE expense_recurring SET category_slug = 'office', deductible_percent = 50",
            [],
        )
        .unwrap();

        contract(&path, "k1", 1600, "cancelled", Some("2026-06-30"));
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-10")).unwrap();
        let s = &series(&conn)[0];
        assert_eq!(
            (s.amount_cents, s.status.as_str()),
            (1600, "active"),
            "runs until its end"
        );
        assert_eq!(
            (s.end_type.as_str(), s.end_date.as_deref()),
            ("on_date", Some("2026-06-30"))
        );
        assert_eq!(
            (s.category_slug.as_deref(), s.deductible_percent),
            (Some("office"), 50),
            "own changes stay"
        );

        sync_from(&conn, &path, &on("2026-01-01"), day("2026-07-01")).unwrap();
        assert_eq!(series(&conn)[0].status, "completed");

        contract(&path, "k1", 1600, "paused", None);
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-07-01")).unwrap();
        assert_eq!(series(&conn)[0].status, "paused");

        Connection::open(&path)
            .unwrap()
            .execute("DELETE FROM business_contracts", [])
            .unwrap();
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-07-01")).unwrap();
        assert_eq!(
            series(&conn)[0].status,
            "canceled",
            "no longer a business contract"
        );
    }

    #[test]
    fn a_deleted_series_does_not_come_back() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        contract(&path, "k1", 1440, "active", None);
        let conn = crate::db::open_in_memory().unwrap();
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-10")).unwrap();
        conn.execute("DELETE FROM expense_recurring", []).unwrap();
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-10")).unwrap();
        assert!(series(&conn).is_empty());
    }

    fn received(path: &Path, id: &str, date: &str, cents: i64, from: &str, purpose: Option<&str>) {
        Connection::open(path)
            .unwrap()
            .execute(
                "INSERT INTO business_income VALUES (?1, ?2, ?3, 'EUR', ?4, ?4, ?5)",
                params![id, date, cents, from, purpose],
            )
            .unwrap();
    }

    fn invoice(
        conn: &Connection,
        number: &str,
        cents: i64,
        customer: &str,
        issued: &str,
    ) -> String {
        let id = new_id();
        conn.execute(
            "INSERT INTO invoices (id, invoice_number, customer_name, status, issue_date, due_date, amount_cents)
             VALUES (?1, ?2, ?3, 'unpaid', ?4, ?4, ?5)",
            params![id, number, customer, issued, cents],
        )
        .unwrap();
        id
    }

    fn state_of(conn: &Connection, id: &str) -> (String, Option<String>, i64) {
        let inv = crate::invoices::load_invoice(conn, id).unwrap();
        (inv.status, inv.paid_at, inv.midas_received_cents)
    }

    #[test]
    fn a_payment_naming_the_invoice_marks_it_paid() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        let conn = crate::db::open_in_memory().unwrap();
        let id = invoice(&conn, "RE-2026-001", 119_000, "Acme GmbH", "2026-03-01");
        received(
            &path,
            "p1",
            "2026-03-10",
            119_000,
            "Someone else",
            Some("Rechnung RE 2026 001, danke"),
        );
        let synced = sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-12")).unwrap();
        assert_eq!(synced.invoices, ["RE-2026-001"]);
        assert_eq!(
            state_of(&conn, &id),
            ("paid".into(), Some("2026-03-10".into()), 119_000)
        );
        let logged: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM activities WHERE type = 'invoice_paid' AND message LIKE '%RE-2026-001%'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(logged, 1);
        let ledger =
            crate::ledger::query_ledger(&conn, &crate::ledger::LedgerFilter::default()).unwrap();
        assert!(ledger
            .items
            .iter()
            .any(|e| e.kind == "income" && e.from_midas));

        crate::invoices::apply_status(&conn, &id, "unpaid", None).unwrap();
        let again = sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-12")).unwrap();
        assert!(again.invoices.is_empty(), "a payment counts only once");
        assert_eq!(state_of(&conn, &id).0, "unpaid");
    }

    #[test]
    fn partial_payments_add_up() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        let conn = crate::db::open_in_memory().unwrap();
        let id = invoice(&conn, "2026-007", 100_000, "Acme GmbH", "2026-03-01");
        received(
            &path,
            "p1",
            "2026-03-10",
            40_000,
            "Acme GmbH",
            Some("Anzahlung 2026-007"),
        );
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-12")).unwrap();
        assert_eq!(state_of(&conn, &id), ("unpaid".into(), None, 40_000));

        received(
            &path,
            "p2",
            "2026-04-02",
            60_000,
            "Acme GmbH",
            Some("Rest 2026-007"),
        );
        let synced = sync_from(&conn, &path, &on("2026-01-01"), day("2026-04-05")).unwrap();
        assert_eq!(synced.invoices, ["2026-007"]);
        assert_eq!(
            state_of(&conn, &id),
            ("paid".into(), Some("2026-04-02".into()), 100_000)
        );
    }

    #[test]
    fn numbers_only_count_as_a_whole() {
        assert!(mentions("Rechnung RE-2026-001", "RE-2026-001"));
        assert!(mentions("re2026001 vom 1.3.", "RE-2026-001"));
        assert!(mentions("Rechnungsnr.2026/12", "2026-12"));
        assert!(mentions("Kd 4711 2026-12", "2026-12"));
        assert!(!mentions("Rechnung 2026-120", "2026-12"));
        assert!(!mentions("Rechnung 12026-12", "2026-12"));
        assert!(!mentions("ARE-2026-001", "RE-2026-001"));
        assert!(!mentions("Kauf 1 Stück", "1"), "too short to tell");
        assert!(
            !mentions("Re 12 vom 2026-01-05", "2026-01"),
            "part of a date"
        );
        assert!(!mentions("Lieferung 05.2026-01", "2026-01"));
        assert!(mentions("2026-01, 2026-02", "2026-01"));
        assert!(mentions("RE-2026-01", "2026-01"));

        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        let conn = crate::db::open_in_memory().unwrap();
        let short = invoice(&conn, "2026-1", 5000, "Acme GmbH", "2026-03-01");
        let long = invoice(&conn, "2026-10", 7000, "Example AG", "2026-03-01");
        received(&path, "p1", "2026-03-10", 7000, "Someone", Some("2026-10"));
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-12")).unwrap();
        assert_eq!(state_of(&conn, &short).0, "unpaid");
        assert_eq!(state_of(&conn, &long).0, "paid");
    }

    #[test]
    fn without_a_number_amount_and_customer_decide() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        let conn = crate::db::open_in_memory().unwrap();
        let acme = invoice(&conn, "A-1001", 60_000, "Acme GmbH", "2026-03-01");
        let twin = invoice(&conn, "A-1002", 30_000, "Example AG", "2026-03-01");
        let other = invoice(&conn, "A-1003", 30_000, "Example AG", "2026-03-02");
        let later = invoice(&conn, "A-1004", 20_000, "Muster KG", "2026-03-20");
        received(
            &path,
            "p1",
            "2026-03-05",
            60_000,
            "ACME GMBH",
            Some("Danke"),
        );
        received(&path, "p2", "2026-03-06", 30_000, "Example AG", None);
        received(&path, "p3", "2026-03-07", 59_000, "Acme GmbH", None);
        received(&path, "p4", "2026-03-08", 20_000, "Muster KG", None);
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-25")).unwrap();
        assert_eq!(
            state_of(&conn, &acme),
            ("paid".into(), Some("2026-03-05".into()), 60_000)
        );
        assert_eq!(state_of(&conn, &twin).0, "unpaid", "two invoices fit");
        assert_eq!(state_of(&conn, &other).0, "unpaid");
        assert_eq!(
            state_of(&conn, &later).0,
            "unpaid",
            "paid before the invoice was written"
        );
    }

    #[test]
    fn only_open_invoices_in_the_same_currency_are_settled() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        let conn = crate::db::open_in_memory().unwrap();
        let draft = invoice(&conn, "D-1001", 1000, "Acme GmbH", "2026-03-01");
        conn.execute(
            "UPDATE invoices SET status = 'draft' WHERE id = ?1",
            params![draft],
        )
        .unwrap();
        let dollars = invoice(&conn, "U-1001", 2000, "Acme GmbH", "2026-03-01");
        conn.execute(
            "UPDATE invoices SET currency = 'USD' WHERE id = ?1",
            params![dollars],
        )
        .unwrap();
        let overdue = invoice(&conn, "O-1001", 3000, "Acme GmbH", "2026-01-01");
        conn.execute(
            "UPDATE invoices SET status = 'overdue' WHERE id = ?1",
            params![overdue],
        )
        .unwrap();
        received(&path, "p1", "2026-03-05", 1000, "Acme GmbH", Some("D-1001"));
        received(&path, "p2", "2026-03-05", 2000, "Acme GmbH", Some("U-1001"));
        received(&path, "p3", "2026-03-05", 3000, "Acme GmbH", Some("O-1001"));
        received(&path, "p4", "2025-12-30", 3000, "Acme GmbH", Some("O-1001"));
        let credit = invoice(&conn, "G-1001", 0, "Acme GmbH", "2026-03-01");
        received(&path, "p5", "2026-03-05", 500, "Acme GmbH", Some("G-1001"));
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-10")).unwrap();
        assert_eq!(state_of(&conn, &credit).0, "unpaid", "nothing to pay");
        assert_eq!(state_of(&conn, &draft).0, "draft");
        assert_eq!(state_of(&conn, &dollars).0, "unpaid");
        assert_eq!(
            state_of(&conn, &overdue),
            ("paid".into(), Some("2026-03-05".into()), 3000),
            "the payment before the start date is left out"
        );
    }

    #[test]
    fn paid_invoices_are_linked_by_their_number_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        let conn = crate::db::open_in_memory().unwrap();
        let named = invoice(&conn, "B-3001", 80_000, "Acme GmbH", "2026-03-01");
        let unnamed = invoice(&conn, "B-3002", 25_000, "Example AG", "2026-03-01");
        for id in [&named, &unnamed] {
            crate::invoices::apply_status(&conn, id, "paid", Some("2026-03-09")).unwrap();
        }
        received(
            &path,
            "p1",
            "2026-03-08",
            80_000,
            "Acme GmbH",
            Some("Rechnung B-3001"),
        );
        received(
            &path,
            "p2",
            "2026-03-20",
            80_000,
            "Acme GmbH",
            Some("B-3001 nochmal"),
        );
        received(&path, "p3", "2026-03-08", 25_000, "Example AG", None);
        let next = invoice(&conn, "B-3003", 80_000, "Acme GmbH", "2026-03-15");
        let synced = sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-25")).unwrap();
        assert!(synced.invoices.is_empty(), "nothing newly paid");
        assert_eq!(
            state_of(&conn, &named),
            ("paid".into(), Some("2026-03-09".into()), 80_000),
            "status and date stay as set"
        );
        assert_eq!(
            state_of(&conn, &unnamed).2,
            0,
            "amount and customer are not enough"
        );
        assert_eq!(imported_payment(&conn, "p2"), None, "already covered");
        assert_eq!(
            state_of(&conn, &next).0,
            "unpaid",
            "it names another invoice"
        );
        assert_eq!(status_of(&conn, &path).unwrap().payments, 1);
    }

    fn imported_payment(conn: &Connection, transaction: &str) -> Option<String> {
        conn.query_row(
            "SELECT invoice_id FROM midas_payments WHERE transaction_id = ?1",
            params![transaction],
            |r| r.get(0),
        )
        .optional()
        .unwrap()
        .flatten()
    }

    #[test]
    fn a_short_payer_name_only_counts_when_it_is_distinct() {
        let dir = tempfile::tempdir().unwrap();
        let path = midas(dir.path(), &[]);
        let conn = crate::db::open_in_memory().unwrap();
        let acme = invoice(&conn, "A-2001", 40_000, "Acme GmbH", "2026-03-01");
        let max = invoice(
            &conn,
            "A-2002",
            50_000,
            "Max Mustermann Webdesign",
            "2026-03-01",
        );
        received(&path, "p1", "2026-03-05", 40_000, "GmbH", None);
        received(&path, "p2", "2026-03-05", 50_000, "Max Mustermann", None);
        sync_from(&conn, &path, &on("2026-01-01"), day("2026-03-10")).unwrap();
        assert_eq!(state_of(&conn, &acme).0, "unpaid");
        assert_eq!(state_of(&conn, &max).0, "paid");
    }

    #[test]
    fn midas_lives_next_to_the_own_data_folder() {
        let own = Path::new("/data/app.midnight");
        assert_eq!(locate(own, None), Path::new("/data/app.midas/midas.db"));
        assert_eq!(
            locate(own, Some("/demo/midas".into())),
            Path::new("/demo/midas/midas.db")
        );
    }
}
