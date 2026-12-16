use std::collections::HashMap;

use chrono::{DateTime, Local, NaiveDate};
use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::mapping::{bookings, orders, trades};
use super::{link, remember, store, targets, Fetched, SyncSummary};
use crate::db::open_in_memory;
use crate::depot_import::SecurityRef;
use crate::import::{ingest, read_rows, Parsed, RawTransaction};

const HEADER: &str = "datetime,date,account_type,category,type,asset_class,name,symbol,shares,price,amount,fee,tax,currency,original_amount,original_currency,fx_rate,description,transaction_id,counterparty_name,counterparty_iban,payment_reference,mcc_code";
const IBAN: &str = "DE89370400440532013000";
const WORLD: &str = "IE00B4L5Y983";
const STOCK: &str = "US0000000000";

struct Line {
    at: &'static str,
    category: &'static str,
    kind: &'static str,
    name: &'static str,
    symbol: &'static str,
    amount: &'static str,
    fee: &'static str,
    text: String,
    person: &'static str,
}

impl Line {
    fn cash(at: &'static str, kind: &'static str, amount: &'static str, text: &str) -> Self {
        Self {
            at,
            category: "CASH",
            kind,
            name: "",
            symbol: "",
            amount,
            fee: "",
            text: text.into(),
            person: "",
        }
    }

    fn named(self, name: &'static str) -> Self {
        Self { name, ..self }
    }

    fn security(self, name: &'static str, symbol: &'static str) -> Self {
        Self {
            name,
            symbol,
            ..self
        }
    }

    fn trade(self, fee: &'static str) -> Self {
        Self {
            category: "TRADING",
            fee,
            ..self
        }
    }

    fn person(self, person: &'static str) -> Self {
        Self { person, ..self }
    }
}

fn export(lines: &[Line]) -> Parsed {
    let mut text = format!("{HEADER}\n");
    for l in lines {
        let iban = if l.person.is_empty() { "" } else { IBAN };
        let cells = [
            l.at,
            &l.at[..10],
            "DEFAULT",
            l.category,
            l.kind,
            "",
            l.name,
            l.symbol,
            "",
            "",
            l.amount,
            l.fee,
            "",
            "EUR",
            "",
            "",
            "",
            &l.text,
            "t",
            l.person,
            iban,
            "",
            "",
        ];
        let quoted: Vec<String> = cells.iter().map(|c| format!("\"{c}\"")).collect();
        text.push_str(&quoted.join(","));
        text.push('\n');
    }
    let rows = read_rows(&text, b',');
    (crate::adapters::detect(&rows).unwrap().bookings)(&rows, "EUR")
}

fn cash(kind: &str, at: &str, amount: f64, notes: &str) -> Value {
    json!({
        "id": format!("{kind}{at}"), "date": at, "activityType": kind, "status": "POSTED",
        "assetId": null, "amount": amount, "currency": "EUR", "notes": notes
    })
}

fn trade(kind: &str, at: &str, amount: f64, notes: &str) -> Value {
    json!({
        "id": format!("{kind}{at}"), "date": at, "activityType": kind, "status": "POSTED",
        "assetId": "asset-1", "quantity": 2.0, "unitPrice": 10.0, "amount": amount,
        "currency": "EUR", "notes": notes
    })
}

fn securities() -> HashMap<String, SecurityRef> {
    let security = SecurityRef {
        name: "Beispiel World".into(),
        isin: Some(WORLD.into()),
        symbol: None,
        kind: "etf",
    };
    HashMap::from([("asset-1".to_string(), security)])
}

fn synced(cash: &[Value], depot: &[Value]) -> Parsed {
    let known = securities();
    bookings(cash, "EUR", &trades(depot, &known))
}

