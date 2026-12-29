use chrono::Duration;
use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{msg, AppResult};
use crate::i18n::tr;
use crate::transactions::{get_transaction, release, uncategorize_transfer, Transaction};
use crate::util::{fold, iso, parse_date, squash};

const WINDOW_DAYS: i64 = 4;
const PAYPAL_DAYS: i64 = 7;
const FEE_PERCENT: i64 = 2;

struct Own {
    id: String,
    names: Vec<String>,
    iban: String,
}

struct Booking {
    id: String,
    account: String,
    date: String,
    amount: i64,
    counterparty: String,
    iban: String,
    source: String,
    currency: String,
}

fn own_accounts(conn: &Connection) -> AppResult<Vec<Own>> {
    let mut stmt = conn
        .prepare("SELECT id, name, coalesce(institution, ''), coalesce(iban, '') FROM accounts WHERE in_net_worth = 1")?;
    let rows = stmt.query_map([], |r| {
        let names = [r.get::<_, String>(1)?, r.get::<_, String>(2)?]
            .iter()
            .map(|n| fold(n))
            .filter(|n| n.len() >= 4)
            .collect();
        Ok(Own {
            id: r.get(0)?,
            names,
            iban: squash(&r.get::<_, String>(3)?),
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn refers_to(b: &Booking, to: &Own) -> bool {
    (!to.iban.is_empty() && squash(&b.iban) == to.iban) || {
        let name = fold(&b.counterparty);
        to.names.iter().any(|n| name.contains(n.as_str()))
    }
}

fn booking(r: &rusqlite::Row) -> rusqlite::Result<Booking> {
    Ok(Booking {
        id: r.get(0)?,
        account: r.get(1)?,
        date: r.get(2)?,
        amount: r.get(3)?,
        counterparty: r.get(4)?,
        iban: r.get(5)?,
        source: r.get(6)?,
        currency: r.get(7)?,
    })
}

const COLUMNS: &str =
    "id, account_id, date, amount_cents, coalesce(counterparty, ''), coalesce(counterparty_iban, ''), coalesce(source, ''), currency";

fn close(a: &Booking, b: &Booking) -> bool {
    let (Some(x), Some(y)) = (parse_date(&a.date), parse_date(&b.date)) else {
        return false;
    };
    let days = (y - x).num_days();
    let late = |first: &Booking, gap: i64| {
        first.source == crate::paypal::SOURCE && (0..=PAYPAL_DAYS).contains(&gap)
    };
    days.abs() <= WINDOW_DAYS || late(a, days) || late(b, -days)
}

fn max_fee(received: i64) -> i64 {
    (received * FEE_PERCENT + 99) / 100
}

fn fee(a: i64, b: i64) -> Option<i64> {
    let (sent, received) = match (a.signum(), b.signum()) {
        (-1, 1) => (-a, b),
        (1, -1) => (-b, a),
        _ => return None,
    };
    let fee = sent - received;
    (0..=max_fee(received)).contains(&fee).then_some(fee)
}

fn opposite_range(amount: i64) -> (i64, i64) {
    if amount < 0 {
        let sent = -amount;
        (sent - max_fee(sent), sent)
    } else {
        (-(amount + max_fee(amount)), -amount)
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Pairs {
    All,
    WithFee,
}

pub fn link_new(conn: &Connection, ids: &[String]) -> AppResult<usize> {
    link(conn, ids, Pairs::All)
}

pub fn link_fees(conn: &Connection) -> AppResult<usize> {
    let ids = conn
        .prepare(
            "SELECT id FROM transactions WHERE transfer_peer_id IS NULL AND refund_peer_id IS NULL
             ORDER BY date, id",
        )?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    link(conn, &ids, Pairs::WithFee)
}

fn link(conn: &Connection, ids: &[String], pairs: Pairs) -> AppResult<usize> {
    let accounts = own_accounts(conn)?;
    let own = |id: &str| accounts.iter().find(|a| a.id == id);
    let mut one = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM transactions WHERE id = ?1 AND transfer_peer_id IS NULL AND refund_peer_id IS NULL"
    ))?;
    let mut others = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM transactions
         WHERE account_id <> ?1 AND amount_cents BETWEEN ?2 AND ?3
           AND transfer_peer_id IS NULL AND refund_peer_id IS NULL
           AND date BETWEEN ?4 AND ?5 AND currency = ?7
         ORDER BY abs(julianday(date) - julianday(?6)), id"
    ))?;
    let mut linked = 0;
    for id in ids {
        let Some(t) = one.query_map(params![id], booking)?.next().transpose()? else {
            continue;
        };
        let (Some(home), Some(day)) = (own(&t.account), parse_date(&t.date)) else {
            continue;
        };
        let span = Duration::days(PAYPAL_DAYS);
        let (low, high) = opposite_range(t.amount);
        let found = others
            .query_map(
                params![
                    t.account,
                    low,
                    high,
                    iso(day - span),
                    iso(day + span),
                    t.date,
                    t.currency
                ],
                booking,
            )?
            .filter_map(Result::ok)
            .filter(|u| close(&t, u))
            .filter_map(|u| fee(t.amount, u.amount).map(|f| (f > 0, u)))
            .filter(|(_, u)| {
                own(&u.account).is_some_and(|there| refers_to(&t, there) || refers_to(u, home))
            })
            .min_by_key(|(with_fee, _)| *with_fee);
        let Some((with_fee, u)) = found else {
            continue;
        };
        if pairs == Pairs::WithFee && !with_fee {
            continue;
        }
        for (a, b) in [(&t.id, &u.id), (&u.id, &t.id)] {
            conn.execute(
                "UPDATE transactions SET transfer_peer_id = ?2, contract_id = NULL, rule_id = NULL,
                     category_id = CASE WHEN category_locked = 1 THEN category_id ELSE 'transfer' END,
                     category_source = CASE WHEN category_locked = 1 THEN 'manual' ELSE 'transfer' END
                 WHERE id = ?1",
                params![a, b],
            )?;
        }
        linked += 1;
    }
    Ok(linked)
}

const CANDIDATE_DAYS: i64 = 3;

pub fn transfer_candidates(conn: &Connection, id: String) -> AppResult<Vec<Transaction>> {
    let t = get_transaction(conn, id)?;
    let Some(day) = parse_date(&t.date) else {
        return Ok(Vec::new());
    };
    if t.transfer_peer_id.is_some() || t.refund_peer_id.is_some() {
        return Ok(Vec::new());
    }
    let (home, counts): (String, bool) = conn.query_row(
        "SELECT coalesce(iban, ''), in_net_worth FROM accounts WHERE id = ?1",
        params![t.account_id],
        |r| Ok((squash(&r.get::<_, String>(0)?), r.get(1)?)),
    )?;
    if !counts {
        return Ok(Vec::new());
    }
    let paid_to = squash(t.counterparty_iban.as_deref().unwrap_or_default());
    let span = Duration::days(CANDIDATE_DAYS);
    let (low, high) = opposite_range(t.amount_cents);
    let mut stmt = conn.prepare(
        "SELECT c.id, coalesce(a.iban, ''), coalesce(c.counterparty_iban, ''), abs(julianday(c.date) - julianday(?6)), c.amount_cents
         FROM transactions c JOIN accounts a ON a.id = c.account_id
         WHERE c.account_id <> ?1 AND c.amount_cents BETWEEN ?2 AND ?3 AND c.currency = ?7 AND a.in_net_worth = 1
           AND c.transfer_peer_id IS NULL AND c.refund_peer_id IS NULL
           AND c.date BETWEEN ?4 AND ?5",
    )?;
    let mut found = stmt
        .query_map(
            params![
                t.account_id,
                low,
                high,
                iso(day - span),
                iso(day + span),
                t.date,
                t.currency
            ],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    squash(&r.get::<_, String>(1)?),
                    squash(&r.get::<_, String>(2)?),
                    r.get::<_, f64>(3)?,
                    r.get::<_, i64>(4)?,
                ))
            },
        )?
        .filter_map(|row| match row {
            Ok(c) => fee(t.amount_cents, c.4).map(|f| Ok((f > 0, c))),
            Err(e) => Some(Err(e)),
        })
        .collect::<Result<Vec<_>, _>>()?;
    let own = |there: &str, back: &str| {
        (!there.is_empty() && there == paid_to) || (!home.is_empty() && back == home)
    };
    found.sort_by(|(a_fee, a), (b_fee, b)| {
        own(&b.1, &b.2)
            .cmp(&own(&a.1, &a.2))
            .then(a_fee.cmp(b_fee))
            .then(a.3.total_cmp(&b.3))
            .then(a.0.cmp(&b.0))
    });
    found
        .into_iter()
        .take(20)
        .map(|(_, (id, ..))| get_transaction(conn, id))
        .collect()
}

