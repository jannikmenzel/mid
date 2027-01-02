use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use chrono::{DateTime, Utc};
use mid_core::records::{stamp, tombstone};
use mid_core::sync::SyncFile;
use mid_core::util::new_id;
use mid_core::{msg, settings, tr, AppResult, AppState};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use schemars::JsonSchema;
use serde::Serialize;

use crate::vault::{self, hash, id_of, is_note, Entry, Listing};
use crate::{folders, links, search};

const MANY: usize = 10;
const KEPT: &[&str] = &["path"];
const ELSEWHERE: &str = "files:";

static ASSISTANT: AtomicBool = AtomicBool::new(false);

pub fn write_as_assistant() {
    ASSISTANT.store(true, Ordering::Relaxed);
}

pub fn device(conn: &Connection) -> AppResult<String> {
    if let Some(id) = settings::get(conn, "device")? {
        return Ok(id);
    }
    let id = new_id();
    settings::set(conn, "device", &id)?;
    Ok(id)
}

pub fn elsewhere(conn: &Connection) -> AppResult<String> {
    Ok(format!("{ELSEWHERE}{}", device(conn)?))
}

pub fn origin(conn: &Connection) -> AppResult<String> {
    let device = device(conn)?;
    Ok(match ASSISTANT.load(Ordering::Relaxed) {
        true => format!("mcp:{device}"),
        false => device,
    })
}

pub fn begin(conn: &Connection) -> AppResult<Transaction<'_>> {
    Ok(Transaction::new_unchecked(
        conn,
        TransactionBehavior::Immediate,
    )?)
}

#[derive(Debug, Default, PartialEq, Serialize, JsonSchema)]
pub struct Refresh {
    pub revision: String,
    pub missing: usize,
    #[serde(skip)]
    pub failed: Vec<String>,
}

struct Known {
    path: String,
    size: i64,
    modified: i64,
    sha256: String,
}

struct Row {
    updated_at: String,
    sha256: String,
    deleted: bool,
}

fn known(conn: &Connection, notes: bool) -> AppResult<HashMap<String, Known>> {
    let rows = conn
        .prepare_cached("SELECT id, path, size, modified, sha256 FROM disk")?
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                Known {
                    path: r.get(1)?,
                    size: r.get(2)?,
                    modified: r.get(3)?,
                    sha256: r.get(4)?,
                },
            ))
        })?
        .collect::<Result<HashMap<String, Known>, _>>()?;
    Ok(rows
        .into_iter()
        .filter(|(_, file)| is_note(&file.path) == notes)
        .collect())
}

fn row(conn: &Connection, table: &str, id: &str) -> AppResult<Option<Row>> {
    Ok(conn
        .prepare_cached(&format!(
            "SELECT updated_at, sha256, deleted FROM {table} WHERE id = ?1"
        ))?
        .query_row([id], |r| {
            Ok(Row {
                updated_at: r.get(0)?,
                sha256: r.get(1)?,
                deleted: r.get(2)?,
            })
        })
        .optional()?)
}

fn seen(conn: &Connection, file: &Entry, sha256: &str) -> AppResult<()> {
    conn.prepare_cached(
        "INSERT INTO disk (id, path, size, modified, sha256) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (id) DO UPDATE SET path = excluded.path, size = excluded.size,
             modified = excluded.modified, sha256 = excluded.sha256",
    )?
    .execute(params![
        id_of(&file.path),
        file.path,
        file.size,
        file.modified,
        sha256
    ])?;
    Ok(())
}

fn unseen(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM disk WHERE id = ?1", [id])?;
    Ok(())
}

fn modified_at(file: &Entry) -> String {
    DateTime::from_timestamp_millis(file.modified)
        .unwrap_or_default()
        .min(Utc::now())
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string()
}

pub fn keep(conn: &Connection, id: &str, text: &str, origin: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO versions (note_id, text, origin, written_at, kept_at)
         SELECT ?1, ?2, ?3, ?4, ?4 WHERE ?2 <> '' AND ?2 IS NOT
             (SELECT text FROM versions WHERE note_id = ?1 ORDER BY id DESC LIMIT 1)",
        params![id, text, origin, stamp(None)],
    )?;
    Ok(())
}

