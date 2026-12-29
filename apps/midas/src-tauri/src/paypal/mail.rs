use std::sync::LazyLock;

use chrono::{DateTime, Local, NaiveDate};
use mail_parser::MessageParser;
use regex::Regex;

use crate::util::{fold, parse_decimal};

const DOMAINS: &[&str] = &["paypal.de", "paypal.com", "paypal.at", "paypal.ch"];
const MONTHS: &[&str] = &[
    "januar",
    "februar",
    "maerz",
    "april",
    "mai",
    "juni",
    "juli",
    "august",
    "september",
    "oktober",
    "november",
    "dezember",
];

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Payment,
    Authorization,
    Received,
    Refund,
    Payout,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Money {
    pub cents: i64,
    pub currency: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Mail {
    pub kind: Kind,
    pub date: NaiveDate,
    pub code: Option<String>,
    pub counterparty: Option<String>,
    pub amount: Money,
    pub bank_cents: i64,
    pub bank: Option<String>,
}

#[derive(Debug, PartialEq)]
pub enum Read {
    Mail(Mail),
    Unverified,
    Other,
}

static BLOCKS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?is)<!--.*?-->|<style\b.*?</style\s*>|<script\b.*?</script\s*>|<head\b.*?</head\s*>",
    )
    .unwrap()
});
static BREAKS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)<br\s*/?>|</(p|div|tr|td|th|h[1-6]|table|li)\s*>").unwrap());
static TAGS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]*>").unwrap());
static ENTITIES: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);").unwrap());
static MONEY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:^|[^\d.,])(\d{1,3}(?:\.\d{3})*,\d{2})\s*(?:[^\d\s]{1,3}\s*)?\b([A-Z]{3})\b")
        .unwrap()
});
static CODE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b([0-9A-Z]{17})\b").unwrap());
static NUMERIC_DATE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b").unwrap());
static WORD_DATE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(\d{1,2}) ([a-z]+) (\d{4})\b").unwrap());
static SENT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:Sie haben|Du hast) (.+?) an (.+?) (?:gezahlt|autorisiert|gesendet)\.?$")
        .unwrap()
});
static GOT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(.+?) hat (?:dir|Ihnen) (.+?) (?:gesendet|zurückgezahlt)\.?$").unwrap()
});
static REFUNDING: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:Deine|Ihre) Rückzahlung über (.+?) von (.+?) wurde veranlasst\.?$").unwrap()
});
static CONTACT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s*\([^)]*\)$").unwrap());

fn entity(name: &str) -> Option<String> {
    let c = match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => ' ',
        "euro" => '€',
        "auml" => 'ä',
        "ouml" => 'ö',
        "uuml" => 'ü',
        "Auml" => 'Ä',
        "Ouml" => 'Ö',
        "Uuml" => 'Ü',
        "szlig" => 'ß',
        _ => {
            let n = name.strip_prefix('#')?;
            let code = match n.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => n.parse().ok()?,
            };
            char::from_u32(code)?
        }
    };
    Some(c.to_string())
}

pub fn lines(html: &str) -> Vec<String> {
    let html = BLOCKS.replace_all(html, "");
    let html = BREAKS.replace_all(&html, "\n");
    let text = TAGS.replace_all(&html, "");
    let text = ENTITIES.replace_all(&text, |c: &regex::Captures| {
        entity(&c[1]).unwrap_or_else(|| c[0].to_string())
    });
    text.lines()
        .map(|l| {
            l.split(|c: char| {
                c.is_whitespace() || matches!(c, '\u{200b}'..='\u{200d}' | '\u{feff}' | '\u{ad}')
            })
            .filter(|w| !w.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
        })
        .filter(|l| !l.is_empty())
        .collect()
}

pub fn money(text: &str) -> Option<Money> {
    let c = MONEY.captures(text)?;
    Some(Money {
        cents: parse_decimal(&c[1], 2, Some(','))?,
        currency: c[2].to_string(),
    })
}

fn date_in(text: &str) -> Option<NaiveDate> {
    if let Some(c) = NUMERIC_DATE.captures(text) {
        return NaiveDate::from_ymd_opt(c[3].parse().ok()?, c[2].parse().ok()?, c[1].parse().ok()?);
    }
    let folded = fold(text);
    let c = WORD_DATE.captures(&folded)?;
    let month = MONTHS.iter().position(|m| fold(m) == c[2])? as u32 + 1;
    NaiveDate::from_ymd_opt(c[3].parse().ok()?, month, c[1].parse().ok()?)
}

fn label(line: &str) -> &str {
    line.trim_end_matches(':').trim()
}

fn after<'a>(lines: &'a [String], labels: &[&str]) -> Option<&'a str> {
    lines
        .iter()
        .position(|l| labels.contains(&label(l)))
        .and_then(|i| lines.get(i + 1))
        .map(String::as_str)
}

