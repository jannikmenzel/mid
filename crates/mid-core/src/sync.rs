use std::collections::BTreeSet;
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};
use std::time::Duration;

use base64::Engine;
use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub use crate::config::SyncFile;
use crate::config::{config, FileList, SyncKind, Untracked};
use crate::db::AppState;
use crate::error::{msg, AppError, AppResult};
use crate::records;
use crate::seal::{Seal, SealKey};
use crate::tr;
use crate::util::now_ts;

const MANIFEST: &str = "manifest.json";
const FILE_PREFIX: &str = "file-";
const CONFIG_FILE: &str = "sync.json";
const MAX_DOWNLOAD: u64 = 1 << 30;
const MAX_MANIFEST: u64 = 1 << 20;
const MERGE_ATTEMPTS: usize = 3;

type Prints = (String, Option<String>);

pub trait Local {
    fn snapshot_name(&self, version: u64, id: &str) -> String;
    fn fingerprint(&self) -> AppResult<String>;
    fn prints(&self) -> AppResult<Prints> {
        Ok((self.fingerprint()?, None))
    }
    fn export(&self) -> AppResult<Vec<u8>>;
    fn snapshot(&self, fingerprint: String) -> AppResult<(Vec<u8>, String)> {
        Ok((self.export()?, fingerprint))
    }
    fn import(&self, bytes: &[u8], expected: Option<&str>) -> AppResult<Option<Prints>>;
    fn merges(&self) -> bool {
        false
    }
    fn merge(&self, _bytes: &[u8]) -> AppResult<bool> {
        Ok(false)
    }
    fn files(&self) -> AppResult<Vec<SyncFile>> {
        Ok(Vec::new())
    }
    fn file(&self, _id: &str) -> Option<PathBuf> {
        None
    }
}

pub trait Remote {
    fn prepare(&self) {}
    fn get(&self, name: &str) -> AppResult<Option<Fetched>>;
    fn put(&self, name: &str, body: &[u8], if_match: Option<&str>) -> AppResult<bool>;
    fn delete(&self, name: &str) -> AppResult<()>;
    fn seal(&self) -> Option<Seal> {
        None
    }
    fn accepts(&self, _manifest: &Manifest) -> AppResult<()> {
        Ok(())
    }
}