fn events() -> (Vec<Line>, Vec<Value>, Vec<Value>) {
    let lines = vec![
        Line::cash(
            "2026-12-16T16:08:37.817Z",
            "BUY",
            "-35.00",
            &format!("Savings plan execution {WORLD} Beispiel plc - Beispiel World UCITS ETF USD (Acc), quantity: 0.3"),
        )
        .security("Beispiel World USD (Acc)", WORLD)
        .trade(""),
        Line::cash(
            "2026-12-07T07:51:56.047Z",
            "SELL",
            "80.00",
            &format!("Sell trade {STOCK} BEISPIEL CORP.      DL-,001, quantity: 2"),
        )
        .security("Beispiel", STOCK)
        .trade("-1.00"),
        Line::cash(
            "2026-09-30T01:04:01.822569Z",
            "DIVIDEND",
            "2.40",
            &format!("Cash Dividend for ISIN {WORLD}"),
        )
        .security("Dez. 2028", WORLD),
        Line::cash(
            "2026-11-11T18:26:58.703935Z",
            "IPO_SUBSCRIPTION",
            "-100.00",
            "IPO access pre-payment for subscription: 0000",
        )
        .security("Beispiel", STOCK),
        Line::cash(
            "2026-11-19T11:22:07.115364Z",
            "IPO_SUBSCRIPTION",
            "40.00",
            "(partial reimbursement) IPO access pre-payment for aggregate order: 0000",
        )
        .security("Beispiel", STOCK),
        Line::cash(
            "2026-12-14T13:23:16.089104Z",
            "CARD_TRANSACTION_INTERNATIONAL",
            "-12.30",
            "CG *shop.example, 300,00 CZK, exchange rate: 0,041",
        )
        .named("CG *shop.example"),
        Line::cash(
            "2026-12-13T13:23:16.089104Z",
            "CARD_TRANSACTION",
            "-4.50",
            "Beispiel Shop",
        )
        .named("Beispiel Shop"),
        Line::cash(
            "2026-11-14T14:48:20.683559Z",
            "TRANSFER_INSTANT_INBOUND",
            "200.00",
            &format!("Incoming transfer from Max Muster ({IBAN})"),
        )
        .named("Max Muster")
        .person("Max Muster"),
        Line::cash(
            "2026-08-02T22:45:50.049030Z",
            "CUSTOMER_INPAYMENT",
            "100.00",
            &format!("Direct Debit Top up with {IBAN}"),
        )
        .named("Max Muster")
        .person("Max Muster"),
        Line::cash(
            "2026-04-01T23:30:41.903729Z",
            "CUSTOMER_INPAYMENT",
            "50.00",
            &format!("Direct Debit Top up with {IBAN}"),
        ),
        Line::cash(
            "2026-04-26T16:24:18.288277Z",
            "TRANSFER_INSTANT_INBOUND",
            "70.00",
            &format!("Incoming transfer from Max Muster ({IBAN})"),
        ),
        Line::cash(
            "2024-10-11T12:25:48.779998Z",
            "TRANSFER_INBOUND",
            "8.00",
            "Incoming transfer from MAX MUSTER",
        ),
        Line::cash(
            "2026-11-23T17:54:22.429151Z",
            "TRANSFER_INSTANT_OUTBOUND",
            "-60.00",
            &format!("Outgoing transfer for Max Muster ({IBAN})"),
        )
        .named("Max Muster")
        .person("Max Muster"),
        Line::cash(
            "2026-12-01T04:58:08.666657Z",
            "INTEREST_PAYMENT",
            "1.25",
            "Interest payment for payout collection 0000",
        ),
    ];
    let money = vec![
        cash(
            "TRANSFER_OUT",
            "2026-12-16T16:08:35.817+00:00",
            35.0,
            &format!(
                "Funds for {WORLD} (Beispiel World USD (Acc)) buy -> Portfolio [16:08:37.817Z]"
            ),
        ),
        cash(
            "TRANSFER_IN",
            "2026-12-07T07:51:58.047+00:00",
            79.0,
            &format!("Proceeds from {STOCK} (Beispiel) sell from Portfolio [07:51:56.047Z]"),
        ),
        cash(
            "TRANSFER_IN",
            "2026-09-30T01:04:03.822+00:00",
            2.4,
            "Dividend Dez. 2028 from Portfolio [01:04:01.822569]",
        ),
        cash(
            "TRANSFER_OUT",
            "2026-11-11T18:26:57.703+00:00",
            100.0,
            &format!("Funds for {STOCK} (Beispiel) IPO pre-payment -> Portfolio [18:26:58.703935]"),
        ),
        cash(
            "TRANSFER_IN",
            "2026-11-19T11:22:08.115+00:00",
            40.0,
            "Partial reimbursement IPO pre-payment Beispiel from Portfolio [11:22:07.115364]",
        ),
        cash(
            "WITHDRAWAL",
            "2026-12-14T13:23:16.089104+00:00",
            12.3,
            "CG *shop.example (MCC 7922) [13:23:16.089104]",
        ),
        cash(
            "WITHDRAWAL",
            "2026-12-13T13:23:16.089104+00:00",
            4.5,
            "Beispiel Shop (MCC 5812) [13:23:16.089104]",
        ),
        cash(
            "DEPOSIT",
            "2026-11-14T14:48:20.683559+00:00",
            200.0,
            &format!("Incoming transfer from Max Muster ({IBAN}) (Max Muster) [14:48:20.683559]"),
        ),
        cash(
            "DEPOSIT",
            "2026-08-02T22:45:50.049030+00:00",
            100.0,
            &format!("Direct Debit Top up with {IBAN} (Max Muster) [22:45:50.049030]"),
        ),
        cash(
            "DEPOSIT",
            "2026-04-01T23:30:41.903729+00:00",
            50.0,
            &format!("Direct Debit Top up with {IBAN} [23:30:41.903729]"),
        ),
        cash(
            "DEPOSIT",
            "2026-04-26T16:24:18.288277+00:00",
            70.0,
            &format!("Incoming transfer from Max Muster ({IBAN}) [16:24:18.288277]"),
        ),
        cash(
            "DEPOSIT",
            "2024-10-11T12:25:48.779998+00:00",
            8.0,
            "Incoming transfer from MAX MUSTER [12:25:48.779998]",
        ),
        cash(
            "WITHDRAWAL",
            "2026-11-23T17:54:22.429151+00:00",
            60.0,
            &format!("Outgoing transfer for Max Muster ({IBAN}) (Max Muster) [17:54:22.429151]"),
        ),
        cash(
            "INTEREST",
            "2026-12-01T04:58:08.666657+00:00",
            1.25,
            "Interest payment for payout collection 0000 [04:58:08.666657]",
        ),
    ];
    let depot = vec![
        trade("BUY", "2026-12-16T16:08:37.817+00:00", 34.9999, &format!("Beispiel World USD (Acc) - Savings plan execution {WORLD} Beispiel plc - Beispiel World UCITS ETF USD (Acc), quantity: 0.3 [16:08:37.817Z]")),
        cash("TRANSFER_IN", "2026-12-16T16:08:36.817+00:00", 35.0, &format!("Funds from Cash for {WORLD} buy [16:08:37.817Z]")),
        trade("SELL", "2026-12-07T07:51:56.047+00:00", 79.0, &format!("Beispiel - Sell trade {STOCK} BEISPIEL CORP.      DL-,001, quantity: 2 [07:51:56.047Z]")),
        trade("DIVIDEND", "2026-09-30T01:04:01.822569+00:00", 2.4, "Dividend Dez. 2028 [01:04:01.822569]"),
        trade("BUY", "2026-11-19T11:22:06.983+00:00", 60.0, &format!("Beispiel - IPO allocation {STOCK}, quantity: 3 [11:22:06.983Z]")),
    ];
    (lines, money, depot)
}