pub fn keep_current(conn: &Connection, path: &str) -> AppResult<()> {
    let id = id_of(path);
    let current: Option<(String, String)> = conn
        .query_row(
            "SELECT text, origin FROM notes WHERE id = ?1 AND deleted = 0",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    current.map_or(Ok(()), |(text, origin)| keep(conn, &id, &text, &origin))
}

pub fn put_note(
    conn: &Connection,
    path: &str,
    text: &str,
    origin: &str,
    updated_at: Option<&str>,
) -> AppResult<()> {
    let id = id_of(path);
    let previous = row(conn, "notes", &id)?.map(|row| row.updated_at);
    let updated_at = match updated_at {
        Some(at) => at.to_string(),
        None => stamp(previous.as_deref()),
    };
    conn.prepare_cached(
        "INSERT INTO notes (id, path, text, sha256, origin, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (id) DO UPDATE SET path = excluded.path, text = excluded.text,
             sha256 = excluded.sha256, origin = excluded.origin,
             updated_at = excluded.updated_at, deleted = 0",
    )?
    .execute(params![id, path, text, hash(text.as_bytes()), origin, updated_at])?;
    Ok(())
}

fn put_attachment(
    conn: &Connection,
    file: &Entry,
    sha256: &str,
    updated_at: &str,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO attachments (id, path, sha256, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (id) DO UPDATE SET path = excluded.path, sha256 = excluded.sha256,
             updated_at = excluded.updated_at, deleted = 0",
        params![id_of(&file.path), file.path, sha256, updated_at],
    )?;
    Ok(())
}

fn take_in(conn: &Connection, root: &Path, file: &Entry, before: Option<&Known>) -> AppResult<()> {
    let Some(text) = std::fs::read(root.join(&file.path))
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
    else {
        return Ok(());
    };
    let sha256 = hash(text.as_bytes());
    let id = id_of(&file.path);
    let row = row(conn, "notes", &id)?;
    let same = row
        .as_ref()
        .is_some_and(|r| !r.deleted && r.sha256 == sha256);
    let changed = before.is_none_or(|known| known.sha256 != sha256);
    if changed && !same {
        let at = modified_at(file);
        let origin = elsewhere(conn)?;
        match (&row, before) {
            (Some(row), None) if !row.deleted && row.updated_at >= at => {
                keep(conn, &id, &text, &origin)?
            }
            (Some(_), _) => put_note(conn, &file.path, &text, &origin, None)?,
            (None, _) => put_note(conn, &file.path, &text, &origin, Some(&at))?,
        }
    }
    seen(conn, file, &sha256)
}

fn unchanged(file: &Entry, known: Option<&Known>) -> bool {
    known.is_some_and(|k| k.size == file.size && k.modified == file.modified && k.path == file.path)
}

fn as_known(file: &Entry) -> Known {
    Known {
        path: file.path.clone(),
        size: file.size,
        modified: file.modified,
        sha256: String::new(),
    }
}

fn gone<'a>(files: &[Entry], known: &'a HashMap<String, Known>) -> Vec<(&'a String, &'a Known)> {
    let here: HashSet<String> = files.iter().map(|file| id_of(&file.path)).collect();
    known.iter().filter(|(id, _)| !here.contains(*id)).collect()
}

fn too_many(gone: usize, known: usize) -> bool {
    gone > MANY && gone * 2 > known
}

fn drop_missing(conn: &Connection, table: &str, missing: Vec<(&String, &Known)>) -> AppResult<()> {
    for (id, known) in missing {
        if row(conn, table, id)?.is_some_and(|row| row.sha256 == known.sha256) {
            tombstone(conn, table, id, KEPT)?;
        }
        unseen(conn, id)?;
    }
    Ok(())
}

fn on_disk(path: &Path) -> AppResult<Option<String>> {
    Ok(match path.is_file() {
        true => Some(vault::hash_file(path)?),
        false => None,
    })
}

fn pending(conn: &Connection, table: &str) -> AppResult<Vec<(String, String, bool)>> {
    Ok(conn
        .prepare(&format!(
            "SELECT t.id, t.path, t.deleted FROM {table} t LEFT JOIN disk d ON d.id = t.id
             WHERE (t.deleted = 1 AND d.id IS NOT NULL)
                OR (t.deleted = 0 AND (d.id IS NULL OR d.sha256 <> t.sha256))"
        ))?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?)
}

