mod sealed;
mod stores;
#[cfg(test)]
mod tests;
mod webdav;

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use self::sealed::{unlock, Sealed};
pub use self::stores::{fingerprint, local, Records};
use self::webdav::{check_url, WebDav};
pub use crate::config::SyncFile;
use crate::config::SyncKind;
use crate::db::AppState;
use crate::error::{msg, AppError, AppResult};
use crate::seal::SealKey;
use crate::tr;
use crate::util::now_ts;

const MANIFEST: &str = "manifest.json";
const FILE_PREFIX: &str = "file-";
const CONFIG_FILE: &str = "sync.json";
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
    fn import(&self, _bytes: &[u8], _expected: Option<&str>) -> AppResult<Option<Prints>> {
        Ok(None)
    }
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
}

pub struct Fetched {
    pub body: Vec<u8>,
    pub etag: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub version: u64,
    pub file: String,
    #[serde(default)]
    pub previous: Option<String>,
    pub sha256: String,
    pub fingerprint: String,
    #[serde(default)]
    pub content: Option<String>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<String>,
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

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn adopt(
    state: &mut State,
    version: u64,
    snapshot: &str,
    fingerprint: String,
    content: Option<String>,
) {
    state.version = version;
    state.snapshot = Some(snapshot.into());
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

fn unreadable() -> AppError {
    msg(tr!(
        "The sync folder contains an unreadable manifest.json",
        "Der Sync-Ordner enthält eine unlesbare manifest.json"
    ))
}

fn read_manifest(remote: &dyn Remote) -> AppResult<(Option<Manifest>, Option<String>)> {
    match remote.get(MANIFEST)? {
        None => Ok((None, None)),
        Some(f) => {
            let manifest: Manifest = serde_json::from_slice(&f.body).map_err(|_| unreadable())?;
            check_names(&manifest)?;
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
            adopt(state, m.version, &m.file, fingerprint, content);
            return Ok(Outcome::UpToDate);
        }
    }

    let local_changed = state.fingerprint.as_deref() != Some(fingerprint.as_str());
    let remote_changed = manifest.as_ref().is_some_and(|m| {
        m.version != state.version || state.snapshot.as_ref().is_some_and(|file| *file != m.file)
    });
    let rolled_back = manifest.is_some() && remote_version < state.version;
    let action = match (mode, &manifest) {
        (_, None) | (Mode::KeepLocal, _) => Action::Upload,
        (Mode::KeepRemote, Some(_)) => Action::Download,
        (Mode::Auto, Some(_)) if rolled_back => return Ok(Outcome::Conflict),
        (Mode::Auto, Some(m)) => match (local_changed, remote_changed) {
            (false, false) => {
                state.snapshot = Some(m.file.clone());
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
                merged |= local.merge(&fetch(remote, m)?)?;
                state.version = m.version;
                state.fingerprint = Some(m.fingerprint.clone());
            }
        }
        unsent = push_files(local, remote, state)?.or(unsent);
        let fingerprint = local.fingerprint()?;
        if let Some(m) = manifest.as_ref().filter(|m| m.fingerprint == fingerprint) {
            adopt(state, m.version, &m.file, fingerprint, None);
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
    Err(keeps_changing())
}

fn keeps_changing() -> AppError {
    msg(tr!(
        "The sync folder keeps changing. Please try again.",
        "Der Sync-Ordner ändert sich laufend. Bitte erneut versuchen."
    ))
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
        let path = file.path.clone().or_else(|| local.file(&file.id));
        let (Some(name), Some(path)) = (remote_file(&file.id), path) else {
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
    for file in wanted.iter().filter(|file| file.path.is_none()) {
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
    let version = remote_version.max(state.version) + 1;
    let (body, fingerprint) = local.snapshot(fingerprint)?;
    remote.prepare();
    let id = uuid::Uuid::new_v4().simple().to_string();
    let name = local.snapshot_name(version, &id[..12]);
    remote.put(&name, &body, None)?;
    let (latest, _) = read_manifest(remote)?;
    if latest.map(|m| (m.version, m.file)) != current.map(|m| (m.version, m.file.clone())) {
        let _ = remote.delete(&name);
        return Ok(Outcome::Conflict);
    }
    let manifest = Manifest {
        version,
        file: name.clone(),
        previous: current.map(|m| m.file.clone()),
        sha256: sha256_hex(&body),
        fingerprint: fingerprint.clone(),
        content: content.clone(),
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
    adopt(state, version, &name, fingerprint, content);
    Ok(Outcome::Uploaded)
}

fn fetch(remote: &dyn Remote, manifest: &Manifest) -> AppResult<Vec<u8>> {
    let incomplete = || {
        msg(tr!(
            "The data in the sync folder is incomplete. Please try again.",
            "Die Daten im Sync-Ordner sind unvollständig. Bitte erneut versuchen."
        ))
    };
    let file = remote.get(&manifest.file)?.ok_or_else(incomplete)?;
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
    let body = fetch(remote, &manifest)?;
    let expected = (mode == Mode::Auto).then_some(fingerprint.as_str());
    let Some((fingerprint, content)) = local.import(&body, expected)? else {
        return Ok(Outcome::Conflict);
    };
    adopt(
        state,
        manifest.version,
        &manifest.file,
        fingerprint,
        content,
    );
    Ok(Outcome::Downloaded)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub url: String,
    #[serde(skip)]
    pub user: String,
    #[serde(skip)]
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
        !self.url.trim().is_empty() && !self.user.trim().is_empty() && self.key.is_some()
    }

    fn open(&self) -> AppResult<Sealed<WebDav>> {
        let key = self.key.clone().ok_or_else(not_set_up)?;
        Ok(Sealed {
            remote: WebDav::new(self)?,
            key,
        })
    }
}

fn not_set_up() -> AppError {
    msg(tr!(
        "Set up the sync first",
        "Richte zuerst die Synchronisation ein"
    ))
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
    if let Some(json) = crate::secrets::read(&secret_key(dir))? {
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
        has_passphrase: stored.config.key.is_some(),
        synced_at: stored.state.synced_at.clone(),
    }
}

fn save(dir: &Path, input: SyncInput) -> AppResult<SyncInfo> {
    let _running = pause();
    let mut stored = load(dir)?;
    let url = input.url.trim().trim_end_matches('/').to_string();
    if url.is_empty() {
        let off = Stored::default();
        keep_credentials(dir, &off.config)?;
        store(dir, &off)?;
        return Ok(info(&off));
    }
    check_url(&url)?;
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
    if let Some(passphrase) = input.passphrase {
        let remote = WebDav::new(&stored.config)?;
        let key = stored.config.key.as_ref();
        let (key, moved) = unlock(&remote, key, &passphrase)?;
        if moved {
            stored.state = State::default();
        }
        stored.config.key = Some(key);
    }
    keep_credentials(dir, &stored.config)?;
    store(dir, &stored)?;
    Ok(info(&stored))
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

pub fn pause() -> MutexGuard<'static, ()> {
    RUNNING.lock().unwrap_or_else(|e| e.into_inner())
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
    if !is_ready(dir) {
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
    run_paused(state, mode)
}

#[cfg(desktop)]
pub(crate) fn run_before_quit(state: &AppState) {
    let _running = pause();
    let ready = crate::config::config()
        .hooks
        .before_sync
        .is_none_or(|before| before(state).is_ok());
    if ready && has_changes(state) {
        let _ = run_paused(state, Mode::Auto);
    }
}

fn run_paused(state: &AppState, mode: Mode) -> AppResult<SyncReport> {
    let result = (|| {
        let dir = &state.dir;
        let mut stored = load(dir)?;
        if !stored.config.ready() {
            return Err(not_set_up());
        }
        let remote = stored.config.open()?;
        let hooks = &crate::config::config().hooks;
        if let Some(before) = hooks.before_sync {
            before(state)?;
        }
        let outcome = sync(&*local(state), &remote, &mut stored.state, mode);
        store(dir, &stored)?;
        if let Some(after) = hooks.after_sync {
            after(state)?;
        }
        let outcome = outcome?;
        Ok(SyncReport {
            outcome,
            info: info(&stored),
        })
    })();
    first_sync_done();
    result
}

pub fn is_ready(dir: &Path) -> bool {
    load(dir).is_ok_and(|stored| stored.config.ready())
}

#[cfg(desktop)]
fn has_changes(state: &AppState) -> bool {
    let Ok(stored) = load(&state.dir) else {
        return false;
    };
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
