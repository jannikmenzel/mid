use std::collections::{BTreeMap, HashMap};

use chrono::{Datelike, Months, NaiveDate};
use rusqlite::Connection;
use serde::Serialize;

use crate::assets::{positions, value_cents, Splits, TradeRow, QTY};
use crate::error::AppResult;
use crate::util::{iso, parse_date, today};

const CENT_MICROS: i128 = 10_000;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct DividendItem {
    pub date: String,
    pub security_id: String,
    pub name: String,
    pub status: String,
    pub amount_cents: i64,
    pub per_share_micros: Option<i64>,
    pub quantity: Option<i64>,
    pub basis: Option<String>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct DividendMonth {
    pub month: String,
    pub received_cents: i64,
    pub projected_cents: i64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct DividendCalendar {
    pub months: Vec<DividendMonth>,
    pub items: Vec<DividendItem>,
    pub received_cents: i64,
    pub expected_cents: i64,
    pub value_cents: i64,
    pub yield_pct: Option<f64>,
}

pub fn period_months(dates: &[NaiveDate]) -> u32 {
    if dates.len() < 2 {
        return 12;
    }
    let mut gaps: Vec<i64> = dates.windows(2).map(|w| (w[1] - w[0]).num_days()).collect();
    gaps.sort_unstable();
    match gaps[gaps.len() / 2] {
        ..=45 => 1,
        46..=135 => 3,
        136..=270 => 6,
        _ => 12,
    }
}

fn add_months(day: NaiveDate, months: u32) -> NaiveDate {
    day.checked_add_months(Months::new(months)).unwrap_or(day)
}

fn sub_months(day: NaiveDate, months: u32) -> NaiveDate {
    day.checked_sub_months(Months::new(months)).unwrap_or(day)
}

pub fn project(
    history: &[(NaiveDate, i64)],
    today: NaiveDate,
    until: NaiveDate,
) -> Vec<(NaiveDate, i64)> {
    let recent: Vec<(NaiveDate, i64)> = history
        .iter()
        .copied()
        .filter(|(d, _)| *d > sub_months(today, 24) && *d <= today)
        .collect();
    let Some(&(last, last_amount)) = recent.last() else {
        return Vec::new();
    };
    let dates: Vec<NaiveDate> = recent.iter().map(|e| e.0).collect();
    let period = period_months(&dates);
    if add_months(last, period + 2) < today {
        return Vec::new();
    }
    let amount_for = |day: NaiveDate| {
        if period <= 3 {
            return last_amount;
        }
        let year_ago = sub_months(day, 12);
        recent
            .iter()
            .min_by_key(|(d, _)| (*d - year_ago).num_days().abs())
            .filter(|(d, _)| (*d - year_ago).num_days().abs() <= 45)
            .map_or(last_amount, |e| e.1)
    };
    (1..)
        .map(|k| add_months(last, period * k))
        .take_while(|d| *d <= until)
        .filter(|d| *d > today)
        .map(|d| (d, amount_for(d)))
        .collect()
}

fn quantity_at(trades: &[&TradeRow], day: NaiveDate) -> i64 {
    let before: Vec<TradeRow> = trades
        .iter()
        .filter(|t| parse_date(&t.date).is_some_and(|d| d <= day))
        .map(|t| (*t).clone())
        .collect();
    positions(&before).values().map(|p| p.quantity).sum()
}

fn per_share(amount_cents: i64, quantity: i64) -> Option<i64> {
    (quantity > 0).then(|| (amount_cents as i128 * CENT_MICROS * QTY / quantity as i128) as i64)
}

fn fetched_history(conn: &Connection) -> AppResult<HashMap<String, Vec<(NaiveDate, i64)>>> {
    let mut out: HashMap<String, Vec<(NaiveDate, i64)>> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT security_id, ex_date, amount_micros FROM security_dividends ORDER BY ex_date",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })?;
    for row in rows {
        let (security, date, amount) = row?;
        if let Some(day) = parse_date(&date) {
            out.entry(security).or_default().push((day, amount));
        }
    }
    Ok(out)
}

fn month_of(day: NaiveDate) -> String {
    format!("{:04}-{:02}", day.year(), day.month())
}

pub fn calendar_at(
    conn: &Connection,
    months: i64,
    today: NaiveDate,
) -> AppResult<DividendCalendar> {
    let months = months.clamp(1, 24) as u32;
    let until = add_months(today, months);
    let start = sub_months(today, 11);
    let since = NaiveDate::from_ymd_opt(start.year(), start.month(), 1).unwrap_or(start);
    let trades = crate::assets::load_trades(conn)?;
    let names: HashMap<String, String> = conn
        .prepare("SELECT id, name FROM securities")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let mut by_security: BTreeMap<&str, Vec<&TradeRow>> = BTreeMap::new();
    for t in &trades {
        by_security
            .entry(t.security_id.as_str())
            .or_default()
            .push(t);
    }
    let fetched = fetched_history(conn)?;
    let portfolio = crate::assets::portfolio(conn)?;
    let mut items: Vec<DividendItem> = Vec::new();

    for (security, list) in &by_security {
        let name = names.get(*security).cloned().unwrap_or_default();
        let mut paid: BTreeMap<NaiveDate, i64> = BTreeMap::new();
        for t in list.iter().filter(|t| t.kind == "dividend") {
            if let Some(day) = parse_date(&t.date) {
                *paid.entry(day).or_default() += t.amount_cents;
            }
        }
        for (day, amount) in paid.range(since..=today) {
            items.push(DividendItem {
                date: iso(*day),
                security_id: security.to_string(),
                name: name.clone(),
                status: "received".into(),
                amount_cents: *amount,
                per_share_micros: None,
                quantity: None,
                basis: None,
            });
        }
        let held = quantity_at(list, today);
        if held <= 0 {
            continue;
        }
        let splits = Splits::of(list.iter().copied());
        let own: Vec<(NaiveDate, i64)> = paid
            .iter()
            .filter_map(|(day, amount)| {
                let quantity = quantity_at(list, *day) as f64 * splits.factor_after(*day);
                Some((*day, per_share(*amount, quantity.round() as i64)?))
            })
            .collect();
        let window = sub_months(today, 24);
        let recent = |list: &[(NaiveDate, i64)]| list.iter().filter(|(d, _)| *d > window).count();
        let from_service = fetched.get(*security).cloned().unwrap_or_default();
        let (history, basis) = if recent(&own) >= 2 || recent(&own) > recent(&from_service) {
            (own, "orders")
        } else {
            (from_service, "yahoo")
        };
        for (day, micros) in project(&history, today, until) {
            items.push(DividendItem {
                date: iso(day),
                security_id: security.to_string(),
                name: name.clone(),
                status: "projected".into(),
                amount_cents: value_cents(held, micros),
                per_share_micros: Some(micros),
                quantity: Some(held),
                basis: Some(basis.into()),
            });
        }
    }
    items.sort_by(|a, b| a.date.cmp(&b.date).then(a.name.cmp(&b.name)));

    let mut buckets: BTreeMap<String, DividendMonth> = BTreeMap::new();
    let mut cursor = since;
    while cursor <= until {
        let key = month_of(cursor);
        buckets.insert(
            key.clone(),
            DividendMonth {
                month: key,
                received_cents: 0,
                projected_cents: 0,
            },
        );
        cursor = add_months(cursor, 1);
    }
    for item in &items {
        let Some(m) = parse_date(&item.date).and_then(|d| buckets.get_mut(&month_of(d))) else {
            continue;
        };
        if item.status == "received" {
            m.received_cents += item.amount_cents;
        } else {
            m.projected_cents += item.amount_cents;
        }
    }
    let received = items
        .iter()
        .filter(|i| i.status == "received")
        .map(|i| i.amount_cents)
        .sum();
    let year = iso(add_months(today, 12));
    let expected: i64 = items
        .iter()
        .filter(|i| i.status != "received" && i.date <= year)
        .map(|i| i.amount_cents)
        .sum();
    Ok(DividendCalendar {
        months: buckets.into_values().collect(),
        items,
        received_cents: received,
        expected_cents: expected,
        value_cents: portfolio.value_cents,
        yield_pct: (portfolio.value_cents > 0 && months >= 12)
            .then(|| expected as f64 / portfolio.value_cents as f64 * 100.0),
    })
}

pub fn dividend_calendar(conn: &Connection, months: i64) -> AppResult<DividendCalendar> {
    calendar_at(conn, months, today())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assets::save_trade;
    use crate::assets::tests::{depot, trade};
    use crate::db::open_in_memory;
    use rusqlite::params;

    fn d(s: &str) -> NaiveDate {
        parse_date(s).unwrap()
    }

    fn dividend(security: &str, date: &str, cents: i64) -> crate::assets::TradeInput {
        let mut t = trade(security, date, "dividend", 0.0, 0.0);
        t.amount_cents = cents;
        t
    }

    #[test]
    fn rhythm_follows_the_typical_gap() {
        let dates = |list: &[&str]| list.iter().map(|s| d(s)).collect::<Vec<_>>();
        assert_eq!(
            period_months(&dates(&["2026-01-15", "2026-02-15", "2026-03-14"])),
            1
        );
        assert_eq!(
            period_months(&dates(&[
                "2025-03-01",
                "2025-06-02",
                "2025-09-01",
                "2025-12-01"
            ])),
            3
        );
        assert_eq!(period_months(&dates(&["2025-04-01", "2025-10-01"])), 6);
        assert_eq!(period_months(&dates(&["2025-05-01"])), 12);
    }

    #[test]
    fn half_yearly_projection_repeats_last_year() {
        let history = [
            (d("2025-04-15"), 300_000),
            (d("2025-10-15"), 100_000),
            (d("2026-04-15"), 320_000),
        ];
        let out = project(&history, d("2026-05-01"), d("2027-05-01"));
        assert_eq!(
            out,
            vec![(d("2026-10-15"), 100_000), (d("2027-04-15"), 320_000)]
        );
    }

    #[test]
    fn quarterly_projection_keeps_the_latest_amount() {
        let history = [
            (d("2025-12-04"), 9_302),
            (d("2026-03-11"), 9_302),
            (d("2026-06-04"), 232_550),
            (d("2026-09-10"), 232_550),
            (d("2026-12-02"), 232_475),
        ];
        let out = project(&history, d("2026-12-15"), d("2027-12-15"));
        assert_eq!(out.len(), 4);
        assert!(out.iter().all(|(_, amount)| *amount == 232_475));
    }

    #[test]
    fn a_stopped_dividend_is_not_projected() {
        let history = [(d("2024-05-01"), 1_000_000), (d("2025-05-01"), 1_000_000)];
        assert!(project(&history, d("2026-09-01"), d("2027-09-01")).is_empty());
        assert_eq!(project(&history, d("2026-01-01"), d("2027-01-01")).len(), 1);
    }

    #[test]
    fn calendar_combines_received_and_projected() {
        let conn = open_in_memory();
        let s = depot(&conn);
        save_trade(&conn, trade(&s, "2025-01-10", "buy", 10.0, 100.0)).unwrap();
        save_trade(&conn, dividend(&s, "2025-06-20", 500)).unwrap();
        save_trade(&conn, dividend(&s, "2025-12-20", 600)).unwrap();
        save_trade(&conn, trade(&s, "2026-01-10", "buy", 10.0, 100.0)).unwrap();
        save_trade(&conn, dividend(&s, "2026-06-20", 1_400)).unwrap();

        let c = calendar_at(&conn, 12, d("2026-07-01")).unwrap();
        let kinds: Vec<(&str, &str, i64)> = c
            .items
            .iter()
            .map(|i| (i.date.as_str(), i.status.as_str(), i.amount_cents))
            .collect();
        assert_eq!(
            kinds,
            vec![
                ("2025-12-20", "received", 600),
                ("2026-06-20", "received", 1_400),
                ("2026-12-20", "projected", 1_200),
                ("2027-06-20", "projected", 1_400),
            ]
        );
        assert_eq!(c.received_cents, 2_000);
        assert_eq!(c.expected_cents, 2_600);
        assert_eq!(c.months.len(), 24);
        assert_eq!(c.months[0].month, "2025-08");
        let dec = c.months.iter().find(|m| m.month == "2026-12").unwrap();
        assert_eq!(dec.projected_cents, 1_200);
        assert_eq!(c.items[3].per_share_micros, Some(700_000));
    }

    #[test]
    fn fetched_history_fills_in_without_own_payments() {
        let conn = open_in_memory();
        let s = depot(&conn);
        save_trade(&conn, trade(&s, "2026-05-01", "buy", 4.0, 100.0)).unwrap();
        for (day, micros) in [("2025-08-01", 500_000), ("2026-02-01", 500_000)] {
            conn.execute(
                "INSERT INTO security_dividends (security_id, ex_date, amount_micros) VALUES (?1, ?2, ?3)",
                params![s, day, micros],
            )
            .unwrap();
        }
        let c = calendar_at(&conn, 12, d("2026-06-01")).unwrap();
        let projected: Vec<(&str, i64, Option<&str>)> = c
            .items
            .iter()
            .map(|i| (i.date.as_str(), i.amount_cents, i.basis.as_deref()))
            .collect();
        assert_eq!(
            projected,
            vec![
                ("2026-08-01", 200, Some("yahoo")),
                ("2027-02-01", 200, Some("yahoo"))
            ]
        );
        assert!(c.yield_pct.unwrap() > 0.0);
    }

    #[test]
    fn one_own_payment_does_not_hide_a_quarterly_rhythm() {
        let conn = open_in_memory();
        let s = depot(&conn);
        save_trade(&conn, trade(&s, "2026-02-01", "buy", 10.0, 100.0)).unwrap();
        save_trade(&conn, dividend(&s, "2026-05-15", 300)).unwrap();
        for day in ["2025-08-15", "2025-11-15", "2026-02-15", "2026-05-15"] {
            conn.execute(
                "INSERT INTO security_dividends (security_id, ex_date, amount_micros) VALUES (?1, ?2, 300000)",
                params![s, day],
            )
            .unwrap();
        }
        let c = calendar_at(&conn, 12, d("2026-06-01")).unwrap();
        let projected: Vec<&DividendItem> =
            c.items.iter().filter(|i| i.status == "projected").collect();
        assert_eq!(projected.len(), 4);
        assert!(projected
            .iter()
            .all(|i| i.basis.as_deref() == Some("yahoo")));
    }
}
