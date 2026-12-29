use chrono::{DateTime, Duration, NaiveDate, NaiveTime, Utc};

use super::{header_of, Activity, Adapter, Orders};
use crate::depot_import::{parse_with, TradeMapping};
use crate::i18n::tr;
use crate::import::{summary, Parsed, RawTransaction, Skipped, MAX_CENTS};
use crate::util::{parse_date_any, parse_fixed};

pub const ADAPTER: Adapter = Adapter {
    id: "trade_republic",
    name: "Trade Republic",
    detect: |rows| header_of(rows, HEADER).is_some(),
    bookings,
    orders,
    activity,
};

const HEADER: &[&str] = &[
    "datetime",
    "date",
    "account_type",
    "category",
    "type",
    "asset_class",
    "name",
    "symbol",
    "shares",
    "price",
    "amount",
    "fee",
    "tax",
    "currency",
    "description",
    "transaction_id",
];

struct Columns {
    header: usize,
    date: usize,
    category: usize,
    kind: usize,
    name: usize,
    symbol: usize,
    shares: usize,
    price: usize,
    amount: usize,
    fee: usize,
    tax: usize,
    currency: usize,
    description: usize,
    counterparty: Option<usize>,
    iban: Option<usize>,
}

fn columns(rows: &[Vec<String>]) -> Option<Columns> {
    let header = header_of(rows, HEADER)?;
    let cells: Vec<String> = rows[header]
        .iter()
        .map(|c| c.trim().to_lowercase())
        .collect();
    let at = |name: &str| cells.iter().position(|c| c == name);
    Some(Columns {
        header,
        date: at("date")?,
        category: at("category")?,
        kind: at("type")?,
        name: at("name")?,
        symbol: at("symbol")?,
        shares: at("shares")?,
        price: at("price")?,
        amount: at("amount")?,
        fee: at("fee")?,
        tax: at("tax")?,
        currency: at("currency")?,
        description: at("description")?,
        counterparty: at("counterparty_name"),
        iban: at("counterparty_iban"),
    })
}