fn without_missing_texts(rows: Vec<RawTransaction>) -> Vec<RawTransaction> {
    let missing = [-10_000, 4_000, -1_230];
    rows.into_iter()
        .map(|r| RawTransaction {
            purpose: r.purpose.filter(|_| !missing.contains(&r.amount_cents)),
            ..r
        })
        .collect()
}

#[test]
fn a_sync_books_the_same_as_the_export() {
    let (lines, money, depot) = events();
    let file = without_missing_texts(export(&lines).rows);
    let sync = without_missing_texts(synced(&money, &depot).rows);
    assert_eq!(file.len(), lines.len());
    assert_eq!(sync.len(), file.len());
    for (sync, file) in sync.iter().zip(&file) {
        assert_eq!(sync, file);
    }
}

fn day(text: &str) -> NaiveDate {
    NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
}

fn who(parsed: &Parsed) -> Vec<Option<&str>> {
    parsed
        .rows
        .iter()
        .map(|r| r.counterparty.as_deref())
        .collect()
}

#[test]
fn equal_orders_on_one_day_keep_their_names() {
    let other = "DE0000000009";
    let money = [
        cash(
            "TRANSFER_OUT",
            "2026-12-16T09:00:58+00:00",
            50.0,
            &format!("Funds for {WORLD} buy -> Portfolio [09:01:00.000Z]"),
        ),
        cash(
            "TRANSFER_OUT",
            "2026-12-16T09:00:59+00:00",
            50.0,
            &format!("Funds for {other} buy -> Portfolio [09:01:01.000Z]"),
        ),
        cash(
            "TRANSFER_OUT",
            "2026-12-15T09:00:59+00:00",
            50.0,
            &format!("Funds for {other} (Beispiel AG) buy -> Portfolio [09:01:01.000Z]"),
        ),
    ];
    let depot = [
        trade(
            "BUY",
            "2026-12-16T09:01:01+00:00",
            50.0,
            &format!("Beispiel AG - Buy trade {other}, quantity: 1 [09:01:01.000Z]"),
        ),
        trade(
            "BUY",
            "2026-12-16T09:01:00+00:00",
            50.0,
            &format!("Beispiel World - Buy trade {WORLD}, quantity: 2 [09:01:00.000Z]"),
        ),
    ];
    let parsed = synced(&money, &depot);
    assert_eq!(
        who(&parsed),
        vec![
            Some("Beispiel World"),
            Some("Beispiel AG"),
            Some("Beispiel AG")
        ]
    );
    let purposes: Vec<&str> = parsed
        .rows
        .iter()
        .filter_map(|r| r.purpose.as_deref())
        .collect();
    assert_eq!(
        purposes,
        vec![
            "Buy trade IE00B4L5Y983, quantity: 2",
            "Buy trade DE0000000009, quantity: 1",
            "Funds for DE0000000009 (Beispiel AG) buy -> Portfolio"
        ]
    );
}