pub struct Fetched {
    pub body: Vec<u8>,
    pub etag: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub version: u64,
    #[serde(default)]
    pub file: String,
    #[serde(default)]
    pub previous: Option<String>,
    pub sha256: String,
    pub fingerprint: String,
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seal: Option<Seal>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct State {
    pub version: u64,
    pub fingerprint: Option<String>,
    pub content: Option<String>,
    pub synced_at: Option<String>,
    #[serde(skip_serializing_if = "BTreeSet::is_empty")]
    pub files: BTreeSet<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Auto,
    KeepLocal,
    KeepRemote,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    UpToDate,
    Uploaded,
    Downloaded,
    Conflict,
}

enum Action {
    Upload,
    Download,
}

fn snapshot_of(local: &dyn Local, manifest: &Manifest) -> String {
    if manifest.file.is_empty() {
        local.snapshot_name(manifest.version, "")
    } else {
        manifest.file.clone()
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn adopt(state: &mut State, version: u64, fingerprint: String, content: Option<String>) {
    state.version = version;
    state.fingerprint = Some(fingerprint);
    state.content = content;
    state.synced_at = Some(now_ts());
}

fn check_names(manifest: &Manifest) -> AppResult<()> {
    let mut names = std::iter::once(&manifest.file).chain(&manifest.previous);
    let odd = |name: &String| {
        ["/", "\\", "..", "%", "?", "#"]
            .iter()
            .any(|part| name.contains(part))
    };
    if names.any(odd) {
        return Err(msg(tr!(
            "manifest.json in the sync folder contains an invalid file name",
            "Die manifest.json im Sync-Ordner enthält einen ungültigen Dateinamen"
        )));
    }
    Ok(())
}

fn read_manifest(remote: &dyn Remote) -> AppResult<(Option<Manifest>, Option<String>)> {
    match remote.get(MANIFEST)? {
        None => Ok((None, None)),
        Some(f) => {
            let manifest: Manifest = serde_json::from_slice(&f.body).map_err(|_| {
                msg(tr!(
                    "The sync folder contains an unreadable manifest.json",
                    "Der Sync-Ordner enthält eine unlesbare manifest.json"
                ))
            })?;
            check_names(&manifest)?;
            remote.accepts(&manifest)?;
            Ok((Some(manifest), f.etag))
        }
    }
}

pub fn sync(
    local: &dyn Local,
    remote: &dyn Remote,
    state: &mut State,
    mode: Mode,
) -> AppResult<Outcome> {
    if local.merges() {
        return sync_records(local, remote, state);
    }
    let (manifest, etag) = read_manifest(remote)?;
    let (fingerprint, content) = local.prints()?;
    let remote_version = manifest.as_ref().map_or(0, |m| m.version);

    if mode == Mode::Auto {
        if let Some(m) = manifest.as_ref().filter(|m| m.fingerprint == fingerprint) {
            adopt(state, m.version, fingerprint, content);
            return Ok(Outcome::UpToDate);
        }
    }

    let local_changed = state.fingerprint.as_deref() != Some(fingerprint.as_str());
    let remote_changed = manifest.is_some() && remote_version != state.version;
    let action = match (mode, &manifest) {
        (_, None) | (Mode::KeepLocal, _) => Action::Upload,
        (Mode::KeepRemote, Some(_)) => Action::Download,
        (Mode::Auto, Some(m)) => match (local_changed, remote_changed) {
            (false, false) => {
                state.content = content;
                state.synced_at = Some(now_ts());
                return Ok(Outcome::UpToDate);
            }
            (true, false) => Action::Upload,
            (false, true) => Action::Download,
            (true, true) => match without_untracked(&content, &state.content, &m.content) {
                Some(action) => action,
                None => return Ok(Outcome::Conflict),
            },
        },
    };

    match action {
        Action::Upload => upload(
            local,
            remote,
            state,
            (fingerprint, content),
            manifest.as_ref(),
            etag,
        ),
        Action::Download => {
            let manifest = manifest.ok_or_else(|| msg("missing manifest"))?;
            download(local, remote, state, mode, fingerprint, manifest)
        }
    }
}

fn without_untracked(
    local: &Option<String>,
    last: &Option<String>,
    remote: &Option<String>,
) -> Option<Action> {
    local.as_ref()?;
    if local == last || local == remote {
        Some(Action::Download)
    } else if remote.is_some() && remote == last {
        Some(Action::Upload)
    } else {
        None
    }
}

fn sync_records(local: &dyn Local, remote: &dyn Remote, state: &mut State) -> AppResult<Outcome> {
    let mut merged = false;
    let mut unsent = None;
    let done = |merged: bool, state: &mut State, unsent: Option<AppError>, otherwise| {
        let merged = merged | pull_files(local, remote, state)?;
        if let Some(error) = unsent {
            return Err(error);
        }
        Ok(if merged {
            Outcome::Downloaded
        } else {
            otherwise
        })
    };
    for _ in 0..MERGE_ATTEMPTS {
        let (manifest, etag) = read_manifest(remote)?;
        let folder = manifest.as_ref().and_then(|m| m.folder.clone());
        if folder.is_none() || folder != state.folder {
            state.files.clear();
            state.folder = folder;
        }
        if let Some(m) = &manifest {
            if local.fingerprint()? != m.fingerprint {
                merged |= local.merge(&fetch(local, remote, m)?)?;
                state.version = m.version;
                state.fingerprint = Some(m.fingerprint.clone());
            }
        }
        unsent = push_files(local, remote, state)?.or(unsent);
        let fingerprint = local.fingerprint()?;
        if let Some(m) = manifest.as_ref().filter(|m| m.fingerprint == fingerprint) {
            adopt(state, m.version, fingerprint, None);
            return done(merged, state, unsent, Outcome::UpToDate);
        }
        let outcome = upload(
            local,
            remote,
            state,
            (fingerprint, None),
            manifest.as_ref(),
            etag,
        )?;
        if outcome == Outcome::Uploaded {
            return done(merged, state, unsent, outcome);
        }
    }
    if merged {
        state.synced_at = Some(now_ts());
        return Ok(Outcome::Downloaded);
    }
    Err(msg(tr!(
        "The sync folder keeps changing. Please try again.",
        "Der Sync-Ordner ändert sich laufend. Bitte erneut versuchen."
    )))
}

fn remote_file(id: &str) -> Option<String> {
    let plain = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-';
    (!id.is_empty() && id.len() <= 64 && id.chars().all(plain))
        .then(|| format!("{FILE_PREFIX}{id}"))
}

fn push_files(
    local: &dyn Local,
    remote: &dyn Remote,
    state: &mut State,
) -> AppResult<Option<AppError>> {
    let mut prepared = false;
    let mut failed = None;
    let files = local.files()?;
    if !files.is_empty() && state.folder.is_none() {
        state.folder = Some(uuid::Uuid::new_v4().simple().to_string());
    }
    for file in files {
        let (Some(name), Some(path)) = (remote_file(&file.id), local.file(&file.id)) else {
            continue;
        };
        if state.files.contains(&file.id) || !path.is_file() {
            continue;
        }
        let body = std::fs::read(path)?;
        if sha256_hex(&body) != file.sha256 {
            continue;
        }
        if !prepared {
            remote.prepare();
            prepared = true;
        }
        match remote.put(&name, &body, None) {
            Ok(_) => {
                state.files.insert(file.id);
            }
            Err(error) => failed = Some(error),
        }
    }
    Ok(failed)
}

fn pull_files(local: &dyn Local, remote: &dyn Remote, state: &mut State) -> AppResult<bool> {
    let wanted = local.files()?;
    let mut arrived = false;
    for file in &wanted {
        let (Some(name), Some(path)) = (remote_file(&file.id), local.file(&file.id)) else {
            continue;
        };
        if path.is_file() {
            continue;
        }
        let Some(found) = remote.get(&name)? else {
            continue;
        };
        if sha256_hex(&found.body) != file.sha256 {
            continue;
        }
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let part = path.with_extension("part");
        std::fs::write(&part, &found.body)?;
        std::fs::rename(&part, &path)?;
        state.files.insert(file.id.clone());
        arrived = true;
    }
    let stale: Vec<String> = state
        .files
        .iter()
        .filter(|id| !wanted.iter().any(|f| &f.id == *id))
        .cloned()
        .collect();
    for id in stale {
        if let Some(name) = remote_file(&id) {
            remote.delete(&name)?;
        }
        if let Some(path) = local.file(&id) {
            let _ = std::fs::remove_file(path);
        }
        state.files.remove(&id);
    }
    Ok(arrived)
}

fn upload(
    local: &dyn Local,
    remote: &dyn Remote,
    state: &mut State,
    (fingerprint, content): (String, Option<String>),
    current: Option<&Manifest>,
    etag: Option<String>,
) -> AppResult<Outcome> {
    let remote_version = current.map_or(0, |m| m.version);
    let version = remote_version + 1;
    let (body, fingerprint) = local.snapshot(fingerprint)?;
    remote.prepare();
    let id = uuid::Uuid::new_v4().simple().to_string();
    let name = local.snapshot_name(version, &id[..12]);
    remote.put(&name, &body, None)?;
    let (latest, _) = read_manifest(remote)?;
    if latest.map_or(0, |m| m.version) != remote_version {
        let _ = remote.delete(&name);
        return Ok(Outcome::Conflict);
    }
    let manifest = Manifest {
        version,
        file: name.clone(),
        previous: current.map(|m| snapshot_of(local, m)),
        sha256: sha256_hex(&body),
        fingerprint: fingerprint.clone(),
        content: content.clone(),
        seal: remote.seal(),
        folder: state.folder.clone(),
        updated_at: now_ts(),
    };
    if !remote.put(MANIFEST, &serde_json::to_vec(&manifest)?, etag.as_deref())? {
        let _ = remote.delete(&name);
        return Ok(Outcome::Conflict);
    }
    if let Some(stale) = current.and_then(|m| m.previous.as_deref()) {
        let _ = remote.delete(stale);
    }
    adopt(state, version, fingerprint, content);
    Ok(Outcome::Uploaded)
}

fn fetch(local: &dyn Local, remote: &dyn Remote, manifest: &Manifest) -> AppResult<Vec<u8>> {
    let incomplete = || {
        msg(tr!(
            "The data in the sync folder is incomplete. Please try again.",
            "Die Daten im Sync-Ordner sind unvollständig. Bitte erneut versuchen."
        ))
    };
    let file = remote
        .get(&snapshot_of(local, manifest))?
        .ok_or_else(incomplete)?;
    if sha256_hex(&file.body) != manifest.sha256 {
        return Err(incomplete());
    }
    Ok(file.body)
}

fn download(
    local: &dyn Local,
    remote: &dyn Remote,
    state: &mut State,
    mode: Mode,
    fingerprint: String,
    manifest: Manifest,
) -> AppResult<Outcome> {
    let body = fetch(local, remote, &manifest)?;
    let expected = (mode == Mode::Auto).then_some(fingerprint.as_str());
    let Some((fingerprint, content)) = local.import(&body, expected)? else {
        return Ok(Outcome::Conflict);
    };
    adopt(state, manifest.version, fingerprint, content);
    Ok(Outcome::Downloaded)
}

pub fn fingerprint(conn: &Connection) -> AppResult<String> {
    hash_tables(conn, &all_tables(conn)?, &[])
}

fn database_prints(conn: &Connection, untracked: &[Untracked]) -> AppResult<(String, String)> {
    let tables = all_tables(conn)?;
    Ok((
        hash_tables(conn, &tables, &[])?,
        hash_tables(conn, &tables, untracked)?,
    ))
}

fn all_tables(conn: &Connection) -> AppResult<Vec<String>> {
    let tables: Vec<String> = conn
        .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(tables)
}

fn select_without(table: &str, columns: &[String], untracked: &[Untracked]) -> String {
    let mut skipped: Vec<&str> = Vec::new();
    let mut filter = String::new();
    for data in untracked {
        match data {
            Untracked::Rows(name, rows) if *name == table => {
                let word = if filter.is_empty() { "WHERE" } else { "AND" };
                filter.push_str(&format!(" {word} ({rows}) IS NOT TRUE"));
            }
            Untracked::Columns(name, columns) if *name == table => skipped.extend(*columns),
            _ => {}
        }
    }
    let list: Vec<String> = columns
        .iter()
        .map(|c| {
            if skipped.contains(&c.as_str()) {
                "NULL".to_string()
            } else {
                format!("\"{c}\"")
            }
        })
        .collect();
    format!("SELECT {} FROM \"{table}\"{filter}", list.join(", "))
}

fn hash_tables(conn: &Connection, tables: &[String], untracked: &[Untracked]) -> AppResult<String> {
    let mut hash = Sha256::new();
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    hash.update(version.to_le_bytes());
    for table in tables {
        let names: Vec<String> = conn
            .prepare("SELECT name FROM pragma_table_info(?1) ORDER BY cid")?
            .query_map([table], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        let columns = names.len();
        let order = (1..=columns)
            .map(|i| i.to_string())
            .collect::<Vec<_>>()
            .join(", ");
        hash.update(table.as_bytes());
        hash.update([0]);
        let mut stmt = conn.prepare(&format!(
            "{} ORDER BY {order}",
            select_without(table, &names, untracked)
        ))?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            for i in 0..columns {
                match row.get_ref(i)? {
                    ValueRef::Null => hash.update([0]),
                    ValueRef::Integer(v) => {
                        hash.update([1]);
                        hash.update(v.to_le_bytes());
                    }
                    ValueRef::Real(v) => {
                        hash.update([2]);
                        hash.update(v.to_bits().to_le_bytes());
                    }
                    ValueRef::Text(b) | ValueRef::Blob(b) => {
                        hash.update([3]);
                        hash.update((b.len() as u64).to_le_bytes());
                        hash.update(b);
                    }
                }
            }
        }
    }
    Ok(format!("{:x}", hash.finalize()))
}

pub struct WebDav {
    agent: ureq::Agent,
    base: String,
    auth: String,
}

impl WebDav {
    pub fn new(config: &Config) -> AppResult<Self> {
        let base = config.url.trim().trim_end_matches('/').to_string();
        check_url(&base)?;
        let token = base64::engine::general_purpose::STANDARD
            .encode(format!("{}:{}", config.user, config.password));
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

fn check_url(url: &str) -> AppResult<()> {
    if crate::util::safe_url(url) {
        return Ok(());
    }
    Err(msg(tr!(
        "Enter the folder address starting with https://. http:// only works inside the home network.",
        "Gib die Ordneradresse mit https:// ein. http:// geht nur im Heimnetz."
    )))
}

fn folders(base: &str) -> Vec<String> {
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

struct Sealed<R> {
    remote: R,
    key: SealKey,
}

fn other_passphrase() -> AppError {
    msg(tr!(
        "The sync folder uses another passphrase. Enter it in the sync settings.",
        "Der Sync-Ordner nutzt eine andere Passphrase. Gib sie in den Sync-Einstellungen ein."
    ))
}

fn unsealed() -> AppError {
    msg(tr!(
        "The sync folder contains unencrypted data. Choose an empty folder.",
        "Der Sync-Ordner enthält unverschlüsselte Daten. Wähle einen leeren Ordner."
    ))
}

impl<R: Remote> Remote for Sealed<R> {
    fn prepare(&self) {
        self.remote.prepare();
    }

    fn get(&self, name: &str) -> AppResult<Option<Fetched>> {
        let Some(found) = self.remote.get(name)? else {
            return Ok(None);
        };
        if name == MANIFEST {
            return Ok(Some(found));
        }
        if name.starts_with(FILE_PREFIX) {
            return Ok(self.key.open(name, &found.body).ok().map(|body| Fetched {
                body,
                etag: found.etag,
            }));
        }
        Ok(Some(Fetched {
            body: self.key.open(name, &found.body)?,
            etag: found.etag,
        }))
    }

    fn put(&self, name: &str, body: &[u8], if_match: Option<&str>) -> AppResult<bool> {
        if name == MANIFEST {
            return self.remote.put(name, body, if_match);
        }
        self.remote.put(name, &self.key.seal(name, body)?, if_match)
    }

    fn delete(&self, name: &str) -> AppResult<()> {
        self.remote.delete(name)
    }

    fn seal(&self) -> Option<Seal> {
        Some(self.key.public())
    }

    fn accepts(&self, manifest: &Manifest) -> AppResult<()> {
        let seal = manifest.seal.as_ref().ok_or_else(unsealed)?;
        if self.key.fits(seal) {
            Ok(())
        } else {
            Err(other_passphrase())
        }
    }
}

fn unlock(
    remote: &dyn Remote,
    current: Option<&SealKey>,
    passphrase: &str,
) -> AppResult<(SealKey, bool)> {
    let (manifest, _) = read_manifest(remote)?;
    let Some(manifest) = manifest else {
        return Ok((SealKey::new(passphrase)?, true));
    };
    let seal = manifest.seal.ok_or_else(unsealed)?;
    let key = SealKey::derive(passphrase, &seal.salt)?;
    if !key.fits(&seal) {
        return Err(msg(tr!(
            "This is not the passphrase of the sync folder",
            "Das ist nicht die Passphrase des Sync-Ordners"
        )));
    }
    let moved = current.is_none_or(|k| k.public().salt != seal.salt);
    Ok((key, moved))
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub url: String,
    #[serde(skip_serializing)]
    pub user: String,
    #[serde(skip_serializing)]
    pub password: String,
    #[serde(skip)]
    key: Option<SealKey>,
}

#[derive(Default, Serialize, Deserialize)]
struct Credentials {
    user: String,
    password: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    key: Option<SealKey>,
}

fn secret_key(dir: &Path) -> String {
    format!("sync:{}", dir.display())
}

fn keep_credentials(dir: &Path, config: &Config) -> AppResult<()> {
    let credentials = Credentials {
        user: config.user.clone(),
        password: config.password.clone(),
        key: config.key.clone(),
    };
    crate::secrets::write(&secret_key(dir), &serde_json::to_string(&credentials)?)
}

impl Config {
    fn ready(&self) -> bool {
        !self.url.trim().is_empty()
            && !self.user.trim().is_empty()
            && (self.key.is_some() || !config().sync.encrypted())
    }

    fn open(&self) -> AppResult<Box<dyn Remote>> {
        let remote = WebDav::new(self)?;
        match &self.key {
            Some(key) if config().sync.encrypted() => Ok(Box::new(Sealed {
                remote,
                key: key.clone(),
            })),
            _ => Ok(Box::new(remote)),
        }
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Stored {
    config: Config,
    state: State,
}

fn load(dir: &Path) -> AppResult<Stored> {
    let mut stored: Stored = std::fs::read(dir.join(CONFIG_FILE))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    if !stored.config.user.is_empty() || !stored.config.password.is_empty() {
        keep_credentials(dir, &stored.config)?;
        store(dir, &stored)?;
    } else if let Some(json) = crate::secrets::read(&secret_key(dir))? {
        let credentials: Credentials = serde_json::from_str(&json).unwrap_or_default();
        stored.config.user = credentials.user;
        stored.config.password = credentials.password;
        stored.config.key = credentials.key;
    }
    Ok(stored)
}

fn store(dir: &Path, stored: &Stored) -> AppResult<()> {
    let tmp = dir.join(format!("{CONFIG_FILE}.tmp"));
    std::fs::write(&tmp, serde_json::to_vec_pretty(stored)?)?;
    std::fs::rename(tmp, dir.join(CONFIG_FILE))?;
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct SyncInfo {
    pub url: String,
    pub user: String,
    pub has_password: bool,
    pub configured: bool,
    pub encrypted: bool,
    pub has_passphrase: bool,
    pub synced_at: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SyncInput {
    pub url: String,
    pub user: String,
    pub password: Option<String>,
    #[serde(default)]
    pub passphrase: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SyncReport {
    pub outcome: Outcome,
    pub info: SyncInfo,
}

fn info(stored: &Stored) -> SyncInfo {
    SyncInfo {
        url: stored.config.url.clone(),
        user: stored.config.user.clone(),
        has_password: !stored.config.password.is_empty(),
        configured: stored.config.ready(),
        encrypted: config().sync.encrypted(),
        has_passphrase: stored.config.key.is_some(),
        synced_at: stored.state.synced_at.clone(),
    }
}

fn save(dir: &Path, input: SyncInput) -> AppResult<SyncInfo> {
    let _running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
    let mut stored = load(dir)?;
    let url = input.url.trim().trim_end_matches('/').to_string();
    if !url.is_empty() {
        check_url(&url)?;
    }
    if url != stored.config.url || input.user.trim() != stored.config.user {
        stored.state = State::default();
    }
    if crate::util::origin(&url) != crate::util::origin(&stored.config.url) {
        stored.config.password.clear();
    }
    stored.config.url = url;
    stored.config.user = input.user.trim().to_string();
    if let Some(password) = input.password {
        stored.config.password = password;
    }
    if let Some(passphrase) = input.passphrase.filter(|_| config().sync.encrypted()) {
        let remote = WebDav::new(&stored.config)?;
        let (key, moved) = unlock(&remote, stored.config.key.as_ref(), &passphrase)?;
        if moved {
            stored.state = State::default();
        }
        stored.config.key = Some(key);
    }
    keep_credentials(dir, &stored.config)?;
    store(dir, &stored)?;
    Ok(info(&stored))
}

fn vacuum(state: &AppState) -> AppResult<Vec<u8>> {
    let path = state.dir.join("sync-export.db");
    let _ = std::fs::remove_file(&path);
    let result = state
        .conn()?
        .execute("VACUUM INTO ?1", [path.to_string_lossy()])
        .map_err(AppError::from)
        .and_then(|_| Ok(std::fs::read(&path)?));
    let _ = std::fs::remove_file(&path);
    result
}

fn restore_from(source: &Connection, conn: &mut Connection, files_dir: &Path) -> AppResult<()> {
    crate::db::restore(source, conn)?;
    if let Some(after_restore) = config().hooks.after_restore {
        after_restore(conn, files_dir)?;
    }
    Ok(())
}

pub struct Database<'a> {
    pub state: &'a AppState,
    pub untracked: &'a [Untracked],
}

impl Database<'_> {
    fn prints_of(&self, conn: &Connection) -> AppResult<Prints> {
        let (all, tracked) = database_prints(conn, self.untracked)?;
        Ok((all, Some(tracked)))
    }
}

impl Local for Database<'_> {
    fn snapshot_name(&self, version: u64, id: &str) -> String {
        let slug = config().slug;
        if id.is_empty() {
            format!("{slug}-{version}.db")
        } else {
            format!("{slug}-{version}-{id}.db")
        }
    }

    fn fingerprint(&self) -> AppResult<String> {
        fingerprint(&*self.state.conn()?)
    }

    fn prints(&self) -> AppResult<Prints> {
        self.prints_of(&*self.state.conn()?)
    }

    fn export(&self) -> AppResult<Vec<u8>> {
        vacuum(self.state)
    }

    fn import(&self, bytes: &[u8], expected: Option<&str>) -> AppResult<Option<Prints>> {
        let path = self.state.dir.join("sync-import.db");
        std::fs::write(&path, bytes)?;
        let result = (|| {
            let source = Connection::open(&path)?;
            let mut conn = self.state.conn()?;
            if expected.is_some() && expected != Some(fingerprint(&conn)?.as_str()) {
                return Ok(None);
            }
            restore_from(&source, &mut conn, &self.state.files_dir())?;
            self.prints_of(&conn).map(Some)
        })();
        let _ = std::fs::remove_file(&path);
        result
    }
}

const FILES_ENTRY: &str = "files/";

fn zip_error(e: zip::result::ZipError) -> AppError {
    msg(e.to_string())
}

fn db_entry() -> String {
    config().db_file()
}

fn collect_files(root: &Path, skip: &[&str]) -> AppResult<Vec<(String, PathBuf)>> {
    let mut found = Vec::new();
    let mut pending = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries {
            let path = entry?.path();
            let rel = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            let hidden = rel.split('/').any(|part| part.starts_with('.'));
            let skipped = skip
                .iter()
                .any(|s| rel == *s || rel.starts_with(&format!("{s}/")));
            if hidden || skipped {
                continue;
            }
            if path.is_dir() {
                pending.push(path);
            } else if path.is_file() {
                found.push((rel, path));
            }
        }
    }
    found.sort();
    Ok(found)
}

fn swap_files(files_dir: &Path, fresh: &Path, skip: &[&str]) -> AppResult<PathBuf> {
    for skipped in skip {
        let current = files_dir.join(skipped);
        if current.exists() {
            let _ = std::fs::remove_dir_all(fresh.join(skipped));
            std::fs::rename(&current, fresh.join(skipped))?;
        }
    }
    let old = files_dir.with_file_name("files.sync-old");
    let _ = std::fs::remove_dir_all(&old);
    if files_dir.exists() {
        std::fs::rename(files_dir, &old)?;
    }
    if let Err(e) = std::fs::rename(fresh, files_dir) {
        let _ = std::fs::rename(&old, files_dir);
        return Err(e.into());
    }
    Ok(old)
}

fn undo_swap(files_dir: &Path, old: &Path) {
    let _ = std::fs::remove_dir_all(files_dir);
    let _ = std::fs::rename(old, files_dir);
}

pub struct Archive<'a> {
    pub state: &'a AppState,
    pub skip: &'a [&'a str],
    pub untracked: &'a [Untracked],
}

impl Archive<'_> {
    fn file_hashes(&self) -> AppResult<Vec<(String, Vec<u8>)>> {
        collect_files(&self.state.files_dir(), self.skip)?
            .into_iter()
            .map(|(rel, path)| Ok((rel, Sha256::digest(std::fs::read(&path)?).to_vec())))
            .collect()
    }

    fn with_file_hashes(&self, (all, tracked): (String, String)) -> AppResult<Prints> {
        let files = self.file_hashes()?;
        Ok((with_files(&all, &files), Some(with_files(&tracked, &files))))
    }
}

fn with_files(database: &str, files: &[(String, Vec<u8>)]) -> String {
    let mut hash = Sha256::new();
    hash.update(database.as_bytes());
    for (rel, digest) in files {
        hash.update(rel.as_bytes());
        hash.update([0]);
        hash.update(digest);
    }
    format!("{:x}", hash.finalize())
}

impl Local for Archive<'_> {
    fn snapshot_name(&self, version: u64, id: &str) -> String {
        let slug = config().slug;
        if id.is_empty() {
            format!("{slug}-{version}.zip")
        } else {
            format!("{slug}-{version}-{id}.zip")
        }
    }

    fn fingerprint(&self) -> AppResult<String> {
        let database = fingerprint(&*self.state.conn()?)?;
        Ok(with_files(&database, &self.file_hashes()?))
    }

    fn prints(&self) -> AppResult<Prints> {
        let database = database_prints(&*self.state.conn()?, self.untracked)?;
        self.with_file_hashes(database)
    }

    fn export(&self) -> AppResult<Vec<u8>> {
        let database = vacuum(self.state)?;
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file(db_entry(), options).map_err(zip_error)?;
        zip.write_all(&database)?;
        for (rel, path) in collect_files(&self.state.files_dir(), self.skip)? {
            zip.start_file(format!("{FILES_ENTRY}{rel}"), options)
                .map_err(zip_error)?;
            zip.write_all(&std::fs::read(&path)?)?;
        }
        Ok(zip.finish().map_err(zip_error)?.into_inner())
    }

    fn import(&self, bytes: &[u8], expected: Option<&str>) -> AppResult<Option<Prints>> {
        let staging = self.state.dir.join("sync-import");
        let files_dir = self.state.files_dir();
        let _ = std::fs::remove_dir_all(&staging);
        let result = (|| -> AppResult<Option<Prints>> {
            std::fs::create_dir_all(staging.join("files"))?;
            let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(zip_error)?;
            let entry_name = db_entry();
            let mut has_database = false;
            for i in 0..archive.len() {
                let mut entry = archive.by_index(i).map_err(zip_error)?;
                if entry.is_dir() {
                    continue;
                }
                let Some(name) = entry.enclosed_name() else {
                    continue;
                };
                let name = name.to_string_lossy().replace('\\', "/");
                let target = if name == entry_name {
                    has_database = true;
                    staging.join(&entry_name)
                } else if let Some(rel) = name.strip_prefix(FILES_ENTRY) {
                    rel.split('/')
                        .fold(staging.join("files"), |path, part| path.join(part))
                } else {
                    continue;
                };
                if let Some(parent) = target.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                std::io::copy(&mut entry, &mut std::fs::File::create(&target)?)?;
            }
            if !has_database {
                return Err(msg(tr!(
                    "The data in the sync folder is incomplete. Please try again.",
                    "Die Daten im Sync-Ordner sind unvollständig. Bitte erneut versuchen."
                )));
            }
            let source = Connection::open(staging.join(&entry_name))?;
            crate::db::check_restorable(&source)?;
            let mut conn = self.state.conn()?;
            if let Some(expected) = expected {
                let files = self.file_hashes()?;
                if with_files(&fingerprint(&conn)?, &files) != expected {
                    return Ok(None);
                }
            }
            let old = swap_files(&files_dir, &staging.join("files"), self.skip)?;
            if let Err(e) = restore_from(&source, &mut conn, &files_dir) {
                undo_swap(&files_dir, &old);
                return Err(e);
            }
            drop(source);
            let _ = std::fs::remove_dir_all(&old);
            let database = database_prints(&conn, self.untracked)?;
            drop(conn);
            self.with_file_hashes(database).map(Some)
        })();
        let _ = std::fs::remove_dir_all(&staging);
        result
    }
}

pub struct Records<'a> {
    pub state: &'a AppState,
    pub tables: &'a [&'a str],
}

struct RecordsWithFiles<'a> {
    records: Records<'a>,
    list: FileList,
}

