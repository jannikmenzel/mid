use std::io::Read;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;

use super::{Config, Fetched, Remote, MANIFEST};
use crate::error::{msg, AppError, AppResult};
use crate::tr;

const MAX_DOWNLOAD: u64 = 1 << 30;
const MAX_MANIFEST: u64 = 1 << 20;

pub struct WebDav {
    agent: ureq::Agent,
    base: String,
    auth: String,
}

impl WebDav {
    pub fn new(config: &Config) -> AppResult<Self> {
        let base = config.url.trim().trim_end_matches('/').to_string();
        check_url(&base)?;
        let token = STANDARD.encode(format!("{}:{}", config.user, config.password));
        Ok(Self {
            agent: ureq::AgentBuilder::new()
                .timeout_connect(Duration::from_secs(5))
                .timeout_read(Duration::from_secs(60))
                .timeout_write(Duration::from_secs(60))
                .build(),
            base,
            auth: format!("Basic {token}"),
        })
    }

    fn url(&self, name: &str) -> String {
        format!("{}/{}", self.base, name)
    }

    fn explain_upload(&self, failed: ureq::Error) -> AppError {
        let probe = self
            .agent
            .put(&self.url("sync-probe"))
            .set("Authorization", &self.auth)
            .send_bytes(&[]);
        match probe {
            Ok(_) => {
                let _ = self.delete("sync-probe");
                msg(tr!(
                    "The server closed the connection during the upload. It may not accept files of this size.",
                    "Der Server hat die Verbindung beim Hochladen getrennt. Vermutlich nimmt er Dateien dieser Größe nicht an."
                ))
            }
            Err(e @ ureq::Error::Status(..)) => http_error(e),
            Err(_) => http_error(failed),
        }
    }
}

pub(super) fn check_url(url: &str) -> AppResult<()> {
    if crate::util::safe_url(url) {
        return Ok(());
    }
    Err(msg(tr!(
        "Enter the folder address starting with https://. http:// only works inside the home network.",
        "Gib die Ordneradresse mit https:// ein. http:// geht nur im Heimnetz."
    )))
}

pub(super) fn folders(base: &str) -> Vec<String> {
    let Some(start) = base.find("://").map(|i| i + 3) else {
        return Vec::new();
    };
    let Some(root) = base[start..].find('/').map(|i| start + i) else {
        return Vec::new();
    };
    let mut path = base[..root].to_string();
    base[root..]
        .split('/')
        .filter(|s| !s.is_empty())
        .map(|segment| {
            path.push('/');
            path.push_str(segment);
            format!("{path}/")
        })
        .collect()
}

fn http_error(e: ureq::Error) -> AppError {
    match e {
        ureq::Error::Status(401, _) => msg(tr!(
            "The server rejected the user name or password",
            "Der Server hat Benutzername oder Passwort abgelehnt"
        )),
        ureq::Error::Status(403, _) => msg(tr!(
            "This user is not allowed to write to the sync folder",
            "Dieser Benutzer darf nicht in den Sync-Ordner schreiben"
        )),
        ureq::Error::Status(404 | 405 | 409, _) => msg(tr!(
            "The sync folder does not exist and could not be created. Check the folder address.",
            "Der Sync-Ordner existiert nicht und ließ sich nicht anlegen. Prüfe die Ordneradresse."
        )),
        ureq::Error::Status(413, _) => msg(tr!(
            "The server does not accept files of this size",
            "Der Server nimmt Dateien dieser Größe nicht an"
        )),
        ureq::Error::Status(code, _) => msg(tr!(
            "The server answered with error {code}",
            "Der Server hat mit Fehler {code} geantwortet"
        )),
        ureq::Error::Transport(t) => msg(tr!(
            "The server is not reachable: {t}",
            "Der Server ist nicht erreichbar: {t}"
        )),
    }
}

impl Remote for WebDav {
    fn prepare(&self) {
        for folder in folders(&self.base) {
            let _ = self
                .agent
                .request("MKCOL", &folder)
                .set("Authorization", &self.auth)
                .call();
        }
    }

    fn get(&self, name: &str) -> AppResult<Option<Fetched>> {
        match self
            .agent
            .get(&self.url(name))
            .set("Authorization", &self.auth)
            .call()
        {
            Ok(resp) => {
                let etag = resp
                    .header("ETag")
                    .filter(|e| !e.starts_with("W/"))
                    .map(String::from);
                let limit = if name == MANIFEST {
                    MAX_MANIFEST
                } else {
                    MAX_DOWNLOAD
                };
                let mut body = Vec::new();
                resp.into_reader().take(limit + 1).read_to_end(&mut body)?;
                if body.len() as u64 > limit {
                    return Err(msg(tr!(
                        "The file {name} in the sync folder is too large",
                        "Die Datei {name} im Sync-Ordner ist zu groß"
                    )));
                }
                Ok(Some(Fetched { body, etag }))
            }
            Err(ureq::Error::Status(404, _)) => Ok(None),
            Err(e) => Err(http_error(e)),
        }
    }

    fn put(&self, name: &str, body: &[u8], if_match: Option<&str>) -> AppResult<bool> {
        if body.len() as u64 > MAX_DOWNLOAD {
            return Err(msg(tr!(
                "The data is too large for the sync",
                "Die Daten sind zu groß für die Synchronisation"
            )));
        }
        let mut req = self
            .agent
            .put(&self.url(name))
            .set("Authorization", &self.auth)
            .set("Content-Type", "application/octet-stream");
        if let Some(tag) = if_match {
            req = req.set("If-Match", tag);
        }
        match req.send_bytes(body) {
            Ok(_) => Ok(true),
            Err(ureq::Error::Status(412, _)) => Ok(false),
            Err(e @ ureq::Error::Transport(_)) if !body.is_empty() => Err(self.explain_upload(e)),
            Err(e) => Err(http_error(e)),
        }
    }

    fn delete(&self, name: &str) -> AppResult<()> {
        match self
            .agent
            .delete(&self.url(name))
            .set("Authorization", &self.auth)
            .call()
        {
            Ok(_) | Err(ureq::Error::Status(404, _)) => Ok(()),
            Err(e) => Err(http_error(e)),
        }
    }
}