#[test]
fn days_follow_the_clock_in_the_note() {
    let mut late = cash(
        "DEPOSIT",
        "2026-12-05T23:30:00+00:00",
        50.0,
        &format!("Direct Debit Top up with {IBAN} [23:30:00.000000]"),
    );
    late["cashBalance"] = json!(80.0);
    late["cashBalanceScope"] = json!("ROW");
    let mut early = cash(
        "INTEREST",
        "2026-12-05T12:00:00+00:00",
        1.0,
        "Interest payment Booking [12:00:00.000000]",
    );
    early["cashBalance"] = json!(30.0);
    early["cashBalanceScope"] = json!("ROW");
    let midnight = cash(
        "TRANSFER_OUT",
        "2026-12-04T23:59:59+00:00",
        50.0,
        &format!("Funds for {WORLD} (Beispiel World) buy -> Portfolio [00:00:01.000Z]"),
    );
    let bought = trade(
        "BUY",
        "2026-12-05T00:00:01+00:00",
        50.0,
        &format!("Beispiel World - Buy trade {WORLD}, quantity: 2 [00:00:01.000Z]"),
    );
    let parsed = synced(&[late, early, midnight], &[bought]);
    assert!(parsed.rows.iter().all(|r| r.date == day("2026-12-05")));
    assert_eq!(
        parsed.rows[2].purpose.as_deref(),
        Some("Buy trade IE00B4L5Y983, quantity: 2")
    );
    assert_eq!(parsed.balance, Some((day("2026-12-05"), 8_000)));
}

#[test]
fn the_balance_is_the_newest_one_even_when_days_differ() {
    let with_balance = |mut a: Value, balance: f64| {
        a["cashBalance"] = json!(balance);
        a["cashBalanceScope"] = json!("ROW");
        a
    };
    let newest = with_balance(
        cash(
            "INTEREST",
            "2026-12-05T23:40:00+00:00",
            1.0,
            "Interest payment Booking [23:40:00.000000]",
        ),
        81.0,
    );
    let other = with_balance(
        cash("DEPOSIT", "2026-12-05T23:30:00+00:00", 80.0, "Bargeld"),
        80.0,
    );
    let last = DateTime::parse_from_rfc3339("2026-12-05T23:30:00Z")
        .unwrap()
        .with_timezone(&Local)
        .date_naive()
        .max(day("2026-12-05"));
    for list in [[newest.clone(), other.clone()], [other, newest]] {
        assert_eq!(synced(&list, &[]).balance, Some((last, 8_100)));
    }
}

#[test]
fn names_are_there_without_a_linked_depot() {
    let (lines, money, _) = events();
    let file = export(&lines);
    let sync = synced(&money, &[]);
    assert_eq!(who(&sync), who(&file));
    for (sync, file) in sync.rows.iter().zip(&file.rows) {
        assert_eq!(
            (sync.date, sync.amount_cents, &sync.iban, sync.order),
            (file.date, file.amount_cents, &file.iban, file.order)
        );
    }
}