impl Local for RecordsWithFiles<'_> {
    fn snapshot_name(&self, version: u64, id: &str) -> String {
        self.records.snapshot_name(version, id)
    }

    fn fingerprint(&self) -> AppResult<String> {
        self.records.fingerprint()
    }

    fn export(&self) -> AppResult<Vec<u8>> {
        self.records.export()
    }

    fn snapshot(&self, fingerprint: String) -> AppResult<(Vec<u8>, String)> {
        self.records.snapshot(fingerprint)
    }

    fn import(&self, bytes: &[u8], expected: Option<&str>) -> AppResult<Option<Prints>> {
        self.records.import(bytes, expected)
    }

    fn merges(&self) -> bool {
        true
    }

    fn merge(&self, bytes: &[u8]) -> AppResult<bool> {
        self.records.merge(bytes)
    }

    fn files(&self) -> AppResult<Vec<SyncFile>> {
        (self.list)(&*self.records.state.conn()?)
    }

    fn file(&self, id: &str) -> Option<PathBuf> {
        remote_file(id).map(|_| self.records.state.files_dir().join(id))
    }
}

impl Records<'_> {
    fn hash(&self, conn: &Connection) -> AppResult<String> {
        let mut tables: Vec<String> = self.tables.iter().map(|t| t.to_string()).collect();
        tables.sort();
        hash_tables(conn, &tables, &[])
    }
}

impl Local for Records<'_> {
    fn snapshot_name(&self, version: u64, id: &str) -> String {
        Database {
            state: self.state,
            untracked: &[],
        }
        .snapshot_name(version, id)
    }

    fn fingerprint(&self) -> AppResult<String> {
        self.hash(&*self.state.conn()?)
    }

    fn export(&self) -> AppResult<Vec<u8>> {
        Ok(self.snapshot(String::new())?.0)
    }

    fn snapshot(&self, _fingerprint: String) -> AppResult<(Vec<u8>, String)> {
        let database = vacuum(self.state)?;
        let path = self.state.dir.join("sync-export.db");
        let result = (|| {
            std::fs::write(&path, database)?;
            records::strip(&path, self.tables)?;
            let fingerprint = self.hash(&Connection::open(&path)?)?;
            Ok((std::fs::read(&path)?, fingerprint))
        })();
        let _ = std::fs::remove_file(&path);
        result
    }

    fn import(&self, bytes: &[u8], _expected: Option<&str>) -> AppResult<Option<Prints>> {
        self.merge(bytes)?;
        self.prints().map(Some)
    }

    fn merges(&self) -> bool {
        true
    }

    fn merge(&self, bytes: &[u8]) -> AppResult<bool> {
        let staging = self.state.dir.join("sync-merge");
        let _ = std::fs::remove_dir_all(&staging);
        let result = (|| {
            std::fs::create_dir_all(&staging)?;
            let path = staging.join(config().db_file());
            std::fs::write(&path, bytes)?;
            let snapshot = Connection::open(&path)?;
            crate::db::check_restorable(&snapshot)?;
            crate::db::migrate(&snapshot, config().migrations)?;
            records::merge(&*self.state.conn()?, &snapshot, self.tables)
        })();
        let _ = std::fs::remove_dir_all(&staging);
        result
    }
}