fn cell(r: &[String], c: Option<usize>) -> Option<String> {
    c.and_then(|c| r.get(c))
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn label(kind: &str) -> Option<String> {
    let is = |words: &[&str]| words.iter().any(|w| kind.contains(w));
    Some(if is(&["INTEREST"]) {
        tr!("Interest", "Zinsen")
    } else if is(&["DIVIDEND", "DISTRIBUTION"]) {
        tr!("Dividend", "Dividende")
    } else if is(&["INPAYMENT", "DEPOSIT", "TOP_UP"]) {
        tr!("Deposit", "Einzahlung")
    } else if is(&["WITHDRAWAL", "OUTPAYMENT"]) {
        tr!("Withdrawal", "Auszahlung")
    } else if is(&["FEE"]) {
        tr!("Fee", "Gebühr")
    } else if is(&["TAX"]) {
        tr!("Tax", "Steuer")
    } else {
        return None;
    })
}

fn iban_in(text: &str) -> Option<String> {
    let chars: Vec<char> = text.chars().filter(|c| !c.is_whitespace()).collect();
    (0..chars.len().saturating_sub(15)).find_map(|i| {
        let head = &chars[i..];
        if !(head[0].is_ascii_uppercase()
            && head[1].is_ascii_uppercase()
            && head[2].is_ascii_digit()
            && head[3].is_ascii_digit())
        {
            return None;
        }
        let len = head
            .iter()
            .take(34)
            .take_while(|c| c.is_ascii_alphanumeric())
            .count();
        let candidate: String = head[..len].iter().collect();
        (len >= 15 && crate::accounts::valid_iban(&candidate)).then_some(candidate)
    })
}

fn bookings(rows: &[Vec<String>], currency: &str) -> Parsed {
    let mut out = Parsed::default();
    let Some(c) = columns(rows) else {
        return out;
    };
    let shown = [
        Some(c.date),
        Some(c.kind),
        Some(c.name),
        Some(c.amount),
        Some(c.description),
    ];
    let money = |r: &[String], col: usize| cell(r, Some(col)).and_then(|v| parse_fixed(&v, 2));
    for (i, r) in rows.iter().enumerate().skip(c.header + 1) {
        let mut skip = |reason: String| {
            out.skipped += 1;
            out.skipped_rows.push(Skipped {
                row: i + 1,
                reason,
                text: summary(r, &shown),
            });
        };
        let Some(date) = cell(r, Some(c.date)).and_then(|d| parse_date_any(&d)) else {
            skip(tr!("No date", "Kein Datum"));
            continue;
        };
        if cell(r, Some(c.currency)).is_some_and(|x| !x.eq_ignore_ascii_case(currency)) {
            out.other_currency += 1;
            continue;
        }
        let amount = money(r, c.amount)
            .map(|a| a + money(r, c.fee).unwrap_or(0) + money(r, c.tax).unwrap_or(0));
        let Some(amount) = amount.filter(|a| *a != 0) else {
            skip(tr!(
                "No amount, no money moved",
                "Kein Betrag, kein Geld bewegt"
            ));
            continue;
        };
        if amount.abs() > MAX_CENTS {
            skip(tr!("Amount implausible", "Betrag unplausibel"));
            continue;
        }
        let kind = cell(r, Some(c.kind)).unwrap_or_default();
        let purpose = cell(r, Some(c.description));
        let security = cell(r, Some(c.name));
        let merchant = || {
            purpose
                .as_deref()
                .filter(|_| kind.starts_with("CARD_"))
                .and_then(|p| p.split(", ").next())
                .map(str::to_string)
        };
        out.rows.push(RawTransaction {
            date,
            value_date: None,
            amount_cents: amount,
            order: cell(r, Some(c.category)).as_deref() == Some("TRADING")
                || (cell(r, Some(c.symbol)).is_some() && kind != "DIVIDEND"),
            counterparty: cell(r, c.counterparty)
                .or_else(|| security.clone())
                .or_else(merchant)
                .or_else(|| label(&kind)),
            iban: cell(r, c.iban)
                .map(|i| crate::accounts::normalize_iban(&i))
                .or_else(|| purpose.as_deref().and_then(iban_in)),
            purpose,
            creditor: None,
            mandate: None,
            share_of: None,
        });
    }
    out
}

fn orders(rows: &[Vec<String>]) -> Orders {
    let Some(c) = columns(rows) else {
        return (Vec::new(), Vec::new());
    };
    let mapping = TradeMapping {
        delimiter: ",".into(),
        decimal: ".".into(),
        header_row: Some(c.header),
        date_col: Some(c.date),
        kind_col: Some(c.kind),
        isin_col: Some(c.symbol),
        name_col: Some(c.name),
        quantity_col: Some(c.shares),
        price_col: Some(c.price),
        amount_col: Some(c.amount),
        fees_col: Some(c.fee),
        taxes_col: Some(c.tax),
        currency_col: Some(c.currency),
        format: None,
    };
    parse_with(rows, &mapping).unwrap_or_default()
}

fn timed(note: &str) -> Option<(&str, NaiveTime)> {
    let (text, time) = note.trim().strip_suffix(']')?.rsplit_once('[')?;
    let time = NaiveTime::parse_from_str(time.trim_end_matches('Z'), "%H:%M:%S%.f").ok()?;
    let text = text.trim();
    (!text.is_empty()).then_some((text, time))
}

fn day_of(at: DateTime<Utc>, time: NaiveTime) -> NaiveDate {
    let day = at.date_naive();
    [day.pred_opt(), day.succ_opt()]
        .into_iter()
        .flatten()
        .find(|d| (d.and_time(time) - at.naive_utc()).abs() <= Duration::minutes(1))
        .unwrap_or(day)
}

fn between<'a>(text: &'a str, start: &str, end: &str) -> Option<&'a str> {
    text.strip_prefix(start)?
        .strip_suffix(end)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn security_in(text: &str) -> (&str, Option<&str>) {
    match text.split_once(" (") {
        Some((symbol, name)) => (symbol, name.strip_suffix(')')),
        None => (text, None),
    }
}

fn without_code(text: &str) -> Option<&str> {
    let (merchant, code) = text.strip_suffix(')')?.rsplit_once(" (MCC ")?;
    let merchant = merchant.trim();
    (!merchant.is_empty() && !code.is_empty() && code.chars().all(|c| c.is_ascii_digit()))
        .then_some(merchant)
}

fn person_in<'a>(text: &'a str, start: &str) -> (&'a str, Option<&'a str>) {
    let end = match iban_in(text).and_then(|i| Some(text.find(&i)? + i.len())) {
        Some(end) => end + usize::from(text[end..].starts_with(')')),
        None => {
            let named = &text[start.len()..];
            let doubled = named
                .match_indices(" (")
                .find(|(i, _)| named[i + 2..].strip_suffix(')') == Some(&named[..*i]));
            match doubled {
                Some((i, _)) => start.len() + i,
                None => return (text, None),
            }
        }
    };
    match between(&text[end..], " (", ")") {
        Some(name) => (&text[..end], Some(name)),
        None => (text, None),
    }
}

fn traded<'a>(
    trades: &[Activity<'a>],
    cents: i64,
    day: NaiveDate,
    time: NaiveTime,
    mentions: &str,
) -> Option<(&'a str, Option<&'a str>)> {
    trades
        .iter()
        .filter(|t| t.amount_cents.abs() == cents.abs())
        .find_map(|t| {
            let (text, at) = timed(t.note)?;
            (at == time && day_of(t.at, at) == day && text.contains(mentions))
                .then_some((text, t.isin))
        })
}