fn money_after(lines: &[String], labels: &[&str]) -> Option<Money> {
    let i = lines.iter().position(|l| labels.contains(&label(l)))?;
    lines[i + 1..].iter().take(3).find_map(|l| money(l))
}

fn code(lines: &[String]) -> Option<String> {
    lines.iter().enumerate().find_map(|(i, l)| {
        let rest = l.strip_prefix("Transaktionscode")?;
        let text = if label(rest).is_empty() {
            lines.get(i + 1)?.as_str()
        } else {
            rest
        };
        CODE.captures(text).map(|c| c[1].to_string())
    })
}

fn is_balance(text: &str) -> bool {
    text.contains("PayPal-Guthaben") || text.contains("PayPal-Konto")
}

fn looks_like_source(text: &str) -> bool {
    is_balance(text)
        || [
            "••",
            "x-",
            "Girokonto",
            "Konto",
            "Karte",
            "Visa",
            "Mastercard",
            "Bank",
            "Sparkasse",
        ]
        .iter()
        .any(|w| text.contains(w))
}

fn sources(lines: &[String], start: usize) -> Vec<(String, Money)> {
    let mut found = Vec::new();
    let mut text: Vec<&str> = Vec::new();
    for l in lines[start..].iter().take(8) {
        match money(l) {
            Some(m) => {
                let joined = text.join(" ");
                if !found.is_empty() && !looks_like_source(&joined) {
                    break;
                }
                found.push((joined, m));
                text.clear();
                if found.len() == 2 {
                    break;
                }
            }
            None if !found.is_empty() && !looks_like_source(l) => break,
            None => text.push(l),
        }
    }
    found
}

fn source_start(lines: &[String], labels: &[&str]) -> Option<usize> {
    lines
        .iter()
        .position(|l| {
            let l = label(l);
            labels.contains(&l) || l.ends_with(" bezahlt mit")
        })
        .map(|i| i + 1)
}

fn party(name: &str) -> Option<String> {
    let name = CONTACT.replace(name.trim(), "");
    let name = name.trim_end_matches("...").trim_end_matches('…').trim();
    (!name.is_empty()).then(|| name.to_string())
}

fn header_section(raw: &[u8]) -> String {
    let end = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .or_else(|| raw.windows(2).position(|w| w == b"\n\n"))
        .unwrap_or(raw.len());
    String::from_utf8_lossy(&raw[..end]).replace("\r\n", "\n")
}

fn first_header(raw: &[u8], name: &str) -> Option<String> {
    let headers = header_section(raw);
    let mut lines = headers.split('\n');
    let wanted = format!("{}:", name.to_ascii_lowercase());
    while let Some(line) = lines.next() {
        if !line.to_ascii_lowercase().starts_with(&wanted) {
            continue;
        }
        let mut value = line[wanted.len()..].to_string();
        for more in lines.by_ref() {
            if !more.starts_with([' ', '\t']) {
                break;
            }
            value.push(' ');
            value.push_str(more.trim());
        }
        return Some(value);
    }
    None
}

fn paypal_domain(domain: &str) -> bool {
    let domain = domain.trim().trim_end_matches('.').to_ascii_lowercase();
    DOMAINS
        .iter()
        .any(|d| domain == *d || domain.ends_with(&format!(".{d}")))
}