pub fn local(state: &AppState) -> Box<dyn Local + '_> {
    match config().sync {
        SyncKind::Database { untracked } => Box::new(Database { state, untracked }),
        SyncKind::Archive { skip, untracked } => Box::new(Archive {
            state,
            skip,
            untracked,
        }),
        SyncKind::Records { tables, files, .. } => {
            let records = Records { state, tables };
            match files {
                Some(list) => Box::new(RecordsWithFiles { records, list }),
                None => Box::new(records),
            }
        }
    }
}

static RUNNING: Mutex<()> = Mutex::new(());
static FIRST_SYNC: (Mutex<bool>, Condvar) = (Mutex::new(false), Condvar::new());

fn first_sync_done() {
    let (done, signal) = &FIRST_SYNC;
    *done.lock().unwrap_or_else(|e| e.into_inner()) = true;
    signal.notify_all();
}

pub(crate) fn remove_leftovers(dir: &Path, sync: &SyncKind) {
    if !matches!(sync, SyncKind::Records { .. }) {
        return;
    }
    for suffix in ["", "-journal", "-wal", "-shm"] {
        let _ = std::fs::remove_file(dir.join(format!("sync-export.db{suffix}")));
    }
    let _ = std::fs::remove_dir_all(dir.join("sync-merge"));
}

pub fn forget_state(dir: &Path) -> AppResult<()> {
    let Ok(bytes) = std::fs::read(dir.join(CONFIG_FILE)) else {
        return Ok(());
    };
    let mut stored: Stored = serde_json::from_slice(&bytes).unwrap_or_default();
    stored.state = State::default();
    store(dir, &stored)
}

pub fn wait_for_first_sync(dir: &Path) {
    let configured = std::fs::read(dir.join(CONFIG_FILE))
        .ok()
        .and_then(|b| serde_json::from_slice::<Stored>(&b).ok())
        .is_some_and(|s| !s.config.url.trim().is_empty());
    if !configured {
        return;
    }
    let (done, signal) = &FIRST_SYNC;
    let guard = done.lock().unwrap_or_else(|e| e.into_inner());
    let _ = signal.wait_timeout_while(guard, Duration::from_secs(30), |done| !*done);
}

pub fn run(state: &AppState, mode: Mode) -> AppResult<SyncReport> {
    let _running = RUNNING.try_lock().map_err(|_| {
        msg(tr!(
            "A sync is already running",
            "Es läuft schon eine Synchronisation"
        ))
    })?;
    let result = (|| {
        let dir = &state.dir;
        let mut stored = load(dir)?;
        if !stored.config.ready() {
            return Err(msg(tr!(
                "Set up the sync first",
                "Richte zuerst die Synchronisation ein"
            )));
        }
        let remote = stored.config.open()?;
        let outcome = sync(&*local(state), &*remote, &mut stored.state, mode);
        store(dir, &stored)?;
        let outcome = outcome?;
        Ok(SyncReport {
            outcome,
            info: info(&stored),
        })
    })();
    first_sync_done();
    result
}

pub fn has_changes(state: &AppState) -> bool {
    let Ok(stored) = load(&state.dir) else {
        return false;
    };
    if !stored.config.ready() {
        return false;
    }
    let current = local(state).fingerprint().ok();
    current.is_some() && current != stored.state.fingerprint
}

fn state_dir(app: &tauri::AppHandle) -> PathBuf {
    use tauri::Manager;
    app.state::<AppState>().dir.clone()
}

#[tauri::command]
pub fn sync_settings(app: tauri::AppHandle) -> AppResult<SyncInfo> {
    Ok(info(&load(&state_dir(&app))?))
}

#[tauri::command]
pub async fn save_sync_settings(app: tauri::AppHandle, input: SyncInput) -> AppResult<SyncInfo> {
    let dir = state_dir(&app);
    tauri::async_runtime::spawn_blocking(move || save(&dir, input))
        .await
        .map_err(|e| AppError::Msg(e.to_string()))?
}