fn activity(cash: &Activity, trades: &[Activity]) -> Option<RawTransaction> {
    let (text, time) = timed(cash.note)?;
    let date = day_of(cash.at, time);
    let trade = |mentions: &str| traded(trades, cash.amount_cents, date, time, mentions);
    let own = |s: &str| Some(s.to_string());
    let mut order = false;
    let (counterparty, purpose) = if let Some(security) =
        between(text, "Funds for ", " buy -> Portfolio")
            .or_else(|| between(text, "Proceeds from ", " sell from Portfolio"))
    {
        order = true;
        let (symbol, name) = security_in(security);
        let found = trade(symbol).and_then(|(note, _)| {
            name.and_then(|n| Some((n, note.strip_prefix(n)?.strip_prefix(" - ")?)))
                .or_else(|| note.split_once(" - "))
        });
        match found {
            Some((name, purpose)) => (own(name), own(purpose)),
            None => (own(name?), own(text)),
        }
    } else if let Some(security) = between(text, "Funds for ", " IPO pre-payment -> Portfolio") {
        order = true;
        (own(security_in(security).1?), own(text))
    } else if let Some(name) = between(
        text,
        "Partial reimbursement IPO pre-payment ",
        " from Portfolio",
    ) {
        order = true;
        (own(name), own(text))
    } else if let Some(name) = between(text, "Dividend ", " from Portfolio") {
        let purpose = trade(name).and_then(|(note, isin)| {
            let told = note.strip_prefix(name).and_then(|n| n.strip_prefix(" - "));
            told.map(str::to_string)
                .or_else(|| Some(format!("Cash Dividend for ISIN {}", isin?)))
        });
        (own(name), purpose.or_else(|| own(text)))
    } else if let Some(merchant) = without_code(text) {
        (own(merchant), own(merchant))
    } else if text.starts_with("Interest payment") {
        (label("INTEREST_PAYMENT"), own(text))
    } else if text.starts_with("Google Pay Top up") {
        (label("CUSTOMER_INPAYMENT"), own(text))
    } else {
        let (start, kind) = [
            ("Direct Debit Top up with ", "CUSTOMER_INPAYMENT"),
            ("Incoming transfer from ", "TRANSFER_INBOUND"),
            ("Outgoing transfer for ", "TRANSFER_OUTBOUND"),
        ]
        .into_iter()
        .find(|(start, _)| text.starts_with(start))?;
        let (purpose, name) = person_in(text, start);
        (name.and_then(own).or_else(|| label(kind)), own(purpose))
    };
    Some(RawTransaction {
        date,
        value_date: None,
        amount_cents: cash.amount_cents,
        counterparty,
        iban: purpose.as_deref().and_then(iban_in),
        purpose,
        creditor: None,
        mandate: None,
        order,
        share_of: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::import::read_rows;

    const EXPORT: &str = "\"datetime\",\"date\",\"account_type\",\"category\",\"type\",\"asset_class\",\"name\",\"symbol\",\"shares\",\"price\",\"amount\",\"fee\",\"tax\",\"currency\",\"original_amount\",\"original_currency\",\"fx_rate\",\"description\",\"transaction_id\",\"counterparty_name\",\"counterparty_iban\"\n\
\"2026-03-01T10:00:00Z\",\"2026-03-01\",\"DEFAULT\",\"CASH\",\"CUSTOMER_INPAYMENT\",\"\",\"\",\"\",\"\",\"\",\"100.00\",\"\",\"\",\"EUR\",\"\",\"\",\"\",\"Direct Debit Top up with DE89370400440532013000\",\"t1\",\"\",\"\"\n\
\"2026-03-02T10:00:00Z\",\"2026-03-02\",\"DEFAULT\",\"TRADING\",\"BUY\",\"FUND\",\"Beispiel World ETF\",\"IE00B4L5Y983\",\"0.5\",\"100.00\",\"-50.00\",\"-1.00\",\"\",\"EUR\",\"\",\"\",\"\",\"Buy trade IE00B4L5Y983\",\"t2\",\"\",\"\"\n\
\"2026-03-03T10:00:00Z\",\"2026-03-03\",\"DEFAULT\",\"CASH\",\"CARD_TRANSACTION_INTERNATIONAL\",\"\",\"\",\"\",\"\",\"\",\"-6.88\",\"\",\"\",\"EUR\",\"\",\"\",\"\",\"BEISPIEL.COM, 8,00 $, exchange rate: 0,86\",\"t3\",\"\",\"\"\n\
\"2026-03-04T10:00:00Z\",\"2026-03-04\",\"DEFAULT\",\"CASH\",\"INTEREST_PAYMENT\",\"\",\"\",\"\",\"\",\"\",\"1.25\",\"\",\"\",\"EUR\",\"\",\"\",\"\",\"Interest payment\",\"t4\",\"\",\"\"\n\
\"2026-03-05T10:00:00Z\",\"2026-03-05\",\"DEFAULT\",\"TRADING\",\"BUY\",\"STOCK\",\"Beispiel AG\",\"DE0000000009\",\"3\",\"75.00\",\"\",\"\",\"\",\"EUR\",\"\",\"\",\"\",\"IPO allotment\",\"t5\",\"\",\"\"\n\
\"2026-03-06T10:00:00Z\",\"2026-03-06\",\"DEFAULT\",\"CASH\",\"DIVIDEND\",\"FUND\",\"Beispiel World ETF\",\"IE00B4L5Y983\",\"0.5\",\"\",\"2.40\",\"\",\"-0.40\",\"EUR\",\"\",\"\",\"\",\"Cash Dividend\",\"t6\",\"\",\"\"\n";

    fn rows() -> Vec<Vec<String>> {
        read_rows(EXPORT, b',')
    }

    #[test]
    fn recognises_the_export() {
        assert_eq!(
            crate::adapters::detect(&rows()).map(|a| a.id),
            Some("trade_republic")
        );
        assert!(
            crate::adapters::detect(&read_rows("date,amount\n2026-03-01,1.00\n", b',')).is_none()
        );
    }

    #[test]
    fn bookings_carry_fees_and_readable_names() {
        let parsed = bookings(&rows(), "EUR");
        let got: Vec<(i64, Option<&str>, Option<&str>, bool)> = parsed
            .rows
            .iter()
            .map(|r| {
                (
                    r.amount_cents,
                    r.counterparty.as_deref(),
                    r.iban.as_deref(),
                    r.order,
                )
            })
            .collect();
        assert_eq!(
            got,
            vec![
                (
                    10000,
                    Some("Deposit"),
                    Some("DE89370400440532013000"),
                    false
                ),
                (-5100, Some("Beispiel World ETF"), None, true),
                (-688, Some("BEISPIEL.COM"), None, false),
                (125, Some("Interest"), None, false),
                (200, Some("Beispiel World ETF"), None, false),
            ]
        );
        assert_eq!(parsed.skipped_rows.len(), 1);
        assert_eq!(parsed.skipped_rows[0].row, 6);
        assert!(parsed.skipped_rows[0].text.contains("Beispiel AG"));
    }

    #[test]
    fn orders_come_from_trades_and_dividends() {
        let (trades, skipped) = orders(&rows());
        let got: Vec<(&str, i64, i64)> = trades
            .iter()
            .map(|t| (t.kind, t.quantity, t.fees_cents))
            .collect();
        assert_eq!(
            got,
            vec![
                ("buy", 50_000_000, 100),
                ("buy", 300_000_000, 0),
                ("dividend", 0, 0)
            ]
        );
        assert_eq!(trades[2].amount_cents, 240);
        assert_eq!(trades[2].taxes_cents, 40);
        assert_eq!(skipped.len(), 3);
        assert!(skipped[0].reason.contains("CUSTOMER_INPAYMENT"));
    }

    #[test]
    fn people_keep_their_brackets() {
        let iban = "DE89370400440532013000";
        let person = |text: &str| {
            let note = format!("{text} [10:00:00.000000]");
            let booking = activity(
                &Activity {
                    at: "2026-03-01T10:00:00Z".parse().unwrap(),
                    amount_cents: 100,
                    note: &note,
                    isin: None,
                },
                &[],
            )
            .unwrap();
            (booking.counterparty, booking.purpose.unwrap())
        };
        let cases = [
            (
                format!("Incoming transfer from Muster (Nord) ({iban}) (Muster (Nord))"),
                Some("Muster (Nord)"),
                format!("Incoming transfer from Muster (Nord) ({iban})"),
            ),
            (
                format!("Incoming transfer from Muster ({iban}) (Muster (No)"),
                Some("Muster (No"),
                format!("Incoming transfer from Muster ({iban})"),
            ),
            (
                format!("Incoming transfer from Muster (Nord) ({iban})"),
                None,
                format!("Incoming transfer from Muster (Nord) ({iban})"),
            ),
            (
                "Outgoing transfer for Muster (Nord) (Muster (Nord))".to_string(),
                Some("Muster (Nord)"),
                "Outgoing transfer for Muster (Nord)".to_string(),
            ),
            (
                "Incoming transfer from Muster (Nord)".to_string(),
                None,
                "Incoming transfer from Muster (Nord)".to_string(),
            ),
        ];
        for (text, name, purpose) in cases {
            assert_eq!(person(&text), (name.map(str::to_string), purpose));
        }
    }
}