pub fn verified(raw: &[u8]) -> bool {
    let Some(results) = first_header(raw, "Authentication-Results") else {
        return false;
    };
    results.to_ascii_lowercase().split(';').any(|clause| {
        let clause = clause.trim();
        let passed = clause.starts_with("dkim=pass") || clause.starts_with("dmarc=pass");
        passed
            && clause.split_whitespace().any(|token| {
                ["header.i=@", "header.d=", "header.from="]
                    .iter()
                    .find_map(|p| token.strip_prefix(p))
                    .is_some_and(paypal_domain)
            })
    })
}

fn sender(message: &mail_parser::Message) -> Option<String> {
    let address = message.from()?.first()?.address()?;
    Some(address.rsplit_once('@')?.1.to_string())
}

fn header_date(message: &mail_parser::Message) -> Option<NaiveDate> {
    let at = DateTime::from_timestamp(message.date()?.to_timestamp(), 0)?;
    Some(at.with_timezone(&Local).date_naive())
}

pub fn read(raw: &[u8]) -> Read {
    let Some(message) = MessageParser::default().parse(raw) else {
        return Read::Other;
    };
    if !sender(&message).is_some_and(|d| paypal_domain(&d)) {
        return Read::Other;
    }
    let Some(html) = message.body_html(0) else {
        return Read::Other;
    };
    let lines = lines(&html);
    let subject = message.subject().unwrap_or_default();
    let Some(mut mail) = parse(&lines, subject) else {
        return Read::Other;
    };
    if !verified(raw) {
        return Read::Unverified;
    }
    if mail.date == NaiveDate::MIN {
        match header_date(&message) {
            Some(d) => mail.date = d,
            None => return Read::Other,
        }
    }
    Read::Mail(mail)
}

fn outgoing(
    lines: &[String],
    kind: Kind,
    who: Option<String>,
    headline: Option<Money>,
) -> Option<Mail> {
    let found = source_start(
        lines,
        &[
            "Zahlungsquelle",
            "Gezahlt mit",
            "Autorisiert mit",
            "Zahlung mit",
        ],
    )
    .map(|i| sources(lines, i))
    .unwrap_or_default();
    let known = found.iter().all(|(text, _)| !text.contains('@'));
    let bank: Vec<&(String, Money)> = found
        .iter()
        .filter(|(text, m)| known && !is_balance(text) && m.currency == "EUR")
        .collect();
    let paid: i64 = found
        .iter()
        .filter(|(_, m)| m.currency == "EUR")
        .map(|(_, m)| m.cents)
        .sum();
    let amount = match headline {
        Some(m) if m.currency == "EUR" => m,
        _ if paid > 0 => Money {
            cents: paid,
            currency: "EUR".into(),
        },
        Some(m) => m,
        None => return None,
    };
    Some(Mail {
        kind,
        date: NaiveDate::MIN,
        code: None,
        counterparty: who,
        bank_cents: bank
            .iter()
            .map(|(_, m)| m.cents)
            .sum::<i64>()
            .min(amount.cents),
        bank: bank
            .first()
            .map(|(text, _)| text.clone())
            .filter(|t| !t.is_empty()),
        amount,
    })
}

fn refund(lines: &[String], who: Option<String>, amount: Money, section: &[&str]) -> Mail {
    let parts = lines
        .iter()
        .position(|l| section.contains(&label(l)))
        .map(|i| sources(lines, i + 1))
        .unwrap_or_default();
    let bank: Vec<&(String, Money)> = parts.iter().filter(|(text, _)| !is_balance(text)).collect();
    Mail {
        kind: Kind::Refund,
        date: NaiveDate::MIN,
        code: None,
        counterparty: who,
        bank_cents: bank
            .iter()
            .map(|(_, m)| m.cents)
            .sum::<i64>()
            .min(amount.cents),
        bank: bank
            .first()
            .map(|(text, _)| text.clone())
            .filter(|t| !t.is_empty()),
        amount,
    }
}

