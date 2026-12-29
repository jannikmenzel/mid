use std::net::{TcpStream, ToSocketAddrs};
use std::sync::Arc;
use std::time::Duration;

use chrono::NaiveDate;
use rustls::pki_types::ServerName;
use rustls::{ClientConfig, ClientConnection, RootCertStore, StreamOwned};

use crate::error::{msg, AppResult};
use crate::i18n::tr;

const TIMEOUT: Duration = Duration::from_secs(30);
const BATCH: usize = 25;
const MAX_MAILS: usize = 2000;
const MAX_BYTES: u32 = 1024 * 1024;
const SEARCH: &str =
    "OR OR OR FROM \"paypal.de\" FROM \"paypal.com\" FROM \"paypal.at\" FROM \"paypal.ch\"";

type Stream = StreamOwned<ClientConnection, TcpStream>;

pub struct Server<'a> {
    pub host: &'a str,
    pub port: u16,
    pub user: &'a str,
    pub folder: &'a str,
}

fn tls(host: &str, port: u16) -> AppResult<Stream> {
    let unreachable = || {
        msg(tr!(
            "Mail server {}:{} not reachable",
            "Mailserver {}:{} nicht erreichbar",
            host,
            port
        ))
    };
    let tcp = (host, port)
        .to_socket_addrs()
        .map_err(|_| unreachable())?
        .find_map(|address| TcpStream::connect_timeout(&address, TIMEOUT).ok())
        .ok_or_else(unreachable)?;
    tcp.set_read_timeout(Some(TIMEOUT))?;
    tcp.set_write_timeout(Some(TIMEOUT))?;
    let roots = RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    let config = ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let name = ServerName::try_from(host.to_string()).map_err(|_| unreachable())?;
    let conn = ClientConnection::new(Arc::new(config), name).map_err(|e| msg(e.to_string()))?;
    Ok(StreamOwned::new(conn, tcp))
}

fn imap_date(d: NaiveDate) -> String {
    d.format("%-d-%b-%Y").to_string()
}

fn uid_set(uids: &[u32]) -> String {
    uids.iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",")
}

fn failed(e: imap::Error) -> crate::error::AppError {
    match e {
        imap::Error::No(_) | imap::Error::Bad(_) => msg(tr!(
            "The mail server refused: {}",
            "Der Mailserver hat abgelehnt: {}",
            e
        )),
        _ => msg(tr!("Mail server error: {}", "Fehler am Mailserver: {}", e)),
    }
}

fn session(server: &Server, password: &str) -> AppResult<imap::Session<Stream>> {
    let mut client = imap::Client::new(tls(server.host, server.port)?);
    client.read_greeting().map_err(failed)?;
    client.login(server.user, password).map_err(|(e, _)| match e {
        imap::Error::No(_) => msg(tr!(
            "Login failed. Check the user name and password, Gmail needs an app password.",
            "Anmeldung fehlgeschlagen. Prüfe Benutzername und Passwort, Gmail braucht ein App-Passwort."
        )),
        e => failed(e),
    })
}

fn mailbox(name: &str) -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,";
    let mut out = String::new();
    let mut chars = name.chars().peekable();
    while let Some(&c) = chars.peek() {
        if (' '..='~').contains(&c) {
            out.push(c);
            if c == '&' {
                out.push('-');
            }
            chars.next();
            continue;
        }
        let (mut bits, mut held) = (0u32, 0);
        out.push('&');
        while let Some(c) = chars.next_if(|c| !(' '..='~').contains(c)) {
            for unit in c.encode_utf16(&mut [0; 2]) {
                bits = bits << 16 | u32::from(*unit);
                held += 16;
                while held >= 6 {
                    held -= 6;
                    out.push(ALPHABET[(bits >> held & 63) as usize] as char);
                }
                bits &= (1 << held) - 1;
            }
        }
        if held > 0 {
            out.push(ALPHABET[(bits << (6 - held) & 63) as usize] as char);
        }
        out.push('-');
    }
    out
}

pub fn check(server: &Server, password: &str) -> AppResult<()> {
    let mut session = session(server, password)?;
    let result = session
        .examine(mailbox(server.folder))
        .map(|_| ())
        .map_err(|_| {
            msg(tr!(
                "Folder {} not found",
                "Ordner {} nicht gefunden",
                server.folder
            ))
        });
    session.logout().ok();
    result
}

pub fn fetch(server: &Server, password: &str, since: NaiveDate) -> AppResult<Vec<Vec<u8>>> {
    let mut session = session(server, password)?;
    let result = (|| {
        session.examine(mailbox(server.folder)).map_err(failed)?;
        let mut uids: Vec<u32> = session
            .uid_search(format!("SINCE {} {SEARCH}", imap_date(since)))
            .map_err(failed)?
            .into_iter()
            .collect();
        uids.sort_unstable();
        let uids = &uids[uids.len().saturating_sub(MAX_MAILS)..];
        let mut small = Vec::with_capacity(uids.len());
        for chunk in uids.chunks(BATCH * 4) {
            let sizes = session
                .uid_fetch(uid_set(chunk), "RFC822.SIZE")
                .map_err(failed)?;
            small.extend(
                sizes
                    .iter()
                    .filter(|f| f.size.is_some_and(|s| s <= MAX_BYTES))
                    .filter_map(|f| f.uid),
            );
        }
        let mut mails = Vec::with_capacity(small.len());
        for chunk in small.chunks(BATCH) {
            let fetched = session
                .uid_fetch(uid_set(chunk), "BODY.PEEK[]")
                .map_err(failed)?;
            mails.extend(fetched.iter().filter_map(|f| f.body().map(<[u8]>::to_vec)));
        }
        Ok(mails)
    })();
    session.logout().ok();
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_dates_use_the_imap_format() {
        let d = NaiveDate::from_ymd_opt(2026, 3, 5).unwrap();
        assert_eq!(imap_date(d), "5-Mar-2026");
    }

    #[test]
    fn folder_names_are_sent_as_modified_utf7() {
        assert_eq!(mailbox("INBOX"), "INBOX");
        assert_eq!(mailbox("Einkäufe"), "Eink&AOQ-ufe");
        assert_eq!(mailbox("Kauf & Rat"), "Kauf &- Rat");
        assert_eq!(mailbox("台北"), "&U,BTFw-");
    }
}