#[test]
fn unknown_notes_stay_as_they_are() {
    let at = "2026-12-05T23:30:00+00:00";
    let local = DateTime::parse_from_rfc3339(at)
        .unwrap()
        .with_timezone(&Local)
        .date_naive();
    let notes = [
        (
            "TRANSFER_OUT",
            "Umzug ins Depot [23:30:00.000]",
            "Umzug ins Depot",
            "Transfer",
        ),
        (
            "TRANSFER_OUT",
            "Funds for DE0000000009 buy -> Portfolio [23:30:00.000]",
            "Funds for DE0000000009 buy -> Portfolio",
            "Transfer",
        ),
        (
            "WITHDRAWAL",
            "Beispiel Shop (MCC 5812)",
            "Beispiel Shop (MCC 5812)",
            "Withdrawal",
        ),
        (
            "DEPOSIT",
            "Incoming transfer from Max Muster",
            "Incoming transfer from Max Muster",
            "Deposit",
        ),
    ];
    for (kind, note, purpose, label) in notes {
        let parsed = synced(&[cash(kind, at, 5.0, note)], &[]);
        let row = &parsed.rows[0];
        assert_eq!(row.date, local);
        assert_eq!(row.counterparty.as_deref(), Some(label));
        assert_eq!(row.purpose.as_deref(), Some(purpose));
        assert!(row.iban.is_none() && !row.order);
    }
}

fn linked(depot_name: &str) -> Connection {
    let conn = open_in_memory();
    remember(&conn, "https://wf.example.com").unwrap();
    crate::transactions::tests::account(&conn, "cash");
    crate::transactions::tests::account(&conn, "depot");
    conn.execute(
        "UPDATE accounts SET kind = 'depot', name = ?1 WHERE id = 'depot'",
        params![depot_name],
    )
    .unwrap();
    link(&conn, "wf-cash", None, Some("cash")).unwrap();
    link(&conn, "wf-depot", None, Some("depot")).unwrap();
    conn
}

fn sync(conn: &Connection, money: &[Value], depot: &[Value]) -> SyncSummary {
    let targets = targets(conn).unwrap();
    let fetched = targets
        .iter()
        .map(|t| match t.depot {
            true => {
                let (found, skipped) = orders(depot);
                Fetched {
                    activities: vec![depot.to_vec()],
                    depot: Some((found, skipped, Vec::new())),
                }
            }
            false => Fetched {
                activities: vec![money.to_vec()],
                depot: None,
            },
        })
        .collect();
    store(conn, &targets, fetched, &securities()).unwrap()
}

fn added(summary: &SyncSummary) -> usize {
    summary
        .accounts
        .iter()
        .filter(|a| a.account_id == "cash")
        .map(|a| a.added)
        .sum()
}

#[test]
fn the_order_of_accounts_does_not_matter() {
    let (_, money, depot) = events();
    let stored = |depot_name: &str| -> Vec<(String, String)> {
        let conn = linked(depot_name);
        sync(&conn, &money, &depot);
        let mut stmt = conn
            .prepare("SELECT coalesce(counterparty, ''), purpose FROM transactions ORDER BY date, amount_cents")
            .unwrap();
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        rows
    };
    let before = stored("a-depot");
    assert_eq!(before, stored("z-depot"));
    assert!(before
        .iter()
        .any(|(_, purpose)| purpose.starts_with("Savings plan execution")));
}

#[test]
fn sync_and_export_do_not_double_each_other() {
    let (lines, money, depot) = events();
    let conn = linked("depot");
    assert_eq!(added(&sync(&conn, &money, &depot)), money.len());
    assert_eq!(added(&sync(&conn, &money, &depot)), 0);
    let file = ingest(&conn, "cash", "csv", None, export(&lines)).unwrap();
    assert_eq!((file.imported, file.duplicates), (0, lines.len()));

    let conn = linked("depot");
    let file = ingest(&conn, "cash", "csv", None, export(&lines)).unwrap();
    assert_eq!(file.imported, lines.len());
    assert_eq!(added(&sync(&conn, &money, &depot)), 0);
    assert_eq!(added(&sync(&conn, &money, &depot)), 0);
}

#[test]
fn a_transfer_from_an_own_account_is_linked() {
    let conn = linked("depot");
    crate::transactions::tests::account(&conn, "giro");
    conn.execute(
        "UPDATE accounts SET iban = ?1 WHERE id = 'giro'",
        params![IBAN],
    )
    .unwrap();
    let sent = crate::transactions::tests::input("giro", "2026-11-14", -20_000, "Sparen");
    let sent = crate::transactions::save_transaction(&conn, sent).unwrap();
    let (_, money, depot) = events();
    sync(&conn, &money, &depot);
    let (amount, account): (i64, String) = conn
        .query_row(
            "SELECT amount_cents, account_id FROM transactions WHERE transfer_peer_id = ?1",
            params![sent.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((amount, account.as_str()), (20_000, "cash"));
}