pub fn parse(lines: &[String], subject: &str) -> Option<Mail> {
    let mut mail = lines.iter().enumerate().find_map(|(i, l)| {
        if let Some(c) = SENT.captures(l) {
            return outgoing(lines, Kind::Payment, party(&c[2]), money(&c[1]));
        }
        if let Some(c) = REFUNDING.captures(l) {
            return Some(refund(
                lines,
                party(&c[2]),
                money(&c[1])?,
                &["Rückzahlung an"],
            ));
        }
        if let Some(c) = GOT.captures(l) {
            let amount = money(&c[2])?;
            if c[2].contains("ückzahlung") || l.ends_with("zurückgezahlt") {
                return Some(refund(
                    lines,
                    party(&c[1]),
                    amount,
                    &["Rückzahlungsdetails"],
                ));
            }
            return Some(Mail {
                kind: Kind::Received,
                date: NaiveDate::MIN,
                code: None,
                counterparty: party(&c[1]),
                amount,
                bank_cents: 0,
                bank: None,
            });
        }
        if l.ends_with("auf Ihr Bankkonto abbuchen:") || l.ends_with("auf dein Bankkonto abbuchen:")
        {
            let amount = lines[i + 1..].iter().take(3).find_map(|l| money(l))?;
            return Some(Mail {
                kind: Kind::Payout,
                date: NaiveDate::MIN,
                code: None,
                counterparty: None,
                bank_cents: amount.cents,
                bank: after(lines, &["Bankkonto"]).map(str::to_string),
                amount,
            });
        }
        None
    });
    if mail.is_none() {
        let who = after(lines, &["Zahlung an"]).and_then(party)?;
        let total = money_after(
            lines,
            &[
                "Sie zahlen",
                "Gesamtbetrag dieser Transaktion",
                "Gesamtbetrag des Einkaufs",
                "Gesamtbetrag",
            ],
        );
        let kind = if subject.contains("Zahlung autorisiert") {
            Kind::Authorization
        } else {
            Kind::Payment
        };
        mail = outgoing(lines, kind, Some(who), total);
    }
    let mut mail = mail?;
    if mail.amount.cents <= 0 {
        return None;
    }
    mail.code = code(lines);
    if let Some(d) = after(lines, &["Transaktionsdatum", "Datum", "Date"]).and_then(date_in) {
        mail.date = d;
    }
    Some(mail)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_with_umlauts_in_the_month_parse() {
        assert_eq!(date_in("3. März 2026"), NaiveDate::from_ymd_opt(2026, 3, 3));
    }
    use crate::paypal::tests::{eml, PASS};

    fn day(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    fn eur(cents: i64) -> Money {
        Money {
            cents,
            currency: "EUR".into(),
        }
    }

    fn read_mail(subject: &str, body: &[&str]) -> Mail {
        match read(&eml(subject, PASS, body)) {
            Read::Mail(m) => m,
            other => panic!("not read: {other:?}"),
        }
    }

    #[test]
    fn html_becomes_clean_lines() {
        let html = "<html><head><title>x</title></head><body><!-- [if mso]>hidden<![endif] --><style>p{}</style>\
            <p>Sie&nbsp;haben <b>8,66&nbsp;&euro; EUR</b> an Kiosk &amp; Co\u{200c} autorisiert.</p><br/><td>&#x27;Ende&#39;</td></body></html>";
        assert_eq!(
            lines(html),
            vec![
                "Sie haben 8,66 € EUR an Kiosk & Co autorisiert.".to_string(),
                "'Ende'".to_string()
            ]
        );
    }

    #[test]
    fn amounts_carry_their_currency() {
        assert_eq!(money("8,66 € EUR"), Some(eur(866)));
        assert_eq!(money("€28,40 EUR"), Some(eur(2840)));
        assert_eq!(
            money("5.488,71 Kč CZK"),
            Some(Money {
                cents: 548871,
                currency: "CZK".into()
            })
        );
        assert_eq!(money("PayPal-Wechselkurs: 1,0000 EUR = 23,3137 CZK"), None);
        assert_eq!(money("1234,56 EUR"), None);
        assert_eq!(money("1.234,56 € EUR"), Some(eur(123456)));
    }

    #[test]
    fn a_shop_receipt_paid_from_the_bank() {
        let m = read_mail(
            "Beleg von Kiosk Morgenrot      für Ihren Einkauf über 8,66 € EUR",
            &[
                "Kim Muster, Beleg für Ihren Einkauf am 3. Dezember 2026.",
                "Sie haben eine Zahlung über 8,66 € EUR an Kiosk Morgenrot autorisiert.",
                "Transaktionscode",
                "1CU03801L6136202V",
                "Transaktionsdatum",
                "3. Dezember 2026",
                "Zahlungsquelle:",
                "Beispielbank Nord x-1234",
                "8,66 € EUR",
                "Von PayPal erhobene Gebühren und Steuern",
                "0,00 € EUR",
            ],
        );
        assert_eq!(m.kind, Kind::Payment);
        assert_eq!(m.date, day("2026-12-03"));
        assert_eq!(m.code.as_deref(), Some("1CU03801L6136202V"));
        assert_eq!(m.counterparty.as_deref(), Some("Kiosk Morgenrot"));
        assert_eq!((m.amount.clone(), m.bank_cents), (eur(866), 866));
    }

    #[test]
    fn a_payment_from_the_balance_needs_no_top_up() {
        let m = read_mail(
            "Beleg von Imbiss Beispiel für Ihren Einkauf über 7,09 € EUR",
            &[
                "Sie haben eine Zahlung über 7,09 € EUR an Imbiss Beispiel 4711 autorisiert.",
                "Zahlungsquelle:",
                "PayPal-Guthaben",
                "7,09 € EUR",
            ],
        );
        assert_eq!((m.amount.cents, m.bank_cents), (709, 0));
        assert_eq!(m.date, day("2026-11-18"), "the mail date in local time");
    }

    #[test]
    fn a_payment_in_another_currency_counts_in_euros() {
        let m = read_mail(
            "Beleg für Ihre Zahlung an Hotel Beispiel BV",
            &[
                "Sie haben 5.488,71 Kč CZK an Hotel Beispiel BV gezahlt",
                "Transaktionsdatum",
                "07.12.2026",
                "Gesamtbetrag",
                "5.488,71 Kč CZK",
                "Hotel Beispiel BV bezahlt mit",
                "Beispielbank Nord",
                "Girokonto ••1234",
                "235,43 € EUR",
                "PayPal-Wechselkurs: 1,0000 EUR = 23,3137 CZK",
                "Transaktionscode: 2J3757159D2513742",
            ],
        );
        assert_eq!((m.amount.clone(), m.bank_cents), (eur(23543), 23543));
        assert_eq!(
            m.bank.as_deref(),
            Some("Beispielbank Nord Girokonto ••1234")
        );
    }

    #[test]
    fn a_shortened_shop_name_and_its_contact_are_dropped() {
        let m = read_mail(
            "Ihre Zahlung an Kino Beispiel GmbH wurde verarbeitet",
            &[
                "Sie haben eine Zahlung über €28,40 EUR am 10. November 2026 18:13:31 MEZ an Kino Beispiel GmbH (service@kino...) gesendet.",
                "Datum:",
                "10. November 2026 18:13:31 MEZ",
                "Transaktionscode:",
                "3CK66134947020714",
                "Zahlung mit:",
                "kim@example.org",
            ],
        );
        assert_eq!(m.counterparty.as_deref(), Some("Kino Beispiel GmbH"));
        assert_eq!((m.amount.cents, m.bank_cents), (2840, 0));
        assert_eq!(m.date, day("2026-11-10"));
        let short = read_mail(
            "Beleg für Ihre Zahlung an Automaten Beispiel Lo...",
            &["Sie haben 2,40 € EUR an Automaten Beispiel Lo... gezahlt"],
        );
        assert_eq!(short.counterparty.as_deref(), Some("Automaten Beispiel Lo"));
    }

    #[test]
    fn money_from_and_to_people() {
        let sent = read_mail(
            "Du hast eine Zahlung gesendet",
            &[
                "Du hast 43,60 € EUR an Erika Muster gesendet",
                "Transaktionscode",
                "690727714M069833M",
                "Transaktionsdatum",
                "15. Dezember 2026",
                "Gezahlt mit:",
                "Beispielbank Nord",
                "43,60 € EUR",
                "Von dir bezahlt",
                "43,60 € EUR",
            ],
        );
        assert_eq!((sent.kind, sent.bank_cents), (Kind::Payment, 4360));
        assert_eq!(sent.counterparty.as_deref(), Some("Erika Muster"));
        let got = read_mail(
            "Du hast eine Zahlung erhalten",
            &[
                "Kim Muster, Du hast 15,44 € EUR erhalten",
                "Max Beispiel hat dir 15,44 € EUR gesendet",
                "Transaktionsdatum",
                "8. Dezember 2026",
            ],
        );
        assert_eq!(got.kind, Kind::Received);
        assert_eq!(got.counterparty.as_deref(), Some("Max Beispiel"));
        assert_eq!(got.amount, eur(1544));
    }

    #[test]
    fn a_receipt_without_a_headline_and_its_authorization() {
        let body = [
            "Zahlung von",
            "Kim Muster",
            "Zahlung an",
            "Pizzeria Sonne",
            "Transaktionscode",
            "52K34912BV7152112",
            "Date",
            "17. November 2026",
            "Gesamtbetrag dieser Transaktion:",
            "50,99 € EUR",
            "Zahlungsquelle:",
            "Beispielbank Nord x-1234",
            "Zahlung an Empfänger",
            "50,99 € EUR",
        ];
        let receipt = read_mail("Beleg für Ihre PayPal-Zahlung", &body);
        assert_eq!(receipt.kind, Kind::Payment);
        assert_eq!((receipt.amount.cents, receipt.bank_cents), (5099, 5099));
        let auth = read_mail("Sie haben eine Zahlung autorisiert", &body);
        assert_eq!(auth.kind, Kind::Authorization);
    }

    #[test]
    fn refunds_split_between_balance_and_bank() {
        let split = read_mail(
            "Die Rückzahlung von Modehaus Beispiel ist unterwegs",
            &[
                "1,94 € EUR wurden Ihrem PayPal-Konto gutgeschrieben.",
                "Deine Rückzahlung über 28,78 € EUR von Modehaus Beispiel wurde veranlasst",
                "Rückzahlung an",
                "PayPal-Guthaben",
                "1,94 € EUR",
                "Beispielbank Nord ••1234",
                "26,84 € EUR",
                "Sie haben ursprünglich am 28. Juli 2026 95,95 € EUR an Modehaus Beispiel bezahlt. Beleg anzeigen",
            ],
        );
        assert_eq!(split.kind, Kind::Refund);
        assert_eq!((split.amount.cents, split.bank_cents), (2878, 2684));
        assert_eq!(split.counterparty.as_deref(), Some("Modehaus Beispiel"));
        let balance = read_mail(
            "Sie haben eine Rückzahlung von Modehaus Beispiel erhalten",
            &[
                "Modehaus Beispiel hat Ihnen eine Teilrückzahlung in Höhe von 67,17 € EUR gesendet.",
                "Transaktionscode",
                "9A8074099E0379444",
                "Transaktionsdatum",
                "29. Oktober 2026 21:03:44 CET",
                "Rückzahlungsdetails",
                "Rückzahlung auf PayPal-Konto.",
                "67,17 € EUR",
            ],
        );
        assert_eq!(
            (balance.kind, balance.amount.cents, balance.bank_cents),
            (Kind::Refund, 6717, 0)
        );
        assert_eq!(balance.date, day("2026-10-29"));
    }

    #[test]
    fn a_payout_to_the_bank() {
        let m = read_mail(
            "Wir haben den gewünschten Betrag auf Ihr Bankkonto überwiesen",
            &[
                "Sie möchten den folgenden Betrag von Ihrem PayPal-Konto auf Ihr Bankkonto abbuchen:",
                "Angeforderter Abbuchungsbetrag",
                "15,44 € EUR",
                "Bankkonto",
                "Beispielbank, x-1234",
                "Transaktionscode",
                "12W48877LF675220G",
            ],
        );
        assert_eq!(
            (m.kind, m.amount.cents, m.bank_cents),
            (Kind::Payout, 1544, 1544)
        );
        assert_eq!(m.bank.as_deref(), Some("Beispielbank, x-1234"));
        assert_eq!(m.counterparty, None);
    }

    #[test]
    fn notices_without_money_are_left_alone() {
        for (subject, body) in [
            ("Login mit neuem Gerät", vec!["Neues Gerät erkannt"]),
            (
                "Bestätigung: SEPA-Lastschriftmandat akzeptiert",
                vec!["Bankkonto: X-1234"],
            ),
        ] {
            assert_eq!(read(&eml(subject, PASS, &body)), Read::Other);
        }
    }

    #[test]
    fn only_signed_mails_from_paypal_count() {
        let body = ["Sie haben 10,00 € EUR an Kiosk Morgenrot gezahlt"];
        let fake_from = String::from_utf8(eml("Zahlung", PASS, &body))
            .unwrap()
            .replace("service@paypal.de", "service@paypal.example");
        assert_eq!(read(fake_from.as_bytes()), Read::Other);
        assert_eq!(
            read(&eml(
                "Zahlung",
                "mx.example.net; dkim=pass header.i=@example.com",
                &body
            )),
            Read::Unverified
        );
        let below = format!(
            "Authentication-Results: mx.example.net; dkim=fail header.i=@paypal.de\r\n{}",
            String::from_utf8(eml("Zahlung", PASS, &body)).unwrap()
        );
        assert_eq!(
            read(below.as_bytes()),
            Read::Unverified,
            "only the topmost result counts"
        );
        assert!(verified(
            b"Authentication-Results: mx.google.com;\r\n       dkim=pass header.i=@paypal.de header.s=pp;\r\n       dmarc=pass (p=REJECT) header.from=paypal.de\r\n\r\n"
        ));
        assert!(matches!(
            read(&eml(
                "Zahlung",
                "mx.example.net; dmarc=pass header.from=mail.paypal.com",
                &body
            )),
            Read::Mail(_)
        ));
    }

    #[test]
    fn quoted_printable_mails_are_decoded() {
        let raw = "Authentication-Results: mx.example.net; dkim=pass header.d=paypal.de\r\n\
From: \"service@paypal.de\" <service@paypal.de>\r\n\
Subject: =?UTF-8?Q?Beleg_f=C3=BCr_Ihre_Zahlung?=\r\n\
Date: Thu, 03 Dec 2026 08:23:11 -0800\r\n\
MIME-Version: 1.0\r\n\
Content-Type: text/html; charset=\"UTF-8\"\r\n\
Content-Transfer-Encoding: quoted-printable\r\n\r\n\
<table><tr><td>Sie haben 12,50 =E2=82=AC EUR an B=C3=A4ckerei Beis=\r\n\
piel gezahlt</td></tr></table>\r\n";
        let Read::Mail(m) = read(raw.as_bytes()) else {
            panic!("not read");
        };
        assert_eq!(m.counterparty.as_deref(), Some("Bäckerei Beispiel"));
        assert_eq!(m.amount, eur(1250));
        assert_eq!(m.date, day("2026-12-03"));
    }

    #[test]
    #[ignore]
    fn reads_sample_mails() {
        let Ok(dir) = std::env::var("PAYPAL_SAMPLES") else {
            return;
        };
        let mut paths: Vec<_> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.extension().is_some_and(|e| e == "eml"))
            .collect();
        paths.sort();
        let mut mails = Vec::new();
        for p in paths {
            let r = read(&std::fs::read(&p).unwrap());
            println!("{:?}\n    {r:?}", p.file_name().unwrap());
            if let Read::Mail(m) = r {
                mails.push(m);
            }
        }
        for b in crate::paypal::bookings(mails, crate::util::today()) {
            println!(
                "{} {:>9} {:<40} {}",
                b.date,
                b.amount_cents,
                b.counterparty.unwrap_or_default(),
                b.purpose.unwrap_or_default()
            );
        }
    }
}
