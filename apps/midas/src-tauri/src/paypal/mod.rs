mod imap;
mod mail;

use std::collections::HashSet;
use std::sync::Mutex;

use chrono::{Duration, NaiveDate};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::bank::{store_as, Booking};
use crate::db::AppState;
use crate::error::{msg, AppError, AppResult};
use crate::i18n::tr;
use crate::util::{fold, new_id, now_ts, parse_date, today};
use imap::Server;
use mail::{Kind, Mail, Read};

pub(crate) const SOURCE: &str = "paypal";
const PORT: u16 = 993;
const FOLDER: &str = "INBOX";
const FIRST_DAYS: i64 = 90;
const OVERLAP_DAYS: i64 = 14;
const PAIR_DAYS: i64 = 7;
const TOP_UP: &str = "Bankgutschrift auf PayPal-Konto";
const REFUND_TO_BANK: &str = "Rückzahlung auf Bankkonto";
const PAYOUT: &str = "Abbuchung auf Bankkonto";

static RUNNING: Mutex<()> = Mutex::new(());

fn secret(id: &str) -> String {
    format!("paypal-imap-{id}")
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PaypalInfo {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub folder: String,
    pub account_id: Option<String>,
    pub has_password: bool,
    pub synced_at: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PaypalInput {
    pub host: String,
    pub user: String,
    pub password: Option<String>,
    pub folder: Option<String>,
    pub account_id: String,
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct PaypalSync {
    pub account_id: String,
    pub imported: usize,
    pub duplicates: usize,
    pub other_currency: usize,
    pub unverified: usize,
    pub new_ids: Vec<String>,
}

struct Stored {
    id: String,
    host: String,
    port: u16,
    user: String,
    folder: String,
    account_id: Option<String>,
    synced_at: Option<String>,
    error: Option<String>,
}

impl Stored {
    fn server(&self) -> Server<'_> {
        Server {
            host: &self.host,
            port: self.port,
            user: &self.user,
            folder: &self.folder,
        }
    }
}

fn split_address(url: &str) -> (String, u16) {
    match url.rsplit_once(':') {
        Some((host, port)) => (host.to_string(), port.parse().unwrap_or(PORT)),
        None => (url.to_string(), PORT),
    }
}

fn stored(conn: &Connection) -> AppResult<Option<Stored>> {
    Ok(conn
        .query_row(
            "SELECT c.id, coalesce(c.url, ''), coalesce(c.user_id, ''), coalesce(c.folder, ''), c.last_sync_at, c.last_error,
                    (SELECT a.id FROM accounts a WHERE a.connection_id = c.id ORDER BY a.id LIMIT 1)
             FROM bank_connections c WHERE c.kind = 'paypal' ORDER BY c.created_at LIMIT 1",
            [],
            |r| {
                let (host, port) = split_address(&r.get::<_, String>(1)?);
                Ok(Stored {
                    id: r.get(0)?,
                    host,
                    port,
                    user: r.get(2)?,
                    folder: r.get(3)?,
                    synced_at: r.get(4)?,
                    error: r.get(5)?,
                    account_id: r.get(6)?,
                })
            },
        )
        .optional()?)
}

pub fn info(conn: &Connection) -> AppResult<Option<PaypalInfo>> {
    let Some(s) = stored(conn)? else {
        return Ok(None);
    };
    Ok(Some(PaypalInfo {
        has_password: crate::secrets::read(&secret(&s.id))?.is_some(),
        host: s.host,
        port: s.port,
        user: s.user,
        folder: s.folder,
        account_id: s.account_id,
        synced_at: s.synced_at,
        error: s.error,
    }))
}

struct Plan {
    id: Option<String>,
    host: String,
    port: u16,
    user: String,
    folder: String,
    account_id: String,
    password: String,
    changed: bool,
}

impl Plan {
    fn server(&self) -> Server<'_> {
        Server {
            host: &self.host,
            port: self.port,
            user: &self.user,
            folder: &self.folder,
        }
    }
}

fn address(raw: &str) -> AppResult<(String, u16)> {
    let raw = raw.trim().to_lowercase();
    let raw = raw.strip_prefix("imaps://").unwrap_or(&raw);
    let raw = raw.trim_end_matches('/');
    let (host, port) = match raw.rsplit_once(':') {
        Some((host, port)) => (host, port.parse::<u16>().ok().filter(|p| *p > 0)),
        None => (raw, Some(PORT)),
    };
    let valid = !host.is_empty()
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    let (true, Some(port)) = (valid, port) else {
        return Err(msg(tr!(
            "Enter the IMAP server, such as imap.gmail.com",
            "Gib den IMAP-Server ein, etwa imap.gmail.com"
        )));
    };
    Ok((host.to_string(), port))
}

fn plan(conn: &Connection, input: PaypalInput) -> AppResult<Plan> {
    let (host, port) = address(&input.host)?;
    let user = input.user.trim().to_string();
    if user.is_empty() {
        return Err(msg(tr!(
            "The user name is missing",
            "Der Benutzername fehlt"
        )));
    }
    let folder = input
        .folder
        .map(|f| f.trim().to_string())
        .filter(|f| !f.is_empty())
        .unwrap_or_else(|| FOLDER.to_string());
    let current = stored(conn)?;
    let own = current.as_ref().map(|c| c.id.clone());
    let account: Option<(Option<String>, bool)> = conn
        .query_row(
            "SELECT connection_id, EXISTS (SELECT 1 FROM account_sources s WHERE s.account_id = a.id)
             FROM accounts a WHERE a.id = ?1",
            params![input.account_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((linked, from_wealthfolio)) = account else {
        return Err(msg(tr!("Account not found", "Konto nicht gefunden")));
    };
    if from_wealthfolio || linked.is_some_and(|l| Some(l) != own) {
        return Err(msg(tr!(
            "This account is already filled by another sync",
            "Dieses Konto wird schon von einem anderen Abruf befüllt"
        )));
    }
    let same_login = current
        .as_ref()
        .is_some_and(|c| c.host == host && c.port == port && c.user == user);
    let password = match input.password.filter(|p| !p.trim().is_empty()) {
        Some(p) => p,
        None if same_login => own
            .as_deref()
            .map(|id| crate::secrets::read(&secret(id)))
            .transpose()?
            .flatten()
            .ok_or_else(|| msg(tr!("Enter the password", "Gib das Passwort ein")))?,
        None => return Err(msg(tr!("Enter the password", "Gib das Passwort ein"))),
    };
    let changed = !current.as_ref().is_some_and(|c| {
        same_login && c.folder == folder && c.account_id.as_deref() == Some(&input.account_id)
    });
    Ok(Plan {
        id: own,
        host,
        port,
        user,
        folder,
        account_id: input.account_id,
        password,
        changed,
    })
}

fn apply(conn: &Connection, plan: Plan) -> AppResult<Option<PaypalInfo>> {
    let tx = conn.unchecked_transaction()?;
    let url = format!("{}:{}", plan.host, plan.port);
    let id = match plan.id {
        Some(id) => {
            tx.execute(
                "UPDATE bank_connections SET url = ?2, user_id = ?3, folder = ?4,
                     last_sync_at = CASE WHEN ?5 THEN NULL ELSE last_sync_at END,
                     last_error = CASE WHEN ?5 THEN NULL ELSE last_error END
                 WHERE id = ?1",
                params![id, url, plan.user, plan.folder, plan.changed],
            )?;
            id
        }
        None => {
            let id = new_id();
            tx.execute(
                "INSERT INTO bank_connections (id, kind, name, url, user_id, folder, created_at)
                 VALUES (?1, 'paypal', 'PayPal', ?2, ?3, ?4, ?5)",
                params![id, url, plan.user, plan.folder, now_ts()],
            )?;
            id
        }
    };
    tx.execute(
        "UPDATE accounts SET connection_id = NULL WHERE connection_id = ?1",
        params![id],
    )?;
    tx.execute(
        "UPDATE accounts SET connection_id = ?2 WHERE id = ?1",
        params![plan.account_id, id],
    )?;
    tx.commit()?;
    crate::secrets::write(&secret(&id), &plan.password)?;
    info(conn)
}

pub fn disconnect(conn: &Connection) -> AppResult<()> {
    let Some(s) = stored(conn)? else {
        return Ok(());
    };
    crate::secrets::remove(&secret(&s.id))?;
    conn.execute(
        "UPDATE accounts SET connection_id = NULL WHERE connection_id = ?1",
        params![s.id],
    )?;
    conn.execute("DELETE FROM bank_connections WHERE id = ?1", params![s.id])?;
    Ok(())
}

fn since(synced_at: Option<&str>, today: NaiveDate) -> NaiveDate {
    synced_at
        .and_then(|s| parse_date(s.get(..10)?))
        .map(|d| d - Duration::days(OVERLAP_DAYS))
        .unwrap_or(today - Duration::days(FIRST_DAYS))
}

fn same_payee(a: &Mail, b: &Mail) -> bool {
    let key = |m: &Mail| fold(m.counterparty.as_deref().unwrap_or_default());
    key(a) == key(b)
}

pub fn bookings(mut mails: Vec<Mail>, today: NaiveDate) -> Vec<Booking> {
    let mut codes = HashSet::new();
    mails.retain(|m| {
        m.code
            .as_ref()
            .is_none_or(|c| codes.insert((format!("{:?}", m.kind), c.clone())))
    });
    let receipts: Vec<Mail> = mails
        .iter()
        .filter(|m| m.kind == Kind::Payment)
        .cloned()
        .collect();
    mails.retain(|m| {
        m.kind != Kind::Authorization
            || (today - m.date).num_days() > PAIR_DAYS
                && !receipts.iter().any(|r| {
                    r.amount == m.amount
                        && (r.date - m.date).num_days().abs() <= PAIR_DAYS
                        && same_payee(r, m)
                })
    });
    mails.sort_by_key(|m| m.date);
    mails.into_iter().flat_map(rows).collect()
}

fn rows(m: Mail) -> Vec<Booking> {
    let row = |cents: i64, counterparty: Option<String>, purpose: Option<String>| Booking {
        date: m.date,
        value_date: None,
        amount_cents: cents,
        currency: m.amount.currency.clone(),
        counterparty,
        iban: None,
        purpose,
        creditor: None,
        mandate: None,
        share_of: None,
    };
    let share = |cents: i64, purpose: String| Booking {
        share_of: m.code.clone(),
        ..row(cents, None, Some(purpose))
    };
    let code = m.code.as_ref().map(|c| format!("Transaktionscode {c}"));
    let to_bank = |text: &str| match &m.bank {
        Some(bank) => format!("{text} {bank}"),
        None => text.to_string(),
    };
    let cents = m.amount.cents;
    match m.kind {
        Kind::Payment | Kind::Authorization => {
            let mut out = vec![row(-cents, m.counterparty.clone(), code)];
            if m.bank_cents > 0 {
                out.push(share(m.bank_cents, TOP_UP.to_string()));
            }
            out
        }
        Kind::Received => vec![row(cents, m.counterparty.clone(), code)],
        Kind::Refund => {
            let mut out = vec![row(cents, m.counterparty.clone(), code)];
            if m.bank_cents > 0 {
                out.push(share(-m.bank_cents, to_bank(REFUND_TO_BANK)));
            }
            out
        }
        Kind::Payout => vec![row(-cents, None, Some(to_bank(PAYOUT)))],
    }
}

pub fn store_mails(
    conn: &Connection,
    account_id: &str,
    raw: &[Vec<u8>],
    today: NaiveDate,
) -> AppResult<PaypalSync> {
    let mut mails = Vec::new();
    let mut unverified = 0;
    for r in raw {
        match mail::read(r) {
            Read::Mail(m) => mails.push(m),
            Read::Unverified => unverified += 1,
            Read::Other => {}
        }
    }
    let result = store_as(conn, account_id, SOURCE, bookings(mails, today), None, true)?;
    Ok(PaypalSync {
        account_id: account_id.to_string(),
        imported: result.imported,
        duplicates: result.duplicates,
        other_currency: result.other_currency,
        unverified,
        new_ids: result.new_ids,
    })
}

fn run(state: &AppState) -> AppResult<PaypalSync> {
    let (s, password) = {
        let conn = state.conn()?;
        let s = stored(&conn)?.ok_or_else(|| {
            msg(tr!(
                "PayPal mail is not set up",
                "PayPal per Mail ist nicht eingerichtet"
            ))
        })?;
        let password = crate::secrets::read(&secret(&s.id))?
            .ok_or_else(|| msg(tr!("Enter the password", "Gib das Passwort ein")))?;
        (s, password)
    };
    let Some(account_id) = s.account_id.clone() else {
        return Err(msg(tr!(
            "Choose the PayPal account",
            "Wähle das PayPal-Konto"
        )));
    };
    let fetched = imap::fetch(
        &s.server(),
        &password,
        since(s.synced_at.as_deref(), today()),
    );
    let conn = state.conn()?;
    let result = fetched.and_then(|raw| store_mails(&conn, &account_id, &raw, today()));
    let finished = crate::bank::finish(
        &conn,
        &s.id,
        result.as_ref().err().map(|e| e.to_string()).as_deref(),
    );
    let synced = result?;
    finished?;
    Ok(synced)
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| AppError::Msg(e.to_string()))?
}

#[tauri::command]
pub fn paypal_info(app: AppHandle) -> AppResult<Option<PaypalInfo>> {
    info(&*app.state::<AppState>().conn()?)
}

#[tauri::command]
pub async fn save_paypal(app: AppHandle, input: PaypalInput) -> AppResult<Option<PaypalInfo>> {
    blocking(move || {
        let state = app.state::<AppState>();
        let plan = plan(&*state.conn()?, input)?;
        imap::check(&plan.server(), &plan.password)?;
        let conn = state.conn()?;
        apply(&conn, plan)
    })
    .await
}

#[tauri::command]
pub fn delete_paypal(app: AppHandle) -> AppResult<()> {
    disconnect(&*app.state::<AppState>().conn()?)
}

#[tauri::command]
pub async fn paypal_sync(app: AppHandle) -> AppResult<PaypalSync> {
    blocking(move || {
        let _running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
        run(&app.state::<AppState>())
    })
    .await
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::db::open_in_memory;
    use crate::transactions::tests::account;
    use crate::transactions::{list_transactions, TransactionFilter};

    pub fn eml(subject: &str, auth: &str, body: &[&str]) -> Vec<u8> {
        let rows: String = body
            .iter()
            .map(|l| format!("<tr><td>{l}</td></tr>\r\n"))
            .collect();
        format!(
            "Authentication-Results: {auth}\r\nFrom: PayPal <service@paypal.de>\r\nTo: kim@example.org\r\nSubject: {subject}\r\nDate: Tue, 17 Nov 2026 23:31:38 -0800\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=\"UTF-8\"\r\nContent-Transfer-Encoding: 8bit\r\n\r\n<html><head><style>td {{ color: red }}</style></head><body><table>\r\n{rows}</table></body></html>\r\n"
        )
        .into_bytes()
    }

    pub const PASS: &str = "mx.example.net; dkim=pass header.i=@paypal.de header.s=sel";

    fn day(date: &str) -> NaiveDate {
        parse_date(date).unwrap()
    }

    fn payment() -> Vec<u8> {
        eml(
            "Beleg für Ihre Zahlung an Beispiel Versand GmbH",
            PASS,
            &[
                "Sie haben 49,90 € EUR an Beispiel Versand GmbH gezahlt",
                "Transaktionsdatum",
                "05.11.2026",
                "Beispiel Versand GmbH bezahlt mit",
                "Beispielbank Nord",
                "Girokonto ••1234",
                "49,90 € EUR",
                "Transaktionscode: 1AB23456CD7890123",
            ],
        )
    }

    fn mail(kind: Kind, date: &str, cents: i64, who: &str, code: &str) -> Mail {
        Mail {
            kind,
            date: parse_date(date).unwrap(),
            code: (!code.is_empty()).then(|| code.to_string()),
            counterparty: Some(who.to_string()),
            amount: mail::Money {
                cents,
                currency: "EUR".into(),
            },
            bank_cents: 0,
            bank: None,
        }
    }

    fn amounts(rows: &[Booking]) -> Vec<(i64, Option<&str>)> {
        rows.iter()
            .map(|b| (b.amount_cents, b.counterparty.as_deref()))
            .collect()
    }

    #[test]
    fn a_payment_from_the_bank_is_booked_with_its_top_up() {
        let mut m = mail(
            Kind::Payment,
            "2026-11-05",
            4990,
            "Beispiel Versand GmbH",
            "1AB23456CD7890123",
        );
        m.bank_cents = 4990;
        let rows = bookings(vec![m], day("2026-12-31"));
        assert_eq!(
            amounts(&rows),
            vec![(-4990, Some("Beispiel Versand GmbH")), (4990, None)]
        );
        assert_eq!(
            rows[0].purpose.as_deref(),
            Some("Transaktionscode 1AB23456CD7890123")
        );
        assert_eq!(rows[1].purpose.as_deref(), Some(TOP_UP));
    }

    #[test]
    fn an_authorization_with_its_receipt_counts_once() {
        let auth = mail(
            Kind::Authorization,
            "2026-11-17",
            5099,
            "Pizzeria Sonne",
            "2AB23456CD7890123",
        );
        let receipt = mail(
            Kind::Payment,
            "2026-11-17",
            5099,
            "Pizzeria Sonne",
            "3AB23456CD7890123",
        );
        let alone = mail(
            Kind::Authorization,
            "2026-11-20",
            1200,
            "Kiosk Morgenrot",
            "4AB23456CD7890123",
        );
        let rows = bookings(vec![auth, receipt, alone], day("2026-12-31"));
        assert_eq!(
            amounts(&rows),
            vec![
                (-5099, Some("Pizzeria Sonne")),
                (-1200, Some("Kiosk Morgenrot"))
            ]
        );
    }

    #[test]
    fn equal_payments_with_their_own_codes_stay_apart() {
        let a = mail(
            Kind::Payment,
            "2026-12-07",
            240,
            "Automat Beispiel",
            "5AB23456CD7890123",
        );
        let b = mail(
            Kind::Payment,
            "2026-12-07",
            240,
            "Automat Beispiel",
            "6AB23456CD7890123",
        );
        let again = a.clone();
        assert_eq!(bookings(vec![a, b, again], day("2026-12-31")).len(), 2);
    }

    #[test]
    fn refunds_and_payouts_send_the_bank_share_out_again() {
        let mut refund = mail(Kind::Refund, "2026-10-24", 2878, "Modehaus Beispiel", "");
        refund.bank_cents = 2684;
        let mut payout = mail(Kind::Payout, "2026-12-08", 1544, "", "7AB23456CD7890123");
        payout.counterparty = None;
        payout.bank = Some("Beispielbank, x-1234".into());
        let rows = bookings(vec![refund, payout], day("2026-12-31"));
        assert_eq!(
            amounts(&rows),
            vec![
                (2878, Some("Modehaus Beispiel")),
                (-2684, None),
                (-1544, None)
            ]
        );
        assert_eq!(rows[1].purpose.as_deref(), Some(REFUND_TO_BANK));
        assert_eq!(
            rows[2].purpose.as_deref(),
            Some("Abbuchung auf Bankkonto Beispielbank, x-1234")
        );
    }

    #[test]
    fn the_first_sync_reaches_back_90_days_and_later_ones_two_weeks() {
        let today = parse_date("2026-12-16").unwrap();
        assert_eq!(since(None, today), parse_date("2026-09-17").unwrap());
        assert_eq!(
            since(Some("2026-12-10T08:00:00Z"), today),
            parse_date("2026-11-26").unwrap()
        );
    }

    #[test]
    fn mails_become_bookings_once_and_the_top_up_meets_the_bank() {
        let conn = open_in_memory();
        account(&conn, "paypal");
        account(&conn, "giro");
        conn.execute(
            "UPDATE accounts SET name = 'PayPal' WHERE id = 'paypal'",
            [],
        )
        .unwrap();
        crate::transactions::save_transaction(
            &conn,
            crate::transactions::tests::input(
                "giro",
                "2026-11-06",
                -4990,
                "PayPal Europe S.a.r.l. et Cie S.C.A",
            ),
        )
        .unwrap();
        let spoofed = eml(
            "Beleg für Ihre Zahlung an Beispiel Versand GmbH",
            "mx.example.net; dkim=fail header.i=@paypal.de",
            &["Sie haben 10,00 € EUR an Beispiel Versand GmbH gezahlt"],
        );
        let login = eml("Login mit neuem Gerät", PASS, &["Neues Gerät erkannt"]);
        let first = store_mails(
            &conn,
            "paypal",
            &[payment(), spoofed, login],
            day("2026-12-31"),
        )
        .unwrap();
        assert_eq!((first.imported, first.unverified), (2, 1));
        let second = store_mails(&conn, "paypal", &[payment()], day("2026-12-31")).unwrap();
        assert_eq!((second.imported, second.duplicates), (0, 2));
        let page = list_transactions(
            &conn,
            TransactionFilter {
                account_ids: vec!["paypal".into()],
                ..Default::default()
            },
        )
        .unwrap();
        let top_up = page.items.iter().find(|t| t.amount_cents == 4990).unwrap();
        assert!(
            top_up.transfer_peer_id.is_some(),
            "linked to the PayPal debit on the giro account"
        );
        let logged: String = conn
            .query_row("SELECT source FROM imports", [], |r| r.get(0))
            .unwrap();
        assert_eq!(logged, "paypal");
    }

    fn vending(date: &str, code: &str) -> Vec<u8> {
        eml(
            "Beleg für Ihre Zahlung an Automat Beispiel",
            PASS,
            &[
                "Sie haben 2,40 € EUR an Automat Beispiel gezahlt",
                "Transaktionsdatum",
                date,
                "Automat Beispiel bezahlt mit",
                "PayPal-Guthaben",
                "2,40 € EUR",
                &format!("Transaktionscode: {code}"),
            ],
        )
    }

    #[test]
    fn a_new_payment_of_the_same_amount_counts_even_when_the_old_mail_is_gone() {
        let conn = open_in_memory();
        account(&conn, "paypal");
        let first = store_mails(
            &conn,
            "paypal",
            &[vending("07.12.2026", "5AB23456CD7890123")],
            day("2026-12-31"),
        )
        .unwrap();
        assert_eq!(first.imported, 1);
        let second = store_mails(
            &conn,
            "paypal",
            &[vending("08.12.2026", "6AB23456CD7890123")],
            day("2026-12-31"),
        )
        .unwrap();
        assert_eq!((second.imported, second.duplicates), (1, 0));
        crate::transactions::save_transaction(
            &conn,
            crate::transactions::tests::input("paypal", "2026-12-10", -240, "Automat Beispiel"),
        )
        .unwrap();
        let third = store_mails(
            &conn,
            "paypal",
            &[vending("10.12.2026", "7AB23456CD7890123")],
            day("2026-12-31"),
        )
        .unwrap();
        assert_eq!(
            (third.imported, third.duplicates),
            (0, 1),
            "a booking entered by hand or from a CSV is the same payment"
        );
    }

    fn from_bank(code: &str) -> Vec<u8> {
        eml(
            "Beleg für Ihre Zahlung an Automat Beispiel",
            PASS,
            &[
                "Sie haben 2,40 € EUR an Automat Beispiel gezahlt",
                "Transaktionsdatum",
                "07.12.2026",
                "Automat Beispiel bezahlt mit",
                "Beispielbank x-1234",
                "2,40 € EUR",
                &format!("Transaktionscode: {code}"),
            ],
        )
    }

    #[test]
    fn a_second_top_up_counts_even_when_the_first_mail_is_gone() {
        let conn = open_in_memory();
        account(&conn, "paypal");
        let (a, b) = (
            from_bank("5AB23456CD7890123"),
            from_bank("6AB23456CD7890123"),
        );
        let sync = |raw: &[Vec<u8>]| {
            store_mails(&conn, "paypal", raw, day("2026-12-31"))
                .unwrap()
                .imported
        };
        assert_eq!(sync(std::slice::from_ref(&a)), 2);
        assert_eq!(sync(std::slice::from_ref(&b)), 2);
        assert_eq!(sync(&[a, b]), 0);
    }

    #[test]
    fn a_top_up_from_before_the_codes_is_not_booked_again() {
        let conn = open_in_memory();
        account(&conn, "paypal");
        let (a, b) = (
            from_bank("5AB23456CD7890123"),
            from_bank("6AB23456CD7890123"),
        );
        let mut m = mail(
            Kind::Payment,
            "2026-12-07",
            240,
            "Automat Beispiel",
            "5AB23456CD7890123",
        );
        m.bank_cents = 240;
        let mut old = bookings(vec![m], day("2026-12-31"));
        old[1].share_of = None;
        store_as(&conn, "paypal", SOURCE, old, None, true).unwrap();
        let sync = |raw: &[Vec<u8>]| {
            store_mails(&conn, "paypal", raw, day("2026-12-31"))
                .unwrap()
                .imported
        };
        assert_eq!(sync(std::slice::from_ref(&a)), 0);
        assert_eq!(sync(&[b.clone(), a.clone()]), 2);
        assert_eq!(sync(&[b, a]), 0);
    }

    fn input(account_id: &str, password: Option<&str>) -> PaypalInput {
        PaypalInput {
            host: " IMAPS://Mail.Example.org/ ".into(),
            user: "kim@example.org".into(),
            password: password.map(String::from),
            folder: None,
            account_id: account_id.into(),
        }
    }

    #[test]
    fn setting_up_stores_the_login_and_links_one_account() {
        let conn = open_in_memory();
        account(&conn, "paypal");
        account(&conn, "other");
        assert!(
            plan(&conn, input("paypal", None)).is_err(),
            "a new login needs the password"
        );
        assert!(plan(&conn, input("missing", Some("geheim"))).is_err());
        let saved = apply(&conn, plan(&conn, input("paypal", Some("geheim"))).unwrap())
            .unwrap()
            .unwrap();
        assert_eq!(
            (saved.host.as_str(), saved.port, saved.folder.as_str()),
            ("mail.example.org", 993, "INBOX")
        );
        assert_eq!(saved.account_id.as_deref(), Some("paypal"));
        assert!(saved.has_password);
        crate::bank::finish(&conn, &stored(&conn).unwrap().unwrap().id, None).unwrap();

        let kept = plan(&conn, input("paypal", None)).unwrap();
        assert_eq!(kept.password, "geheim");
        assert!(!kept.changed, "the same login keeps its last sync");
        let moved = apply(&conn, plan(&conn, input("other", None)).unwrap())
            .unwrap()
            .unwrap();
        assert_eq!(moved.account_id.as_deref(), Some("other"));
        assert_eq!(moved.synced_at, None, "another account starts over");

        let mut elsewhere = input("other", None);
        elsewhere.host = "imap.example.net".into();
        assert!(
            plan(&conn, elsewhere).is_err(),
            "the password stays with its server"
        );

        let id = stored(&conn).unwrap().unwrap().id;
        disconnect(&conn).unwrap();
        assert_eq!(info(&conn).unwrap(), None);
        assert_eq!(crate::secrets::read(&secret(&id)).unwrap(), None);
        let unlinked: Option<String> = conn
            .query_row(
                "SELECT connection_id FROM accounts WHERE id = 'other'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(unlinked, None);
    }

    #[test]
    fn an_account_filled_by_bank_sync_is_not_taken() {
        let conn = open_in_memory();
        account(&conn, "giro");
        conn.execute(
            "INSERT INTO bank_connections (id, kind, name, blz, user_id, created_at) VALUES ('bank', 'fints', 'Bank', '12345678', 'kunde', '')",
            [],
        )
        .unwrap();
        conn.execute(
            "UPDATE accounts SET connection_id = 'bank' WHERE id = 'giro'",
            [],
        )
        .unwrap();
        assert!(plan(&conn, input("giro", Some("geheim"))).is_err());
    }

    #[test]
    fn the_server_may_carry_its_port() {
        assert!(address("mail example org").is_err());
        assert!(address("").is_err());
        assert!(address("imap.example.org:abc").is_err());
        assert_eq!(
            address("imap.gmail.com").unwrap(),
            ("imap.gmail.com".into(), 993)
        );
        assert_eq!(
            address("mail.example.org:1993").unwrap(),
            ("mail.example.org".into(), 1993)
        );
    }

    #[test]
    fn a_fresh_authorization_waits_for_its_receipt() {
        let auth = || {
            mail(
                Kind::Authorization,
                "2026-11-17",
                5099,
                "Pizzeria Sonne",
                "2AB23456CD7890123",
            )
        };
        assert!(bookings(vec![auth()], day("2026-11-18")).is_empty());
        assert_eq!(bookings(vec![auth()], day("2026-11-25")).len(), 1);
    }
}