fn hand_out(
    conn: &Connection,
    root: &Path,
    table: &str,
    content: impl Fn(&str) -> AppResult<Option<Vec<u8>>>,
) -> AppResult<Vec<String>> {
    let mut failed = Vec::new();
    for (id, path, deleted) in pending(conn, table)? {
        let known: Option<(String, String)> = conn
            .query_row("SELECT path, sha256 FROM disk WHERE id = ?1", [&id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        let place = known.as_ref().map_or(&path, |(path, _)| path);
        let Ok(full) = vault::target(root, place) else {
            continue;
        };
        let Ok(here) = on_disk(&full) else {
            failed.push(path);
            continue;
        };
        if here != known.as_ref().map(|(_, sha256)| sha256.clone()) {
            continue;
        }
        if deleted {
            if vault::discard(&full).is_err() {
                failed.push(path);
                continue;
            }
            vault::drop_empty(root, &full);
            unseen(conn, &id)?;
        } else if let Some(bytes) = content(&id)? {
            if !vault::is_writable(place) || vault::write(&full, &bytes).is_err() {
                failed.push(path);
                continue;
            }
            seen(conn, &vault::look(root, place)?, &hash(&bytes))?;
        }
    }
    Ok(failed)
}

fn revision(listing: &Listing) -> String {
    let mut all = String::new();
    for file in &listing.files {
        all.push_str(&format!("{}\n{} {}\n", file.path, file.size, file.modified));
    }
    all.push_str(&listing.folders.join("\n"));
    hash(all.as_bytes())
}

fn settle(conn: &Connection, accept: bool) -> AppResult<Refresh> {
    let tx = begin(conn)?;
    let Some(root) = settings::get(&tx, vault::KEY)? else {
        return Ok(Refresh::default());
    };
    let root = Path::new(&root);
    let listing = vault::list(root)?;
    let (notes, others): (Vec<Entry>, Vec<Entry>) = listing
        .files
        .iter()
        .cloned()
        .partition(|file| is_note(&file.path));
    let attached = known(&tx, false)?;
    let lost = gone(&others, &attached);
    let held = match !accept && too_many(lost.len(), attached.len()) {
        true => lost.len(),
        false => 0,
    };
    if accept {
        drop_missing(&tx, "attachments", lost)?;
    }
    let known = known(&tx, true)?;
    let mut taken = HashSet::new();
    for file in &notes {
        let id = id_of(&file.path);
        let before = known.get(&id);
        if taken.insert(id) && !unchanged(file, before) {
            take_in(&tx, root, file, before)?;
        }
    }
    let missing = gone(&notes, &known);
    let count = missing.len();
    if !accept && too_many(count, known.len()) {
        search::refresh(&tx)?;
        tx.commit()?;
        return Ok(Refresh {
            revision: revision(&listing),
            missing: count + held,
            failed: Vec::new(),
        });
    }
    drop_missing(&tx, "notes", missing)?;
    let failed = hand_out(&tx, root, "notes", |id| {
        let text: String =
            tx.query_row("SELECT text FROM notes WHERE id = ?1", [id], |r| r.get(0))?;
        Ok(Some(text.into_bytes()))
    })?;
    search::refresh(&tx)?;
    tx.commit()?;
    Ok(Refresh {
        revision: revision(&vault::list(root)?),
        missing: held,
        failed,
    })
}

pub fn refresh(conn: &Connection) -> AppResult<Refresh> {
    settle(conn, false)
}

pub fn note_seen(conn: &Connection, root: &Path, path: &str, sha256: &str) -> AppResult<()> {
    seen(conn, &vault::look(root, path)?, sha256)
}

pub fn drop_below(conn: &Connection, path: &str) -> AppResult<()> {
    let tx = begin(conn)?;
    for (table, notes) in [("notes", true), ("attachments", false)] {
        for (id, file) in known(&tx, notes)? {
            if links::moved_path(&file.path, path, "").is_some() {
                tombstone(&tx, table, &id, KEPT)?;
                unseen(&tx, &id)?;
            }
        }
    }
    search::refresh(&tx)?;
    tx.commit()?;
    Ok(())
}

pub fn accept_missing(conn: &Connection) -> AppResult<Refresh> {
    settle(conn, true)
}

fn many_missing(count: usize) -> mid_core::AppError {
    msg(tr!(
        "{count} files are missing in the vault. Nothing is synced until you check this.",
        "{count} Dateien fehlen im Vault. Bis du das geprüft hast, wird nichts synchronisiert."
    ))
}

fn not_written(failed: &[String]) -> mid_core::AppError {
    let (count, first) = (failed.len(), &failed[0]);
    msg(tr!(
        "{count} files could not be written to the vault, among them {first}",
        "{count} Dateien ließen sich nicht in den Vault schreiben, darunter {first}"
    ))
}

fn take_in_attachments(state: &AppState, root: &Path) -> AppResult<()> {
    let files: Vec<Entry> = vault::list(root)?
        .files
        .into_iter()
        .filter(|file| !is_note(&file.path))
        .collect();
    let known = known(&*state.conn()?, false)?;
    let missing = gone(&files, &known);
    if too_many(missing.len(), known.len()) {
        return Err(many_missing(missing.len()));
    }
    let mut fresh = Vec::new();
    for file in &files {
        let before = known.get(&id_of(&file.path));
        if !unchanged(file, before) {
            if let Ok(sha256) = vault::hash_file(&root.join(&file.path)) {
                fresh.push((file, before, sha256));
            }
        }
    }
    let conn = state.conn()?;
    let tx = begin(&conn)?;
    if vault::root(&tx)? != root {
        return Ok(());
    }
    for (file, before, sha256) in fresh {
        if !vault::look(root, &file.path).is_ok_and(|now| unchanged(&now, Some(&as_known(file)))) {
            continue;
        }
        let row = row(&tx, "attachments", &id_of(&file.path))?;
        let same = row
            .as_ref()
            .is_some_and(|r| !r.deleted && r.sha256 == sha256);
        if before.is_none_or(|known| known.sha256 != sha256) && !same {
            let at = modified_at(file);
            match (&row, before) {
                (Some(row), None) if !row.deleted && row.updated_at >= at => {}
                (Some(row), _) => {
                    put_attachment(&tx, file, &sha256, &stamp(Some(&row.updated_at)))?
                }
                (None, _) => put_attachment(&tx, file, &sha256, &at)?,
            }
        }
        seen(&tx, file, &sha256)?;
    }
    let missing = missing
        .into_iter()
        .filter(|(_, known)| !root.join(&known.path).exists())
        .collect();
    drop_missing(&tx, "attachments", missing)?;
    tx.commit()?;
    Ok(())
}

fn opened(state: &AppState) -> AppResult<PathBuf> {
    vault::root(&*state.conn()?)
}

pub fn before_sync(state: &AppState) -> AppResult<()> {
    let root = opened(state)?;
    let found = refresh(&*state.conn()?)?;
    if found.missing > 0 {
        return Err(many_missing(found.missing));
    }
    take_in_attachments(state, &root)
}

pub fn after_sync(state: &AppState) -> AppResult<()> {
    let root = opened(state)?;
    let arrived = state.files_dir();
    let conn = state.conn()?;
    let mut failed = refresh(&conn)?.failed;
    failed.extend(hand_out(&conn, &root, "attachments", |id| {
        let sha256: String =
            conn.query_row("SELECT sha256 FROM attachments WHERE id = ?1", [id], |r| {
                r.get(0)
            })?;
        let file = arrived.join(&sha256);
        if let Ok(bytes) = std::fs::read(file) {
            return Ok(Some(bytes));
        }
        let twin: Option<String> = conn
            .query_row(
                "SELECT path FROM disk WHERE sha256 = ?1 LIMIT 1",
                [&sha256],
                |r| r.get(0),
            )
            .optional()?;
        Ok(twin
            .and_then(|path| std::fs::read(root.join(path)).ok())
            .filter(|bytes| hash(bytes) == sha256))
    })?);
    if pending(&conn, "attachments")?.is_empty() {
        let _ = std::fs::remove_dir_all(arrived);
    }
    if !failed.is_empty() {
        return Err(not_written(&failed));
    }
    Ok(())
}

pub fn for_sync(conn: &Connection) -> AppResult<Vec<SyncFile>> {
    let root = vault::root(conn)?;
    Ok(conn
        .prepare(
            "SELECT a.sha256, MIN(d.path) FROM attachments a
             LEFT JOIN disk d ON d.sha256 = a.sha256
             WHERE a.deleted = 0 GROUP BY a.sha256 ORDER BY a.sha256",
        )?
        .query_map([], |r| {
            let sha256: String = r.get(0)?;
            Ok(SyncFile {
                id: sha256.clone(),
                sha256,
                path: r.get::<_, Option<String>>(1)?.map(|path| root.join(path)),
            })
        })?
        .collect::<Result<_, _>>()?)
}

pub fn is_same_vault(conn: &Connection, root: &Path) -> AppResult<bool> {
    let known = known(conn, true)?;
    let missing = gone(&vault::list(root)?.files, &known).len();
    Ok(!known.is_empty() && missing * 2 < known.len())
}

pub fn forget(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "DELETE FROM notes; DELETE FROM attachments; DELETE FROM disk; DELETE FROM versions;
         DELETE FROM indexed; DELETE FROM links; DELETE FROM tags; DELETE FROM search;",
    )?;
    Ok(())
}

pub fn relocate(conn: &Connection, root: &Path, from: &str, to: &str) -> AppResult<()> {
    let tx = begin(conn)?;
    let paths: Vec<String> = vault::list(root)?
        .files
        .into_iter()
        .map(|f| f.path)
        .collect();
    let moved: HashMap<String, String> = paths
        .iter()
        .filter_map(|path| Some((path.clone(), links::moved_path(path, from, to)?)))
        .collect();
    let after: Vec<&str> = paths
        .iter()
        .map(|path| moved.get(path).unwrap_or(path).as_str())
        .collect();
    let places = (
        links::Places::new(paths.iter().map(String::as_str)),
        links::Places::new(after.iter().copied()),
    );
    let target = vault::fresh(root, to)?;
    if let Some(folder) = target.parent() {
        std::fs::create_dir_all(folder)?;
    }
    let own = origin(&tx)?;
    std::fs::rename(vault::target(root, from)?, &target)?;
    let result = (|| -> AppResult<()> {
        for (old, new) in &moved {
            carry_over(&tx, root, old, new, &own)?;
        }
        let texts: Vec<(String, String)> = tx
            .prepare("SELECT path, text FROM notes WHERE deleted = 0")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?;
        let back: HashMap<&str, &str> = moved
            .iter()
            .map(|(old, new)| (new.as_str(), old.as_str()))
            .collect();
        for (path, text) in texts {
            let before = back.get(path.as_str()).copied().unwrap_or(&path);
            let Some(next) = links::relink(&text, (before, &path), (&places.0, &places.1), &moved)
            else {
                continue;
            };
            let full = vault::existing(root, &path)?;
            if on_disk(&full)? != Some(hash(text.as_bytes())) {
                continue;
            }
            vault::write(&full, next.as_bytes())?;
            put_note(&tx, &path, &next, &own, None)?;
            seen(&tx, &vault::look(root, &path)?, &hash(next.as_bytes()))?;
        }
        folders::follow(&tx, from, to)?;
        search::refresh(&tx)
    })();
    tx.commit()?;
    result
}

fn carry_over(conn: &Connection, root: &Path, old: &str, new: &str, own: &str) -> AppResult<()> {
    let (from, to) = (id_of(old), id_of(new));
    let before = known(conn, is_note(old))?.remove(&from);
    if from != to {
        unseen(conn, &from)?;
        conn.execute(
            "UPDATE versions SET note_id = ?2 WHERE note_id = ?1",
            [&from, &to],
        )?;
    }
    if is_note(old) {
        let text: Option<String> = conn
            .query_row(
                "SELECT text FROM notes WHERE id = ?1 AND deleted = 0",
                [&from],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(text) = text {
            put_note(conn, new, &text, own, None)?;
        }
        if from != to {
            tombstone(conn, "notes", &from, KEPT)?;
            conn.execute("DELETE FROM versions WHERE note_id = ?1", [&from])?;
        }
    } else if from != to {
        tombstone(conn, "attachments", &from, KEPT)?;
    }
    if let Some(before) = before {
        let mut file = vault::look(root, new)?;
        let sha256 = before.sha256;
        if (file.size, file.modified) != (before.size, before.modified) {
            file.size = -1;
        }
        if !is_note(new) {
            let previous = row(conn, "attachments", &to)?.map(|row| row.updated_at);
            put_attachment(conn, &file, &sha256, &stamp(previous.as_deref()))?;
        }
        seen(conn, &file, &sha256)?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "mirror_tests.rs"]
mod tests;