#[tauri::command]
pub async fn sync_now(app: tauri::AppHandle, mode: Mode) -> AppResult<SyncReport> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        run(&app.state::<AppState>(), mode)
    })
    .await
    .map_err(|e| AppError::Msg(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{self, TempDir};
    use std::cell::RefCell;
    use std::collections::HashMap;

    const UNTRACKED: &[Untracked] = &[
        Untracked::Rows("seeded", "note LIKE 'price%'"),
        Untracked::Columns("items", &["tag"]),
    ];

    #[derive(Default)]
    struct Nas {
        files: RefCell<HashMap<String, (Vec<u8>, u32)>>,
        revision: RefCell<u32>,
    }

    impl Remote for Nas {
        fn get(&self, name: &str) -> AppResult<Option<Fetched>> {
            Ok(self.files.borrow().get(name).map(|(body, tag)| Fetched {
                body: body.clone(),
                etag: Some(format!("\"{tag}\"")),
            }))
        }

        fn put(&self, name: &str, body: &[u8], if_match: Option<&str>) -> AppResult<bool> {
            let mut files = self.files.borrow_mut();
            if let Some(expected) = if_match {
                let current = files.get(name).map(|(_, tag)| format!("\"{tag}\""));
                if current.as_deref() != Some(expected) {
                    return Ok(false);
                }
            }
            let mut revision = self.revision.borrow_mut();
            *revision += 1;
            files.insert(name.into(), (body.to_vec(), *revision));
            Ok(true)
        }

        fn delete(&self, name: &str) -> AppResult<()> {
            self.files.borrow_mut().remove(name);
            Ok(())
        }
    }

    struct Device {
        app: AppState,
        state: State,
        _dir: TempDir,
    }

    impl Device {
        fn new(name: &str) -> Self {
            testing::init();
            let dir = TempDir::new(&format!("sync-{name}"));
            Self {
                app: AppState::new(
                    crate::db::open_in_memory().unwrap(),
                    dir.path().to_path_buf(),
                ),
                state: State::default(),
                _dir: dir,
            }
        }

        fn sync(&mut self, nas: &Nas, mode: Mode) -> Outcome {
            let app = self.app.clone();
            sync(
                &Database {
                    state: &app,
                    untracked: UNTRACKED,
                },
                nas,
                &mut self.state,
                mode,
            )
            .unwrap()
        }

        fn add(&self, name: &str) {
            testing::add_item(&self.app.conn().unwrap(), name);
        }

        fn accounts(&self) -> Vec<String> {
            testing::item_names(&self.app.conn().unwrap())
        }
    }

    #[test]
    fn changes_travel_between_devices() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.add("Giro");
        assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Uploaded);
        assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Conflict);
        assert_eq!(phone.sync(&nas, Mode::KeepRemote), Outcome::Downloaded);
        assert_eq!(phone.accounts(), vec!["Giro"]);

        phone.add("Kasse");
        assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Uploaded);
        assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Downloaded);
        assert_eq!(mac.accounts(), vec!["Giro", "Kasse"]);
        assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::UpToDate);
        assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::UpToDate);
    }

    #[test]
    fn changes_on_both_sides_are_a_conflict_until_one_side_is_chosen() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.sync(&nas, Mode::Auto);
        phone.sync(&nas, Mode::Auto);
        mac.add("Mac");
        phone.add("Phone");
        assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Uploaded);
        assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Conflict);
        assert_eq!(phone.accounts(), vec!["Phone"]);
        assert_eq!(phone.sync(&nas, Mode::KeepLocal), Outcome::Uploaded);
        assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Downloaded);
        assert_eq!(mac.accounts(), vec!["Phone"]);
    }

    fn synced_pair(nas: &Nas) -> (Device, Device) {
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.add("Giro");
        mac.sync(nas, Mode::Auto);
        phone.sync(nas, Mode::KeepRemote);
        (mac, phone)
    }

    fn fetch_data(device: &Device, price: &str) {
        let conn = device.app.conn().unwrap();
        conn.execute("INSERT INTO seeded (note) VALUES (?1)", [price])
            .unwrap();
        conn.execute("UPDATE items SET tag = ?1", [price]).unwrap();
    }

    #[test]
    fn fetched_data_gives_way_to_changes_on_the_server() {
        let nas = Nas::default();
        let (mut mac, mut phone) = synced_pair(&nas);
        mac.add("Mac");
        mac.sync(&nas, Mode::Auto);
        fetch_data(&phone, "price 1");
        assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Downloaded);
        assert_eq!(phone.accounts(), vec!["Giro", "Mac"]);
    }

    #[test]
    fn changes_replace_data_that_was_only_fetched_on_the_server() {
        let nas = Nas::default();
        let (mut mac, mut phone) = synced_pair(&nas);
        fetch_data(&mac, "price 1");
        assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Uploaded);
        phone.add("Phone");
        assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Uploaded);
        assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Downloaded);
        assert_eq!(mac.accounts(), vec!["Giro", "Phone"]);
    }

    #[test]
    fn data_fetched_on_both_sides_is_no_conflict() {
        let nas = Nas::default();
        let (mut mac, mut phone) = synced_pair(&nas);
        fetch_data(&mac, "price 1");
        fetch_data(&phone, "price 2");
        assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Uploaded);
        assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Downloaded);
    }

    #[test]
    fn changes_next_to_fetched_data_are_still_a_conflict() {
        let nas = Nas::default();
        let (mut mac, mut phone) = synced_pair(&nas);
        mac.add("Mac");
        fetch_data(&mac, "price 1");
        mac.sync(&nas, Mode::Auto);
        phone.add("Phone");
        fetch_data(&phone, "price 2");
        assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Conflict);
        assert_eq!(phone.accounts(), vec!["Giro", "Phone"]);
    }

    #[test]
    fn a_manifest_without_content_stays_a_conflict() {
        let nas = Nas::default();
        let (mut mac, mut phone) = synced_pair(&nas);
        fetch_data(&mac, "price 1");
        mac.sync(&nas, Mode::Auto);
        let mut manifest = read_manifest(&nas).unwrap().0.unwrap();
        manifest.content = None;
        nas.put(MANIFEST, &serde_json::to_vec(&manifest).unwrap(), None)
            .unwrap();
        phone.add("Phone");
        assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Conflict);
    }

    #[test]
    fn a_changed_manifest_stops_the_upload() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        mac.sync(&nas, Mode::Auto);
        mac.add("Giro");
        let tag = nas.files.borrow().get(MANIFEST).unwrap().1;
        nas.files.borrow_mut().get_mut(MANIFEST).unwrap().1 = tag + 100;
        let app = mac.app.clone();
        let local = Database {
            state: &app,
            untracked: UNTRACKED,
        };
        let fingerprint = local.fingerprint().unwrap();
        let (current, _) = read_manifest(&nas).unwrap();
        let before = nas.files.borrow().len();
        let outcome = upload(
            &local,
            &nas,
            &mut mac.state,
            (fingerprint, None),
            current.as_ref(),
            Some(format!("\"{tag}\"")),
        )
        .unwrap();
        assert_eq!(outcome, Outcome::Conflict);
        assert_eq!(nas.files.borrow().len(), before);
    }

    #[test]
    fn a_late_upload_leaves_the_winning_snapshot_alone() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.sync(&nas, Mode::Auto);
        phone.sync(&nas, Mode::KeepRemote);
        let (stale, _) = read_manifest(&nas).unwrap();

        mac.add("Mac");
        assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Uploaded);
        phone.add("Phone");
        let app = phone.app.clone();
        let local = Database {
            state: &app,
            untracked: UNTRACKED,
        };
        let fingerprint = local.fingerprint().unwrap();
        let outcome = upload(
            &local,
            &nas,
            &mut phone.state,
            (fingerprint, None),
            stale.as_ref(),
            None,
        )
        .unwrap();
        assert_eq!(outcome, Outcome::Conflict);

        let mut tablet = Device::new("tablet");
        assert_eq!(tablet.sync(&nas, Mode::KeepRemote), Outcome::Downloaded);
        assert_eq!(tablet.accounts(), vec!["Mac"]);
    }

    #[test]
    fn reads_snapshots_from_older_manifests() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        mac.add("Giro");
        mac.sync(&nas, Mode::Auto);
        let (manifest, _) = read_manifest(&nas).unwrap();
        let manifest = manifest.unwrap();
        let body = nas.files.borrow().get(&manifest.file).unwrap().0.clone();
        let legacy = serde_json::json!({
            "version": manifest.version,
            "sha256": manifest.sha256,
            "fingerprint": manifest.fingerprint,
            "updated_at": manifest.updated_at,
        });
        nas.files.borrow_mut().clear();
        nas.put(MANIFEST, legacy.to_string().as_bytes(), None)
            .unwrap();
        nas.put(&format!("test-app-{}.db", manifest.version), &body, None)
            .unwrap();

        let mut phone = Device::new("phone");
        assert_eq!(phone.sync(&nas, Mode::KeepRemote), Outcome::Downloaded);
        assert_eq!(phone.accounts(), vec!["Giro"]);
    }

    #[test]
    fn keeps_only_the_last_two_snapshots() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        for name in ["A", "B", "C", "D"] {
            mac.add(name);
            mac.sync(&nas, Mode::Auto);
        }
        let (manifest, _) = read_manifest(&nas).unwrap();
        let manifest = manifest.unwrap();
        let mut kept: Vec<String> = nas
            .files
            .borrow()
            .keys()
            .filter(|n| n.as_str() != MANIFEST)
            .cloned()
            .collect();
        kept.sort();
        let mut expected = vec![manifest.file.clone(), manifest.previous.clone().unwrap()];
        expected.sort();
        assert_eq!(kept, expected);
    }

    fn change_during_a_download(app: &AppState, local: &dyn Local) {
        let body = local.export().unwrap();
        for round in 0..40 {
            let before = local.fingerprint().unwrap();
            let name = format!("Late {round}");
            let writer = {
                let (app, name) = (app.clone(), name.clone());
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_micros(round * 100));
                    testing::add_item(&app.conn().unwrap(), &name);
                })
            };
            let imported = local.import(&body, Some(&before)).unwrap();
            writer.join().unwrap();
            assert!(testing::item_names(&app.conn().unwrap()).contains(&name));
            if let Some((adopted, _)) = imported {
                assert_ne!(adopted, local.fingerprint().unwrap());
            }
        }
    }

    #[test]
    fn a_change_during_a_download_is_kept_and_stays_unsynced() {
        let device = Device::new("mac");
        device.add("Giro");
        let state = &device.app;
        change_during_a_download(
            state,
            &Database {
                state,
                untracked: UNTRACKED,
            },
        );
        change_during_a_download(
            state,
            &Archive {
                state,
                skip: &[],
                untracked: UNTRACKED,
            },
        );
    }

    #[test]
    fn fingerprint_ignores_row_order() {
        testing::init();
        let a = crate::db::open_in_memory().unwrap();
        let b = crate::db::open_in_memory().unwrap();
        for (conn, order) in [(&a, [(1, "x"), (2, "y")]), (&b, [(2, "y"), (1, "x")])] {
            for (id, name) in order {
                conn.execute(
                    "INSERT INTO items (id, name) VALUES (?1, ?2)",
                    rusqlite::params![id, name],
                )
                .unwrap();
            }
        }
        assert_eq!(fingerprint(&a).unwrap(), fingerprint(&b).unwrap());
        a.execute("UPDATE items SET name = 'z' WHERE id = 1", [])
            .unwrap();
        assert_ne!(fingerprint(&a).unwrap(), fingerprint(&b).unwrap());
    }

    #[test]
    fn refuses_data_from_a_newer_app_version() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        mac.app
            .conn()
            .unwrap()
            .execute_batch("PRAGMA user_version = 999")
            .unwrap();
        mac.sync(&nas, Mode::Auto);
        let mut phone = Device::new("phone");
        let app = phone.app.clone();
        assert!(sync(
            &Database {
                state: &app,
                untracked: UNTRACKED
            },
            &nas,
            &mut phone.state,
            Mode::KeepRemote
        )
        .is_err());
    }

    #[test]
    fn restores_into_a_database_file_another_connection_has_open() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        mac.add("Giro");
        mac.sync(&nas, Mode::Auto);

        let dir = TempDir::new("sync-file");
        let app = AppState::open(dir.path()).unwrap();
        let reader = crate::db::open(&dir.path().join("test-app.db")).unwrap();
        let mut state = State::default();
        let local = Database {
            state: &app,
            untracked: UNTRACKED,
        };
        assert_eq!(
            sync(&local, &nas, &mut state, Mode::KeepRemote).unwrap(),
            Outcome::Downloaded
        );
        assert_eq!(testing::item_names(&reader), vec!["Giro"]);
        let mode: String = app
            .conn()
            .unwrap()
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mode, "wal");
        assert_eq!(
            sync(&local, &nas, &mut state, Mode::Auto).unwrap(),
            Outcome::UpToDate
        );
    }

    #[test]
    fn archives_carry_files_and_keep_skipped_folders() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        let skip: &[&str] = &["cache"];
        let files = mac.app.files_dir();
        std::fs::create_dir_all(files.join("docs")).unwrap();
        std::fs::write(files.join("docs/a.txt"), "hello").unwrap();
        std::fs::create_dir_all(files.join("cache")).unwrap();
        std::fs::write(files.join("cache/big.bin"), "skip me").unwrap();
        mac.add("Giro");
        let app = mac.app.clone();
        let mac_local = Archive {
            state: &app,
            skip,
            untracked: UNTRACKED,
        };
        assert_eq!(
            sync(&mac_local, &nas, &mut mac.state, Mode::Auto).unwrap(),
            Outcome::Uploaded
        );

        let phone_files = phone.app.files_dir();
        std::fs::create_dir_all(phone_files.join("cache")).unwrap();
        std::fs::write(phone_files.join("cache/own.bin"), "mine").unwrap();
        let app = phone.app.clone();
        let phone_local = Archive {
            state: &app,
            skip,
            untracked: UNTRACKED,
        };
        assert_eq!(
            sync(&phone_local, &nas, &mut phone.state, Mode::KeepRemote).unwrap(),
            Outcome::Downloaded
        );
        assert_eq!(phone.accounts(), vec!["Giro"]);
        assert_eq!(
            std::fs::read_to_string(phone_files.join("docs/a.txt")).unwrap(),
            "hello"
        );
        assert!(!phone_files.join("cache/big.bin").exists());
        assert_eq!(
            std::fs::read_to_string(phone_files.join("cache/own.bin")).unwrap(),
            "mine"
        );
        assert_eq!(
            mac_local.fingerprint().unwrap(),
            phone_local.fingerprint().unwrap()
        );
    }

    #[test]
    fn a_file_added_during_the_download_is_kept() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let phone = Device::new("phone");
        mac.add("Giro");
        let app = mac.app.clone();
        let local = Archive {
            state: &app,
            skip: &[],
            untracked: UNTRACKED,
        };
        sync(&local, &nas, &mut mac.state, Mode::Auto).unwrap();
        let body = fetch(&local, &nas, &read_manifest(&nas).unwrap().0.unwrap()).unwrap();

        let local = Archive {
            state: &phone.app,
            skip: &[],
            untracked: UNTRACKED,
        };
        let before = local.fingerprint().unwrap();
        let file = phone.app.files_dir().join("invoice.pdf");
        std::fs::create_dir_all(phone.app.files_dir()).unwrap();
        std::fs::write(&file, "new").unwrap();
        assert!(local.import(&body, Some(&before)).unwrap().is_none());
        assert!(file.exists());
        assert!(phone.accounts().is_empty());
        let now = local.fingerprint().unwrap();
        assert!(local.import(&body, Some(&now)).unwrap().is_some());
        assert_eq!(phone.accounts(), vec!["Giro"]);
    }

    #[test]
    fn archives_compare_files_but_not_untracked_data() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        let (mac_app, phone_app) = (mac.app.clone(), phone.app.clone());
        let on_mac = Archive {
            state: &mac_app,
            skip: &[],
            untracked: UNTRACKED,
        };
        let on_phone = Archive {
            state: &phone_app,
            skip: &[],
            untracked: UNTRACKED,
        };
        sync(&on_mac, &nas, &mut mac.state, Mode::Auto).unwrap();
        sync(&on_phone, &nas, &mut phone.state, Mode::KeepRemote).unwrap();

        mac.add("Mac");
        sync(&on_mac, &nas, &mut mac.state, Mode::Auto).unwrap();
        fetch_data(&phone, "price 1");
        assert_eq!(
            sync(&on_phone, &nas, &mut phone.state, Mode::Auto).unwrap(),
            Outcome::Downloaded
        );

        mac.add("Again");
        sync(&on_mac, &nas, &mut mac.state, Mode::Auto).unwrap();
        std::fs::create_dir_all(phone_app.files_dir()).unwrap();
        std::fs::write(phone_app.files_dir().join("a.txt"), "new").unwrap();
        assert_eq!(
            sync(&on_phone, &nas, &mut phone.state, Mode::Auto).unwrap(),
            Outcome::Conflict
        );
    }

    #[test]
    fn forgetting_the_state_keeps_the_folder() {
        let dir = TempDir::new("sync-forget");
        save(
            dir.path(),
            SyncInput {
                url: "http://nas:5005/sync/app".into(),
                user: "sync".into(),
                password: Some("secret".into()),
                passphrase: None,
            },
        )
        .unwrap();
        let mut stored = load(dir.path()).unwrap();
        stored.state.version = 7;
        store(dir.path(), &stored).unwrap();
        forget_state(dir.path()).unwrap();
        let stored = load(dir.path()).unwrap();
        assert_eq!(stored.state.version, 0);
        assert_eq!(stored.config.url, "http://nas:5005/sync/app");
    }

    #[test]
    fn the_password_stays_with_its_server() {
        crate::testing::init();
        let dir = TempDir::new("sync-server");
        let input = |url: &str, password: Option<&str>| SyncInput {
            url: url.into(),
            user: "sync".into(),
            password: password.map(String::from),
            passphrase: None,
        };
        assert!(save(dir.path(), input("http://dav.example.com/app", Some("pw"))).is_err());
        save(dir.path(), input("https://dav.example.com/app", Some("pw"))).unwrap();
        let moved = save(dir.path(), input("https://dav.example.com/other", None)).unwrap();
        assert!(moved.has_password);
        let elsewhere = save(dir.path(), input("https://other.example.com/app", None)).unwrap();
        assert!(!elsewhere.has_password);
        assert!(load(dir.path()).unwrap().config.password.is_empty());
    }

    #[test]
    #[ignore]
    fn webdav_against_a_real_server() {
        let env = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("{k} is not set"));
        let nas = WebDav::new(&Config {
            key: None,
            url: env("MID_SYNC_URL"),
            user: env("MID_SYNC_USER"),
            password: env("MID_SYNC_PASSWORD"),
        })
        .unwrap();
        let name = format!("probe-{}.txt", uuid::Uuid::new_v4());
        assert!(nas.get(&name).unwrap().is_none(), "missing file");
        assert!(nas.put(&name, b"one", None).unwrap(), "put");
        let first = nas.get(&name).unwrap().expect("get after put");
        assert_eq!(first.body, b"one");
        println!("etag: {:?}", first.etag);
        if let Some(tag) = &first.etag {
            assert!(
                nas.put(&name, b"two", Some(tag)).unwrap(),
                "put with current etag"
            );
            let honored = !nas.put(&name, b"three", Some(tag)).unwrap();
            println!("if-match honored: {honored}");
        }
        nas.delete(&name).unwrap();
        assert!(nas.get(&name).unwrap().is_none(), "deleted");
    }

    #[test]
    fn creates_every_folder_of_the_address() {
        assert_eq!(
            folders("http://nas:5005/sync/demo"),
            vec!["http://nas:5005/sync/", "http://nas:5005/sync/demo/"]
        );
        assert!(folders("http://nas:5005").is_empty());
    }

    #[test]
    fn moves_plain_text_credentials_into_secure_storage() {
        testing::init();
        let temp = TempDir::new("sync-credentials");
        let dir = temp.path().to_path_buf();
        std::fs::write(
            dir.join(CONFIG_FILE),
            r#"{"config":{"url":"http://nas:5005/sync/demo","user":"sync","password":"secret"},"state":{"version":3}}"#,
        )
        .unwrap();
        let stored = load(&dir).unwrap();
        assert_eq!(stored.config.user, "sync");
        assert_eq!(stored.config.password, "secret");
        assert_eq!(stored.state.version, 3);
        let file = std::fs::read_to_string(dir.join(CONFIG_FILE)).unwrap();
        assert!(!file.contains("secret") && !file.contains("\"user\""));
        assert!(file.contains("http://nas:5005/sync/demo"));
        assert_eq!(load(&dir).unwrap().config.password, "secret");
    }

    #[test]
    fn saving_another_folder_starts_over() {
        testing::init();
        let temp = TempDir::new("sync-save");
        let dir = temp.path().to_path_buf();
        let input = |url: &str, password: Option<&str>| SyncInput {
            url: url.into(),
            user: "sync".into(),
            password: password.map(String::from),
            passphrase: None,
        };
        save(
            &dir,
            input("http://nas:5005/app-sync/demo/", Some("secret")),
        )
        .unwrap();
        let mut stored = load(&dir).unwrap();
        assert_eq!(stored.config.url, "http://nas:5005/app-sync/demo");
        stored.state.version = 4;
        store(&dir, &stored).unwrap();

        let info = save(&dir, input("http://nas:5005/app-sync/demo", None)).unwrap();
        assert!(info.has_password && info.configured);
        assert_eq!(load(&dir).unwrap().state.version, 4);

        save(&dir, input("http://nas:5005/other", None)).unwrap();
        assert_eq!(load(&dir).unwrap().state.version, 0);
        assert_eq!(load(&dir).unwrap().config.password, "secret");
        let file = std::fs::read_to_string(dir.join(CONFIG_FILE)).unwrap();
        assert!(!file.contains("secret") && !file.contains("\"user\""));
    }

    const TABLES: &[&str] = &["notes", "marks"];

    fn records_sync(app: &AppState, remote: &dyn Remote, state: &mut State) -> AppResult<Outcome> {
        let local = Records {
            state: app,
            tables: TABLES,
        };
        sync(&local, remote, state, Mode::Auto)
    }

    impl Device {
        fn on_disk(name: &str) -> Self {
            testing::init();
            let dir = TempDir::new(&format!("sync-{name}"));
            Self {
                app: AppState::open(dir.path()).unwrap(),
                state: State::default(),
                _dir: dir,
            }
        }

        fn merge(&mut self, nas: &dyn Remote) -> Outcome {
            let app = self.app.clone();
            records_sync(&app, nas, &mut self.state).unwrap()
        }

        fn write(&self, id: &str, title: &str, updated_at: &str) {
            self.app
                .conn()
                .unwrap()
                .execute(
                    "INSERT INTO notes (id, title, updated_at) VALUES (?1, ?2, ?3)
                     ON CONFLICT(id) DO UPDATE SET title = ?2, updated_at = ?3, deleted = 0",
                    [id, title, updated_at],
                )
                .unwrap();
        }

        fn remove(&self, id: &str) {
            assert!(records::tombstone(&self.app.conn().unwrap(), "notes", id, &[]).unwrap());
        }

        fn notes(&self) -> Vec<String> {
            self.app
                .conn()
                .unwrap()
                .prepare("SELECT title FROM notes WHERE deleted = 0 ORDER BY title")
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        }

        fn stamp_of(&self, id: &str) -> String {
            self.app
                .conn()
                .unwrap()
                .query_row("SELECT updated_at FROM notes WHERE id = ?1", [id], |r| {
                    r.get(0)
                })
                .unwrap()
        }

        fn records_fingerprint(&self) -> String {
            Records {
                state: &self.app,
                tables: TABLES,
            }
            .fingerprint()
            .unwrap()
        }
    }

    const T1: &str = "2026-01-01T10:00:00.000Z";
    const T2: &str = "2026-01-02T10:00:00.000Z";

    type Hook<'a> = RefCell<Option<Box<dyn FnOnce() + 'a>>>;

    struct Meddling<'a> {
        nas: &'a Nas,
        during_download: Hook<'a>,
        during_upload: Hook<'a>,
        losing: std::cell::Cell<u32>,
        broken_upload: bool,
    }

    impl<'a> Meddling<'a> {
        fn new(nas: &'a Nas) -> Self {
            Self {
                nas,
                during_download: RefCell::default(),
                during_upload: RefCell::default(),
                losing: Default::default(),
                broken_upload: false,
            }
        }
    }

    impl Remote for Meddling<'_> {
        fn get(&self, name: &str) -> AppResult<Option<Fetched>> {
            let found = self.nas.get(name)?;
            if name != MANIFEST {
                if let Some(hook) = self.during_download.borrow_mut().take() {
                    hook();
                }
            }
            Ok(found)
        }

        fn put(&self, name: &str, body: &[u8], if_match: Option<&str>) -> AppResult<bool> {
            if self.broken_upload {
                return Err(msg("upload failed"));
            }
            if name == MANIFEST && self.losing.get() > 0 {
                self.losing.set(self.losing.get() - 1);
                return Ok(false);
            }
            if name != MANIFEST {
                if let Some(hook) = self.during_upload.borrow_mut().take() {
                    hook();
                }
            }
            self.nas.put(name, body, if_match)
        }

        fn delete(&self, name: &str) -> AppResult<()> {
            self.nas.delete(name)
        }
    }

    fn publish(nas: &Nas, body: &[u8]) {
        let manifest = Manifest {
            seal: None,
            folder: None,
            version: 1,
            file: "snapshot.db".into(),
            previous: None,
            sha256: sha256_hex(body),
            fingerprint: "other".into(),
            content: None,
            updated_at: now_ts(),
        };
        nas.put("snapshot.db", body, None).unwrap();
        nas.put(MANIFEST, &serde_json::to_vec(&manifest).unwrap(), None)
            .unwrap();
    }

    fn snapshot_at(version: usize, sql: &str) -> Vec<u8> {
        testing::init();
        let dir = TempDir::new("sync-old");
        let path = dir.path().join("old.db");
        let conn = Connection::open(&path).unwrap();
        crate::db::migrate(&conn, &testing::MIGRATIONS[..version]).unwrap();
        conn.execute_batch(sql).unwrap();
        drop(conn);
        std::fs::read(path).unwrap()
    }

    fn uploaded(nas: &Nas) -> (TempDir, Connection) {
        let (manifest, _) = read_manifest(nas).unwrap();
        let dir = TempDir::new("sync-uploaded");
        let path = dir.path().join("snapshot.db");
        std::fs::write(&path, &nas.files.borrow()[&manifest.unwrap().file].0).unwrap();
        let conn = Connection::open(&path).unwrap();
        (dir, conn)
    }

    fn backups(device: &Device, prefix: &str) -> usize {
        std::fs::read_dir(device.app.dir.join("backups")).map_or(0, |entries| {
            entries
                .filter(|e| {
                    let name = e.as_ref().unwrap().file_name();
                    name.to_string_lossy().starts_with(prefix)
                })
                .count()
        })
    }

    #[test]
    fn edits_on_both_devices_are_merged() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.write("a", "Mac", T1);
        assert_eq!(mac.merge(&nas), Outcome::Uploaded);
        phone.write("b", "Phone", T1);
        assert_eq!(phone.merge(&nas), Outcome::Downloaded);
        assert_eq!(mac.merge(&nas), Outcome::Downloaded);
        assert_eq!(mac.notes(), vec!["Mac", "Phone"]);
        assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
        assert_eq!(mac.merge(&nas), Outcome::UpToDate);
        assert_eq!(phone.merge(&nas), Outcome::UpToDate);
    }

    #[test]
    fn choosing_a_side_merges_like_auto() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.write("a", "Mac", T1);
        mac.merge(&nas);
        phone.write("b", "Phone", T1);
        for mode in [Mode::KeepLocal, Mode::KeepRemote] {
            let app = phone.app.clone();
            let local = Records {
                state: &app,
                tables: TABLES,
            };
            let outcome = sync(&local, &nas, &mut phone.state, mode).unwrap();
            assert_ne!(outcome, Outcome::Conflict);
            assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
        }
    }

    #[test]
    fn a_deleted_record_stays_deleted() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.write("a", "Gone", T1);
        mac.merge(&nas);
        phone.merge(&nas);
        mac.remove("a");
        mac.merge(&nas);
        phone.write("b", "Other", T2);
        phone.merge(&nas);
        mac.merge(&nas);
        assert_eq!(mac.notes(), vec!["Other"]);
        assert_eq!(phone.notes(), vec!["Other"]);
    }

    #[test]
    fn a_newer_edit_beats_an_older_delete() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.write("a", "First", T1);
        mac.merge(&nas);
        phone.merge(&nas);
        mac.remove("a");
        let later = records::stamp(Some(&mac.stamp_of("a")));
        phone.write("a", "Revived", &later);
        mac.merge(&nas);
        phone.merge(&nas);
        mac.merge(&nas);
        assert_eq!(mac.notes(), vec!["Revived"]);
        assert_eq!(phone.notes(), vec!["Revived"]);
    }

    #[test]
    fn a_tie_gives_the_same_result_on_both_sides() {
        for (first, second) in [("Apple", "Banana"), ("Banana", "Apple")] {
            let nas = Nas::default();
            let mut mac = Device::new("mac");
            let mut phone = Device::new("phone");
            mac.write("a", first, T1);
            phone.write("a", second, T1);
            mac.merge(&nas);
            phone.merge(&nas);
            mac.merge(&nas);
            assert_eq!(mac.notes(), vec!["Banana"]);
            assert_eq!(phone.notes(), vec!["Banana"]);
            assert_eq!(mac.records_fingerprint(), phone.records_fingerprint());
        }
    }

    #[test]
    fn a_tombstone_wins_a_tie() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.write("a", "Zulu", T1);
        phone.write("a", "Alpha", T1);
        phone
            .app
            .conn()
            .unwrap()
            .execute("UPDATE notes SET deleted = 1", [])
            .unwrap();
        mac.merge(&nas);
        phone.merge(&nas);
        mac.merge(&nas);
        assert!(mac.notes().is_empty() && phone.notes().is_empty());
        assert_eq!(mac.records_fingerprint(), phone.records_fingerprint());
    }

    #[test]
    fn linked_records_arrive_together() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.write("a", "Parent", T1);
        mac.app
            .conn()
            .unwrap()
            .execute(
                "INSERT INTO marks (id, note_id, updated_at) VALUES ('m', 'a', ?1)",
                [T1],
            )
            .unwrap();
        mac.merge(&nas);
        let app = phone.app.clone();
        let local = Records {
            state: &app,
            tables: &["marks", "notes"],
        };
        assert_eq!(
            sync(&local, &nas, &mut phone.state, Mode::Auto).unwrap(),
            Outcome::Downloaded
        );
        assert_eq!(phone.notes(), vec!["Parent"]);
    }

    #[test]
    fn a_lost_race_is_retried() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.merge(&nas);
        phone.merge(&nas);
        mac.write("a", "Mac", T1);
        phone.write("b", "Phone", T1);
        let remote = Meddling::new(&nas);
        *remote.during_upload.borrow_mut() = Some(Box::new(|| {
            phone.merge(&nas);
        }));
        assert_eq!(mac.merge(&remote), Outcome::Downloaded);
        drop(remote);
        assert_eq!(mac.notes(), vec!["Mac", "Phone"]);
        phone.merge(&nas);
        assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
    }

    #[test]
    fn races_lost_after_a_merge_are_finished_later() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.write("a", "Mac", T1);
        mac.merge(&nas);
        phone.write("b", "Phone", T1);
        let remote = Meddling::new(&nas);
        remote.losing.set(3);
        assert_eq!(phone.merge(&remote), Outcome::Downloaded);
        assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
        assert_ne!(phone.state.fingerprint, Some(phone.records_fingerprint()));
        assert_eq!(phone.merge(&nas), Outcome::Uploaded);
        mac.merge(&nas);
        assert_eq!(mac.notes(), vec!["Mac", "Phone"]);
    }

    #[test]
    fn races_lost_without_a_merge_are_an_error() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        mac.write("a", "Mac", T1);
        let remote = Meddling::new(&nas);
        remote.losing.set(3);
        let app = mac.app.clone();
        assert!(records_sync(&app, &remote, &mut mac.state).is_err());
        assert_eq!(mac.state.fingerprint, None);
    }

    #[test]
    fn a_failed_upload_keeps_the_merged_records() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.write("a", "Mac", T1);
        mac.merge(&nas);
        phone.write("b", "Phone", T1);
        let remote = Meddling {
            broken_upload: true,
            ..Meddling::new(&nas)
        };
        let app = phone.app.clone();
        assert!(records_sync(&app, &remote, &mut phone.state).is_err());
        assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
        assert_eq!(phone.merge(&nas), Outcome::Uploaded);
    }

    #[test]
    fn an_edit_during_the_download_is_not_lost() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.write("a", "Mac", T1);
        mac.merge(&nas);
        let app = phone.app.clone();
        let remote = Meddling::new(&nas);
        *remote.during_download.borrow_mut() = Some(Box::new(|| {
            app.conn()
                .unwrap()
                .execute(
                    "INSERT INTO notes (id, title, updated_at) VALUES ('b', 'Late', ?1)",
                    [T2],
                )
                .unwrap();
        }));
        phone.merge(&remote);
        assert_eq!(phone.notes(), vec!["Late", "Mac"]);
        mac.merge(&nas);
        assert_eq!(mac.notes(), vec!["Late", "Mac"]);
    }

    #[test]
    fn the_same_version_with_other_data_is_merged() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.merge(&nas);
        phone.merge(&nas);
        let before = nas.files.borrow().clone();
        mac.write("a", "Mac", T1);
        mac.merge(&nas);
        *nas.files.borrow_mut() = before;
        phone.write("b", "Phone", T1);
        phone.merge(&nas);
        assert_eq!(
            read_manifest(&nas).unwrap().0.unwrap().version,
            mac.state.version
        );
        assert_eq!(mac.merge(&nas), Outcome::Downloaded);
        assert_eq!(mac.notes(), vec!["Mac", "Phone"]);
        phone.merge(&nas);
        assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
    }

    #[test]
    fn settings_stay_on_the_device() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        let set = |device: &Device, key: &str, value: &str| {
            crate::settings::set(&device.app.conn().unwrap(), key, value).unwrap();
        };
        let get = |device: &Device, key: &str| {
            crate::settings::get(&device.app.conn().unwrap(), key).unwrap()
        };
        set(&mac, "api_token", "only-on-the-mac");
        mac.add("Unlisted");
        set(&phone, "language", "de");
        mac.write("a", "Mac", T1);
        mac.merge(&nas);
        phone.merge(&nas);
        assert_eq!(get(&phone, "api_token"), None);
        assert_eq!(get(&phone, "language"), Some("de".into()));
        assert!(phone.accounts().is_empty());
        assert_eq!(get(&mac, "api_token"), Some("only-on-the-mac".into()));

        for (_, (body, _)) in nas.files.borrow().iter() {
            let found = |needle: &[u8]| body.windows(needle.len()).any(|w| w == needle);
            assert!(!found(b"only-on-the-mac"));
            assert!(!found(b"Unlisted"));
        }
        let (_dir, snapshot) = uploaded(&nas);
        for table in ["settings", "items", "seeded"] {
            let rows: i64 = snapshot
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(rows, 0, "{table}");
        }

        set(&mac, "theme", "dark");
        assert_eq!(mac.merge(&nas), Outcome::UpToDate);
    }

    #[test]
    fn a_merge_leaves_a_backup() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::on_disk("phone");
        crate::settings::set(&phone.app.conn().unwrap(), "language", "de").unwrap();
        mac.write("a", "Mac", T1);
        mac.merge(&nas);
        phone.write("b", "Phone", T1);
        phone.merge(&nas);
        assert_eq!(backups(&phone, "test-app-before-merge-"), 1);
        let file = std::fs::read_dir(phone.app.dir.join("backups"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let backup = Connection::open(file).unwrap();
        let notes: i64 = backup
            .query_row("SELECT COUNT(*) FROM notes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(notes, 1, "taken before the merge");
        assert_eq!(
            crate::settings::get(&backup, "language").unwrap(),
            Some("de".into())
        );

        mac.merge(&nas);
        phone.state = State::default();
        phone.merge(&nas);
        assert_eq!(
            backups(&phone, "test-app-before-merge-"),
            1,
            "nothing changed"
        );
    }

    #[test]
    fn an_older_snapshot_is_migrated_before_merging() {
        let nas = Nas::default();
        publish(
            &nas,
            &snapshot_at(
                3,
                "INSERT INTO notes (id, title, updated_at) VALUES ('a', 'Old', '2026-01-01T10:00:00.000Z')",
            ),
        );
        let mut phone = Device::on_disk("phone");
        assert_eq!(phone.merge(&nas), Outcome::Downloaded);
        assert_eq!(phone.notes(), vec!["Old"]);
        assert!(!phone.app.dir.join("sync-merge").exists());
        assert_eq!(backups(&phone, "test-app-before-migration-"), 0);
    }

    #[test]
    fn a_bad_snapshot_changes_nothing() {
        let newer = snapshot_at(4, "PRAGMA user_version = 999");
        let garbage = b"not a database".to_vec();
        let missing_column = snapshot_at(4, "ALTER TABLE notes DROP COLUMN title");
        let view = snapshot_at(
            4,
            "DROP TABLE marks; CREATE VIEW marks AS SELECT id, id AS note_id, updated_at, deleted FROM notes",
        );
        let failing_migration = snapshot_at(3, "ALTER TABLE notes ADD COLUMN pinned INTEGER");
        for body in [newer, garbage, missing_column, view, failing_migration] {
            let nas = Nas::default();
            publish(&nas, &body);
            let mut phone = Device::on_disk("phone");
            phone.write("b", "Phone", T1);
            let app = phone.app.clone();
            assert!(records_sync(&app, &nas, &mut phone.state).is_err());
            assert_eq!(phone.notes(), vec!["Phone"]);
            assert_eq!(phone.state, State::default());
            assert!(!phone.app.dir.join("sync-merge").exists());
            assert_eq!(backups(&phone, "test-app-before-"), 0);
        }
    }

    #[test]
    fn a_damaged_download_is_refused() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        mac.write("a", "Mac", T1);
        mac.merge(&nas);
        let file = read_manifest(&nas).unwrap().0.unwrap().file;
        nas.files.borrow_mut().get_mut(&file).unwrap().0.push(0);
        let mut phone = Device::new("phone");
        let app = phone.app.clone();
        assert!(records_sync(&app, &nas, &mut phone.state).is_err());
        assert!(phone.notes().is_empty());
    }

    #[test]
    fn three_devices_converge() {
        let nas = Nas::default();
        let mut devices = [
            Device::new("mac"),
            Device::new("phone"),
            Device::new("tablet"),
        ];
        for (i, device) in devices.iter_mut().enumerate() {
            device.write(&format!("own-{i}"), &format!("Own {i}"), T1);
            device.write(
                "shared",
                &format!("Shared {i}"),
                &format!("2026-01-0{}T10:00:00.000Z", 3 - i),
            );
        }
        for i in [2, 0, 1] {
            devices[i].merge(&nas);
        }
        devices[1].remove("own-0");
        devices[2].write("own-2", "Edited", T2);
        for _ in 0..2 {
            for device in devices.iter_mut() {
                device.merge(&nas);
            }
        }
        let fingerprint = devices[0].records_fingerprint();
        for device in devices.iter_mut() {
            assert_eq!(device.notes(), vec!["Edited", "Own 1", "Shared 0"]);
            assert_eq!(device.records_fingerprint(), fingerprint);
            assert_eq!(device.merge(&nas), Outcome::UpToDate);
        }
    }

    #[test]
    fn many_records_are_merged() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.app
            .conn()
            .unwrap()
            .execute(
                "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000)
                 INSERT INTO notes (id, title, updated_at) SELECT 'n' || i, 'Ünï 🌙 \"; --' || i, ?1 FROM n",
                [T1],
            )
            .unwrap();
        mac.merge(&nas);
        phone.merge(&nas);
        assert_eq!(phone.notes(), mac.notes());
        assert_eq!(phone.records_fingerprint(), mac.records_fingerprint());
    }

    #[test]
    fn a_restored_older_database_does_not_overwrite_the_server() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        mac.write("a", "Mac", T1);
        mac.merge(&nas);
        mac.app
            .conn()
            .unwrap()
            .execute("DELETE FROM notes", [])
            .unwrap();
        assert_eq!(mac.merge(&nas), Outcome::Downloaded);
        assert_eq!(mac.notes(), vec!["Mac"]);
        let (_dir, snapshot) = uploaded(&nas);
        let rows: i64 = snapshot
            .query_row("SELECT COUNT(*) FROM notes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 1);
    }

    struct WritesAfterTheFingerprint<'a> {
        inner: Records<'a>,
        pending: std::cell::Cell<bool>,
    }

    impl Local for WritesAfterTheFingerprint<'_> {
        fn snapshot_name(&self, version: u64, id: &str) -> String {
            self.inner.snapshot_name(version, id)
        }

        fn fingerprint(&self) -> AppResult<String> {
            let fingerprint = self.inner.fingerprint()?;
            if self.pending.take() {
                self.inner.state.conn()?.execute(
                    "INSERT INTO notes (id, title, updated_at) VALUES ('b', 'Late', ?1)",
                    [T2],
                )?;
            }
            Ok(fingerprint)
        }

        fn export(&self) -> AppResult<Vec<u8>> {
            self.inner.export()
        }

        fn snapshot(&self, fingerprint: String) -> AppResult<(Vec<u8>, String)> {
            self.inner.snapshot(fingerprint)
        }

        fn import(&self, bytes: &[u8], expected: Option<&str>) -> AppResult<Option<Prints>> {
            self.inner.import(bytes, expected)
        }

        fn merges(&self) -> bool {
            true
        }

        fn merge(&self, bytes: &[u8]) -> AppResult<bool> {
            self.inner.merge(bytes)
        }
    }

    #[test]
    fn the_manifest_describes_the_uploaded_bytes() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        mac.write("a", "Mac", T1);
        let app = mac.app.clone();
        let local = WritesAfterTheFingerprint {
            inner: Records {
                state: &app,
                tables: TABLES,
            },
            pending: std::cell::Cell::new(true),
        };
        sync(&local, &nas, &mut mac.state, Mode::Auto).unwrap();
        let (_dir, snapshot) = uploaded(&nas);
        let manifest = read_manifest(&nas).unwrap().0.unwrap();
        let mut tables: Vec<String> = TABLES.iter().map(|t| t.to_string()).collect();
        tables.sort();
        assert_eq!(
            manifest.fingerprint,
            hash_tables(&snapshot, &tables, &[]).unwrap()
        );
        assert_eq!(mac.state.fingerprint, Some(manifest.fingerprint));
    }

    #[test]
    fn snapshot_names_from_the_manifest_are_checked() {
        for name in [
            "a/b.db",
            "a\\b.db",
            "..",
            "x..db",
            "%2e%2e.db",
            "a?b.db",
            "a#b.db",
        ] {
            for (file, previous) in [(name, None), ("ok.db", Some(name))] {
                let nas = Nas::default();
                let manifest = Manifest {
                    seal: None,
                    folder: None,
                    version: 1,
                    file: file.into(),
                    previous: previous.map(String::from),
                    sha256: String::new(),
                    fingerprint: "other".into(),
                    content: None,
                    updated_at: now_ts(),
                };
                nas.put(MANIFEST, &serde_json::to_vec(&manifest).unwrap(), None)
                    .unwrap();
                let error = read_manifest(&nas).unwrap_err().to_string();
                assert!(error.contains("file name"), "{name}: {error}");
                let mut mac = Device::new("mac");
                let app = mac.app.clone();
                assert!(sync(
                    &Database {
                        state: &app,
                        untracked: UNTRACKED
                    },
                    &nas,
                    &mut mac.state,
                    Mode::Auto
                )
                .is_err());
                assert_eq!(nas.files.borrow().len(), 1);
            }
        }
    }

    #[test]
    fn merge_backups_are_made_once_a_day_and_seven_are_kept() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::on_disk("phone");
        let dir = phone.app.dir.join("backups");
        std::fs::create_dir_all(&dir).unwrap();
        for day in 1..=8 {
            let old = format!("test-app-before-merge-2020010{day}-120000000.db");
            std::fs::write(dir.join(old), "").unwrap();
        }
        for (i, title) in ["One", "Two", "Three"].iter().enumerate() {
            mac.write(&format!("n{i}"), title, T1);
            mac.merge(&nas);
            assert_eq!(phone.merge(&nas), Outcome::Downloaded);
        }
        assert_eq!(backups(&phone, "test-app-before-merge-"), 7);
        assert_eq!(backups(&phone, "test-app-before-merge-2020"), 6);
    }

    #[test]
    fn leftovers_of_a_sync_are_removed_for_records_only() {
        testing::init();
        let dir = TempDir::new("sync-leftovers");
        let names = [
            "sync-export.db",
            "sync-export.db-journal",
            "sync-export.db-wal",
            "sync-export.db-shm",
            "sync-merge/test-app.db",
        ];
        std::fs::create_dir_all(dir.path().join("sync-merge")).unwrap();
        for name in names {
            std::fs::write(dir.path().join(name), "private").unwrap();
        }
        let left = || names.iter().filter(|n| dir.path().join(n).exists()).count();
        drop(AppState::open(dir.path()).unwrap());
        remove_leftovers(dir.path(), &SyncKind::Database { untracked: &[] });
        remove_leftovers(
            dir.path(),
            &SyncKind::Archive {
                skip: &[],
                untracked: &[],
            },
        );
        assert_eq!(left(), names.len());
        remove_leftovers(dir.path(), &SyncKind::records(TABLES));
        assert_eq!(left(), 0);
        assert!(!dir.path().join("sync-merge").exists());
        assert!(dir.path().join("test-app.db").exists());
    }

    fn listed_files(conn: &Connection) -> AppResult<Vec<SyncFile>> {
        Ok(conn
            .prepare("SELECT id, title FROM notes WHERE deleted = 0 AND id LIKE 'f%'")?
            .query_map([], |r| {
                Ok(SyncFile {
                    id: r.get(0)?,
                    sha256: r.get(1)?,
                })
            })?
            .collect::<Result<_, _>>()?)
    }

    fn with_files(app: &AppState) -> RecordsWithFiles<'_> {
        RecordsWithFiles {
            records: Records {
                state: app,
                tables: TABLES,
            },
            list: listed_files,
        }
    }

    impl Device {
        fn attach(&self, id: &str, content: &[u8], stamp: &str) {
            self.write(id, &sha256_hex(content), stamp);
            std::fs::create_dir_all(self.app.files_dir()).unwrap();
            std::fs::write(self.app.files_dir().join(id), content).unwrap();
        }

        fn exchange(&mut self, remote: &dyn Remote) -> AppResult<Outcome> {
            let app = self.app.clone();
            sync(&with_files(&app), remote, &mut self.state, Mode::Auto)
        }

        fn file(&self, id: &str) -> Option<Vec<u8>> {
            std::fs::read(self.app.files_dir().join(id)).ok()
        }
    }

    #[test]
    fn files_travel_once_and_leave_with_their_record() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.attach("f1", b"pixels", T1);
        assert_eq!(mac.exchange(&nas).unwrap(), Outcome::Uploaded);
        let revision = |nas: &Nas| nas.files.borrow()["file-f1"].1;
        let first = revision(&nas);
        assert_eq!(phone.exchange(&nas).unwrap(), Outcome::Downloaded);
        assert_eq!(phone.file("f1").unwrap(), b"pixels");
        phone.write("a", "Phone", T1);
        phone.exchange(&nas).unwrap();
        mac.exchange(&nas).unwrap();
        assert_eq!(revision(&nas), first);

        records::tombstone(&mac.app.conn().unwrap(), "notes", "f1", &[]).unwrap();
        mac.exchange(&nas).unwrap();
        assert!(!nas.files.borrow().contains_key("file-f1"));
        assert_eq!(mac.file("f1"), None);
        phone.exchange(&nas).unwrap();
        assert_eq!(phone.file("f1"), None);
    }

    #[test]
    fn a_file_that_is_missing_or_altered_is_left_out() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.attach("f1", b"pixels", T1);
        mac.attach("f2", b"more", T1);
        mac.write("f/../x", "odd", T1);
        mac.exchange(&nas).unwrap();
        nas.files.borrow_mut().remove("file-f2");
        nas.put("file-f1", b"other", None).unwrap();
        phone.exchange(&nas).unwrap();
        assert_eq!(phone.file("f1"), None);
        assert_eq!(phone.file("f2"), None);
        nas.put("file-f1", b"pixels", None).unwrap();
        assert_eq!(phone.exchange(&nas).unwrap(), Outcome::Downloaded);
        assert_eq!(phone.file("f1").unwrap(), b"pixels");
    }

    #[test]
    fn files_are_sent_again_when_the_folder_was_emptied() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        mac.attach("f1", b"pixels", T1);
        mac.exchange(&nas).unwrap();
        nas.files.borrow_mut().clear();
        mac.exchange(&nas).unwrap();
        assert!(nas.files.borrow().contains_key("file-f1"));
    }

    #[test]
    fn a_device_sends_its_files_again_after_another_one_filled_an_empty_folder() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.attach("f1", b"pixels", T1);
        mac.exchange(&nas).unwrap();
        phone.exchange(&nas).unwrap();
        std::fs::remove_file(phone.app.files_dir().join("f1")).unwrap();
        nas.files.borrow_mut().clear();
        phone.exchange(&nas).unwrap();
        assert!(!nas.files.borrow().contains_key("file-f1"));
        mac.exchange(&nas).unwrap();
        assert!(nas.files.borrow().contains_key("file-f1"));
    }

    struct Picky(Nas);

    impl Remote for Picky {
        fn get(&self, name: &str) -> AppResult<Option<Fetched>> {
            self.0.get(name)
        }

        fn put(&self, name: &str, body: &[u8], if_match: Option<&str>) -> AppResult<bool> {
            if name == "file-f1" {
                return Err(msg("too large"));
            }
            self.0.put(name, body, if_match)
        }

        fn delete(&self, name: &str) -> AppResult<()> {
            self.0.delete(name)
        }
    }

    #[test]
    fn a_file_the_server_refuses_does_not_hold_back_the_rest() {
        let nas = Picky(Nas::default());
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.write("a", "Words", T1);
        mac.attach("f1", b"pixels", T1);
        mac.attach("f2", b"more", T2);
        assert!(mac.exchange(&nas).is_err());
        phone.exchange(&nas).unwrap();
        assert!(phone.notes().contains(&"Words".to_string()));
        assert_eq!(phone.file("f2").unwrap(), b"more");
    }

    #[test]
    fn a_damaged_encrypted_file_is_left_out() {
        let mut mac = Device::new("mac");
        let folder = sealed(&Nas::default(), &SealKey::new("three green pears").unwrap());
        mac.attach("f1", b"pixels", T1);
        mac.attach("f2", b"more", T2);
        mac.exchange(&folder).unwrap();
        folder.remote.put("file-f1", b"junk", None).unwrap();
        let mut phone = Device::new("phone");
        assert_eq!(phone.exchange(&folder).unwrap(), Outcome::Downloaded);
        assert_eq!(phone.file("f1"), None);
        assert_eq!(phone.file("f2").unwrap(), b"more");
    }

    fn sealed(nas: &Nas, key: &SealKey) -> Sealed<Nas> {
        Sealed {
            remote: Nas {
                files: RefCell::new(nas.files.borrow().clone()),
                revision: RefCell::new(*nas.revision.borrow()),
            },
            key: key.clone(),
        }
    }

    #[test]
    fn an_encrypted_folder_shows_nothing_but_the_manifest() {
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        let (key, moved) = unlock(&Nas::default(), None, "three green pears").unwrap();
        assert!(moved);
        let folder = sealed(&Nas::default(), &key);
        mac.write("a", "Private words", T1);
        mac.attach("f1", b"private pixels", T1);
        mac.exchange(&folder).unwrap();
        for (name, (body, _)) in folder.remote.files.borrow().iter() {
            let text = String::from_utf8_lossy(body);
            assert!(!text.contains("rivate"), "{name}");
            assert!(!text.contains("SQLite"), "{name}");
        }
        let (second, moved) = unlock(&folder.remote, None, "three green pears").unwrap();
        assert!(moved);
        let on_phone = Sealed {
            remote: folder.remote,
            key: second,
        };
        phone.exchange(&on_phone).unwrap();
        assert!(phone.notes().contains(&"Private words".to_string()));
        assert_eq!(phone.file("f1").unwrap(), b"private pixels");
    }

    #[test]
    fn a_wrong_passphrase_and_altered_data_change_nothing() {
        let mut mac = Device::new("mac");
        let key = SealKey::new("three green pears").unwrap();
        let folder = sealed(&Nas::default(), &key);
        mac.write("a", "Mac", T1);
        mac.exchange(&folder).unwrap();
        assert!(unlock(&folder.remote, None, "three green apples").is_err());

        let mut phone = Device::new("phone");
        phone.write("b", "Phone", T1);
        let stranger = SealKey::new("three green apples").unwrap();
        let before = folder.remote.files.borrow().clone();
        let other = Sealed {
            remote: folder.remote,
            key: stranger,
        };
        assert!(phone.exchange(&other).is_err());
        assert_eq!(*other.remote.files.borrow(), before);

        let folder = Sealed {
            remote: other.remote,
            key,
        };
        for (name, (body, _)) in folder.remote.files.borrow_mut().iter_mut() {
            if name != MANIFEST {
                let last = body.len() - 1;
                body[last] ^= 1;
            }
        }
        assert!(phone.exchange(&folder).is_err());
        assert_eq!(phone.notes(), vec!["Phone"]);
    }

    #[test]
    fn unencrypted_data_is_refused_when_a_passphrase_is_set() {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        mac.write("a", "Mac", T1);
        mac.exchange(&nas).unwrap();
        assert!(unlock(&nas, None, "three green pears").is_err());
        let folder = sealed(&nas, &SealKey::new("three green pears").unwrap());
        assert!(Device::new("phone").exchange(&folder).is_err());
    }
}