pub fn link_transfers(conn: &Connection, first: String, second: String) -> AppResult<()> {
    let mut stmt = conn.prepare(
        "SELECT account_id, amount_cents, transfer_peer_id IS NOT NULL OR refund_peer_id IS NOT NULL, currency
         FROM transactions WHERE id IN (?1, ?2)",
    )?;
    let rows = stmt
        .query_map(params![first, second], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, bool>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let [(a_account, a_amount, a_linked, a_currency), (b_account, b_amount, b_linked, b_currency)] =
        rows.as_slice()
    else {
        return Err(msg(tr!(
            "Transactions not found",
            "Buchungen nicht gefunden"
        )));
    };
    if a_account == b_account {
        return Err(msg(tr!(
            "Choose bookings from two different accounts",
            "Buchungen aus zwei verschiedenen Konten wählen"
        )));
    }
    if fee(*a_amount, *b_amount).is_none() {
        return Err(msg(tr!(
            "The amounts must have opposite signs and differ by at most a fee of {FEE_PERCENT} %",
            "Die Beträge brauchen entgegengesetzte Vorzeichen und dürfen sich höchstens um eine Gebühr von {FEE_PERCENT} % unterscheiden"
        )));
    }
    if a_currency != b_currency {
        return Err(msg(tr!(
            "The bookings have different currencies",
            "Die Buchungen haben verschiedene Währungen"
        )));
    }
    if *a_linked || *b_linked {
        return Err(msg(tr!(
            "One of the bookings is already linked",
            "Eine der Buchungen ist schon verknüpft"
        )));
    }
    let tx = conn.unchecked_transaction()?;
    for (a, b) in [(&first, &second), (&second, &first)] {
        tx.execute(
            "UPDATE transactions SET transfer_peer_id = ?2, mirror = 0, contract_id = NULL, contract_locked = 0, rule_id = NULL,
                 category_source = CASE WHEN k.transfer THEN category_source ELSE 'transfer' END,
                 category_locked = CASE WHEN k.transfer THEN category_locked ELSE 0 END,
                 category_id = CASE WHEN k.transfer THEN category_id ELSE 'transfer' END
             FROM (SELECT EXISTS (SELECT 1 FROM transactions t JOIN categories c ON c.id = t.category_id
                                  WHERE t.id = ?1 AND c.kind = 'transfer') AS transfer) AS k
             WHERE transactions.id = ?1",
            params![a, b],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn unlink_account(conn: &Connection, account: &str) -> AppResult<()> {
    let pairs = conn
        .prepare(
            "SELECT t.id, p.id FROM transactions t JOIN transactions p ON p.id = t.transfer_peer_id
             WHERE t.account_id = ?1 AND t.mirror = 0 AND p.mirror = 0",
        )?
        .query_map(params![account], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for (id, peer) in &pairs {
        release(conn, id, peer)?;
        uncategorize_transfer(conn, id)?;
    }
    let ids: Vec<String> = pairs
        .into_iter()
        .flat_map(|(id, peer)| [id, peer])
        .collect();
    if !ids.is_empty() {
        crate::rules::apply_to(conn, &ids)?;
    }
    Ok(())
}

pub fn relink_account(conn: &Connection, account: &str) -> AppResult<usize> {
    let ids = conn
        .prepare(
            "SELECT id FROM transactions WHERE account_id = ?1 AND transfer_peer_id IS NULL AND refund_peer_id IS NULL
             ORDER BY date, id",
        )?
        .query_map(params![account], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    link_new(conn, &ids)
}

pub fn unlink_transfer(conn: &Connection, id: String) -> AppResult<()> {
    let peer: Option<String> = conn
        .query_row(
            "SELECT transfer_peer_id FROM transactions WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    let Some(peer) = peer else {
        return Err(msg(tr!(
            "This booking is not linked as a transfer",
            "Diese Buchung ist nicht als Umbuchung verknüpft"
        )));
    };
    let tx = conn.unchecked_transaction()?;
    release(&tx, &id, &peer)?;
    uncategorize_transfer(&tx, &id)?;
    crate::rules::apply_to(&tx, &[id, peer])?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;
    use crate::transactions::get_transaction;

    fn insert(
        conn: &Connection,
        id: &str,
        account: &str,
        date: &str,
        cents: i64,
        cp: &str,
        iban: &str,
    ) {
        conn.execute(
            "INSERT INTO transactions (id, account_id, date, amount_cents, counterparty, counterparty_iban, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, '', '')",
            params![id, account, date, cents, cp, iban],
        )
        .unwrap();
    }

    fn setup() -> Connection {
        let conn = open_in_memory();
        for (id, name, institution, iban) in [
            ("giro", "Girokonto", "", "DE02120300000000202051"),
            ("paypal", "PayPal", "PayPal", ""),
            (
                "depot",
                "Verrechnungskonto",
                "Trade Republic",
                "DE28100123450000000000",
            ),
        ] {
            conn.execute(
                "INSERT INTO accounts (id, name, kind, institution, iban, currency, created_at)
                 VALUES (?1, ?2, 'checking', ?3, ?4, 'EUR', '')",
                params![id, name, institution, iban],
            )
            .unwrap();
        }
        conn
    }

    #[test]
    fn links_opposite_bookings_that_name_the_other_account() {
        let conn = setup();
        insert(
            &conn,
            "pp-in",
            "paypal",
            "2026-05-02",
            1681,
            "Lieferando",
            "",
        );
        insert(
            &conn,
            "pp-out",
            "paypal",
            "2026-05-02",
            -1681,
            "Lieferando",
            "",
        );
        insert(
            &conn,
            "tr-in",
            "depot",
            "2026-05-06",
            50000,
            "Max Mustermann",
            "",
        );
        insert(&conn, "shop", "giro", "2026-05-04", -1681, "Lieferando", "");
        insert(
            &conn,
            "g-pp",
            "giro",
            "2026-05-04",
            -1681,
            "PayPal Europe S.a.r.l. et Cie",
            "",
        );
        insert(
            &conn,
            "g-tr",
            "giro",
            "2026-05-05",
            -50000,
            "Max Mustermann",
            "DE28 1001 2345 0000 0000 00",
        );
        let ids: Vec<String> = ["shop", "g-pp", "g-tr"].map(String::from).to_vec();
        assert_eq!(link_new(&conn, &ids).unwrap(), 2);

        let shop = get_transaction(&conn, "shop".into()).unwrap();
        assert_eq!(
            shop.transfer_peer_id, None,
            "a purchase names no own account"
        );
        let g = get_transaction(&conn, "g-pp".into()).unwrap();
        assert_eq!(g.transfer_peer_id.as_deref(), Some("pp-in"));
        assert_eq!(g.category_id.as_deref(), Some("transfer"));
        let p = get_transaction(&conn, "pp-out".into()).unwrap();
        assert_eq!(
            p.transfer_peer_id, None,
            "the payment itself stays an expense"
        );
        let tr = get_transaction(&conn, "tr-in".into()).unwrap();
        assert_eq!(
            tr.transfer_peer_id.as_deref(),
            Some("g-tr"),
            "found through the IBAN"
        );
        assert_eq!(link_new(&conn, &ids).unwrap(), 0, "linked once");
    }

    #[test]
    fn links_transfers_that_lost_a_fee_on_the_way() {
        let conn = setup();
        insert(&conn, "tr-a", "depot", "2025-12-23", 2500, "Einzahlung", "");
        insert(
            &conn,
            "pp-a",
            "paypal",
            "2025-12-24",
            -2525,
            "Trade Republic",
            "",
        );
        insert(&conn, "tr-b", "depot", "2025-06-10", 3500, "Einzahlung", "");
        insert(
            &conn,
            "pp-b",
            "paypal",
            "2025-06-11",
            -3535,
            "Trade Republic",
            "",
        );
        insert(&conn, "tr-c", "depot", "2025-07-01", 1000, "Einzahlung", "");
        insert(
            &conn,
            "pp-c",
            "paypal",
            "2025-07-01",
            -1100,
            "Trade Republic",
            "",
        );
        insert(
            &conn,
            "pp-d",
            "paypal",
            "2025-04-19",
            850,
            "Erika Muster",
            "",
        );
        insert(
            &conn,
            "g-d",
            "giro",
            "2025-04-23",
            -875,
            "PayPal Europe S.a.r.l. et Cie",
            "",
        );
        let ids: Vec<String> = ["pp-a", "tr-b", "pp-c", "g-d"].map(String::from).to_vec();
        assert_eq!(link_new(&conn, &ids).unwrap(), 2);
        let peer = |id: &str| get_transaction(&conn, id.into()).unwrap().transfer_peer_id;
        assert_eq!(peer("pp-a").as_deref(), Some("tr-a"));
        assert_eq!(peer("tr-b").as_deref(), Some("pp-b"));
        assert_eq!(peer("pp-c"), None, "ten percent is no fee");
        assert_eq!(peer("g-d"), None, "a payment from a friend is no top-up");
    }

    #[test]
    fn prefers_the_exact_amount_over_one_with_a_fee() {
        let conn = setup();
        insert(&conn, "fee", "depot", "2026-03-01", 4960, "Einzahlung", "");
        insert(
            &conn,
            "exact",
            "depot",
            "2026-03-03",
            5000,
            "Einzahlung",
            "",
        );
        insert(
            &conn,
            "out",
            "giro",
            "2026-03-01",
            -5000,
            "Trade Republic",
            "DE28100123450000000000",
        );
        assert_eq!(link_new(&conn, &["out".to_string()]).unwrap(), 1);
        let out = get_transaction(&conn, "out".into()).unwrap();
        assert_eq!(out.transfer_peer_id.as_deref(), Some("exact"));
    }

    #[test]
    fn never_links_more_arriving_than_leaving() {
        let conn = setup();
        insert(&conn, "in", "depot", "2026-03-01", 5050, "Einzahlung", "");
        insert(
            &conn,
            "out",
            "giro",
            "2026-03-01",
            -5000,
            "Trade Republic",
            "DE28100123450000000000",
        );
        assert_eq!(link_new(&conn, &["out".to_string()]).unwrap(), 0);
        assert!(transfer_candidates(&conn, "out".into()).unwrap().is_empty());
        assert!(link_transfers(&conn, "out".into(), "in".into()).is_err());
    }

    #[test]
    fn suggests_and_links_a_pair_with_a_fee_by_hand() {
        let conn = setup();
        insert(&conn, "out", "paypal", "2025-06-11", -3535, "Irgendwer", "");
        insert(&conn, "fee", "depot", "2025-06-10", 3500, "Einzahlung", "");
        insert(&conn, "exact", "giro", "2025-06-12", 3535, "Eingang", "");
        let ids: Vec<String> = transfer_candidates(&conn, "out".into())
            .unwrap()
            .into_iter()
            .map(|t| t.id)
            .collect();
        assert_eq!(ids, ["exact", "fee"]);
        link_transfers(&conn, "fee".into(), "out".into()).unwrap();
        let out = get_transaction(&conn, "out".into()).unwrap();
        assert_eq!(out.transfer_peer_id.as_deref(), Some("fee"));
    }

    #[test]
    fn the_catch_up_links_only_pairs_with_a_fee() {
        let conn = setup();
        insert(
            &conn,
            "tr-fee",
            "depot",
            "2025-12-23",
            2500,
            "Einzahlung",
            "",
        );
        insert(
            &conn,
            "pp-fee",
            "paypal",
            "2025-12-24",
            -2525,
            "Trade Republic",
            "",
        );
        insert(
            &conn,
            "tr-ex",
            "depot",
            "2025-05-05",
            5000,
            "Einzahlung",
            "",
        );
        insert(
            &conn,
            "g-ex",
            "giro",
            "2025-05-04",
            -5000,
            "Trade Republic",
            "DE28100123450000000000",
        );
        assert_eq!(link_fees(&conn).unwrap(), 1);
        let peer = |id: &str| get_transaction(&conn, id.into()).unwrap().transfer_peer_id;
        assert_eq!(peer("pp-fee").as_deref(), Some("tr-fee"));
        assert_eq!(
            peer("g-ex"),
            None,
            "an exact pair may have been unlinked by hand"
        );
        assert_eq!(link_fees(&conn).unwrap(), 0);
    }

    #[test]
    fn leaves_bookings_far_apart_alone() {
        let conn = setup();
        insert(&conn, "pp-in", "paypal", "2026-05-01", 2000, "", "");
        insert(
            &conn,
            "g-pp",
            "giro",
            "2026-05-10",
            -2000,
            "PayPal Europe",
            "",
        );
        assert_eq!(link_new(&conn, &["g-pp".to_string()]).unwrap(), 0);
    }

    #[test]
    fn a_paypal_top_up_waits_a_week_for_the_later_bank_debit() {
        let conn = setup();
        insert(&conn, "pp-in", "paypal", "2026-12-03", 866, "", "");
        insert(&conn, "pp-late", "paypal", "2026-12-10", 1250, "", "");
        conn.execute("UPDATE transactions SET source = 'paypal'", [])
            .unwrap();
        insert(
            &conn,
            "g-pp",
            "giro",
            "2026-12-08",
            -866,
            "PayPal Europe",
            "",
        );
        insert(
            &conn,
            "g-early",
            "giro",
            "2026-12-04",
            -1250,
            "PayPal Europe",
            "",
        );
        assert_eq!(link_new(&conn, &["g-pp".to_string()]).unwrap(), 1);
        assert_eq!(link_new(&conn, &["pp-late".to_string()]).unwrap(), 0);
        let peer = get_transaction(&conn, "pp-in".into())
            .unwrap()
            .transfer_peer_id;
        assert_eq!(peer.as_deref(), Some("g-pp"));
    }

    #[test]
    fn suggests_the_other_side_and_prefers_the_own_iban() {
        let conn = setup();
        insert(
            &conn,
            "out",
            "giro",
            "2026-06-10",
            -10000,
            "Sparen",
            "DE28100123450000000000",
        );
        insert(&conn, "pp", "paypal", "2026-06-10", 10000, "Irgendwer", "");
        insert(&conn, "tr", "depot", "2026-06-12", 10000, "Einzahlung", "");
        insert(
            &conn,
            "late",
            "depot",
            "2026-06-20",
            10000,
            "Einzahlung",
            "",
        );
        insert(
            &conn,
            "same",
            "giro",
            "2026-06-10",
            10000,
            "Rückzahlung",
            "",
        );
        let ids: Vec<String> = transfer_candidates(&conn, "out".into())
            .unwrap()
            .into_iter()
            .map(|t| t.id)
            .collect();
        assert_eq!(ids, ["tr", "pp"]);
    }

    #[test]
    fn links_two_existing_bookings_and_unlinks_without_deleting() {
        let conn = setup();
        insert(&conn, "out", "giro", "2026-06-10", -10000, "Sparen", "");
        insert(&conn, "in", "depot", "2026-06-11", 10000, "Einzahlung", "");
        insert(&conn, "other", "paypal", "2026-06-11", 9000, "", "");
        insert(&conn, "same", "giro", "2026-06-11", 10000, "", "");
        assert!(link_transfers(&conn, "out".into(), "other".into()).is_err());
        assert!(link_transfers(&conn, "out".into(), "same".into()).is_err());

        link_transfers(&conn, "in".into(), "out".into()).unwrap();
        for (id, peer) in [("out", "in"), ("in", "out")] {
            let t = get_transaction(&conn, id.into()).unwrap();
            assert_eq!(t.transfer_peer_id.as_deref(), Some(peer));
            assert_eq!(t.category_id.as_deref(), Some("transfer"));
            assert!(!t.mirror);
        }
        assert!(link_transfers(&conn, "out".into(), "in".into()).is_err());

        unlink_transfer(&conn, "out".into()).unwrap();
        for id in ["out", "in"] {
            let t = get_transaction(&conn, id.into()).unwrap();
            assert_eq!(t.transfer_peer_id, None);
            assert_ne!(t.category_id.as_deref(), Some("transfer"));
        }
        assert!(unlink_transfer(&conn, "out".into()).is_err());
    }

    #[test]
    fn accounts_outside_net_worth_are_never_linked_as_transfers() {
        use crate::accounts::{save_account, AccountInput};
        let conn = setup();
        let kids_account = |id: Option<String>, in_net_worth: bool| AccountInput {
            id,
            name: "Kinderkonto".into(),
            kind: "savings".into(),
            institution: None,
            iban: Some("DE89370400440532013000".into()),
            currency: None,
            opening_balance_cents: 0,
            color: "#111".into(),
            in_net_worth,
            archived: false,
            business: false,
        };
        let kids = save_account(&conn, kids_account(None, true)).unwrap();
        let iban = "DE89370400440532013000";
        insert(
            &conn,
            "g-1",
            "giro",
            "2026-03-01",
            -5000,
            "Kinderkonto",
            iban,
        );
        insert(
            &conn,
            "k-1",
            &kids,
            "2026-03-01",
            5000,
            "Max Mustermann",
            "",
        );
        assert_eq!(link_new(&conn, &["g-1".into()]).unwrap(), 1);

        save_account(&conn, kids_account(Some(kids.clone()), false)).unwrap();
        for id in ["g-1", "k-1"] {
            let t = get_transaction(&conn, id.into()).unwrap();
            assert_eq!(t.transfer_peer_id, None, "{id} is unlinked");
            assert_ne!(t.category_id.as_deref(), Some("transfer"));
        }

        insert(
            &conn,
            "g-2",
            "giro",
            "2026-04-01",
            -5000,
            "Kinderkonto",
            iban,
        );
        insert(
            &conn,
            "k-2",
            &kids,
            "2026-04-01",
            5000,
            "Max Mustermann",
            "",
        );
        assert_eq!(link_new(&conn, &["g-2".into(), "k-2".into()]).unwrap(), 0);
        assert_eq!(link_fees(&conn).unwrap(), 0);
        assert!(transfer_candidates(&conn, "g-2".into()).unwrap().is_empty());
        assert!(transfer_candidates(&conn, "k-2".into()).unwrap().is_empty());

        save_account(&conn, kids_account(Some(kids.clone()), true)).unwrap();
        for (id, peer) in [("g-1", "k-1"), ("g-2", "k-2")] {
            let t = get_transaction(&conn, id.into()).unwrap();
            assert_eq!(
                t.transfer_peer_id.as_deref(),
                Some(peer),
                "{id} is linked again"
            );
        }
    }

    #[test]
    fn deleting_a_linked_booking_leaves_the_other_existing_one() {
        let conn = setup();
        insert(&conn, "out", "giro", "2026-06-10", -10000, "Sparen", "");
        insert(&conn, "in", "depot", "2026-06-11", 10000, "Einzahlung", "");
        link_transfers(&conn, "out".into(), "in".into()).unwrap();
        let deleted = crate::transactions::delete_transactions(&conn, vec!["out".into()]).unwrap();
        assert_eq!(deleted.peers_unlinked, ["in"]);
        assert!(get_transaction(&conn, "in".into()).is_ok());
    }
}
