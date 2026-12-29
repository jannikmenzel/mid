use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};

use rusqlite::types::ValueRef;
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use super::{remote_file, Local, Prints, SyncFile};
use crate::config::{config, FileList, SyncKind, Untracked};
use crate::db::AppState;
use crate::error::{msg, AppError, AppResult};
use crate::records;
use crate::tr;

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

pub(super) fn hash_tables(
    conn: &Connection,
    tables: &[String],
    untracked: &[Untracked],
) -> AppResult<String> {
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
    crate::i18n::set_language(&crate::settings::language(conn)?);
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
        format!("{}-{version}-{id}.db", config().slug)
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
        format!("{}-{version}-{id}.zip", config().slug)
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

pub(super) struct RecordsWithFiles<'a> {
    pub(super) records: Records<'a>,
    pub(super) list: FileList,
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
        SyncKind::Records { tables, files } => {
            let records = Records { state, tables };
            match files {
                Some(list) => Box::new(RecordsWithFiles { records, list }),
                None => Box::new(records),
            }
        }
    }
}
