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
        "SELECT COUNT(*) FROM sqlite_master WHERE name IN ('business_expenses', 'business_contracts')",
        [],
        |r| r.get(0),
    )?;
    Ok(found == 2)
}

fn imported_count(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row("SELECT COUNT(*) FROM midas_imports", [], |r| r.get(0))?)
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
) -> AppResult<Vec<String>> {
    if !settings.enabled {
        return Ok(Vec::new());
    }
    let Some(midas) = open(midas_db)? else {
        return Ok(Vec::new());
    };
    if !has_view(&midas)? {
        return Ok(Vec::new());
    }
    let found = bookings(&midas, &start(&settings.since, today))?;
    let agreed = contracts(&midas)?;
    drop(midas);
    let series = sync_contracts(conn, &agreed, today)?;
    let mut created = Vec::new();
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
            Ok(name) => created.push(name),
            Err(e) => eprintln!("[midas] {}: {e}", booking.id),
        }
    }
    link(conn, &found)?;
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
    Ok(created)
}

pub fn sync(conn: &Connection, own_dir: &Path) -> AppResult<Vec<String>> {
    let settings = load_settings(conn)?.midas;
    let created = sync_from(conn, &midas_db(own_dir), &settings, today())?;
    if !created.is_empty() {
        let n = created.len();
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
    Ok(created)
}

pub async fn midas_status(state: &AppState) -> AppResult<MidasStatus> {
    let conn = state.conn()?;
    status_of(&conn, &midas_db(&state.dir))
}

pub async fn sync_midas(state: &AppState) -> AppResult<Vec<String>> {
    let conn = state.conn()?;
    sync(&conn, &state.dir)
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
                 category_parent_id TEXT, frequency TEXT, interval_days INTEGER, first_due TEXT, end_date TEXT, status TEXT);",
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
        assert_eq!(created, ["Figma"]);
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
            .is_empty());
        let missing = dir.path().join("nowhere").join("midas.db");
        assert!(
            sync_from(&conn, &missing, &on("2026-01-01"), day("2026-03-01"))
                .unwrap()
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
        assert_eq!(created, ["New"]);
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
