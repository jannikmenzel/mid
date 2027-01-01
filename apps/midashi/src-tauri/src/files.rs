use std::collections::HashSet;
use std::path::{Path, PathBuf};

use mid_core::records::{stamp, tombstone};
use mid_core::sync::SyncFile;
use mid_core::util::new_id;
use mid_core::{msg, tr, AppError, AppResult, AppState};
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;

use crate::rows::put;
use crate::search::targets;

pub const FILE: &str = "midashi://file/";
const DETAILS: &[&str] = &["name", "mime", "size", "sha256"];
const WITHIN_GRACE: &str =
    "deleted = 0 OR updated_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')";
pub const MAX_FILE: usize = 100 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct File {
    pub id: String,
    pub name: String,
    pub mime: String,
    pub size: i64,
    pub sha256: String,
}

fn safe(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn missing() -> AppError {
    msg(tr!("This file does not exist", "Diese Datei gibt es nicht"))
}

fn not_here() -> AppError {
    msg(tr!(
        "This file is not on this device yet. It arrives with the next sync.",
        "Diese Datei ist noch nicht auf diesem Gerät. Sie kommt mit der nächsten Synchronisation."
    ))
}

fn too_large() -> AppError {
    msg(tr!(
        "Files can be up to 100 MB",
        "Dateien dürfen bis zu 100 MB groß sein"
    ))
}

pub fn path(dir: &Path, id: &str) -> AppResult<PathBuf> {
    if safe(id) {
        Ok(dir.join(id))
    } else {
        Err(missing())
    }
}

pub fn clean_name(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let name: String = last
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
        .take(200)
        .collect();
    let name = name.trim().trim_start_matches('.').trim();
    if name.is_empty() {
        tr!("File", "Datei")
    } else {
        name.to_string()
    }
}

pub fn mime_of(name: &str) -> &'static str {
    let ending = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
    match ending.as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("svg") => "image/svg+xml",
        Some("pdf") => "application/pdf",
        Some("md") => "text/markdown",
        Some("txt") => "text/plain",
        _ => "application/octet-stream",
    }
}

pub fn write(dir: &Path, id: &str, bytes: &[u8]) -> AppResult<()> {
    let target = path(dir, id)?;
    std::fs::create_dir_all(dir)?;
    let part = dir.join(format!("{id}.part"));
    let result = std::fs::write(&part, bytes).and_then(|_| std::fs::rename(&part, &target));
    if result.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    Ok(result?)
}

pub fn add(conn: &Connection, dir: &Path, name: &str, bytes: &[u8]) -> AppResult<File> {
    let file = store(dir, name, bytes)?;
    insert(conn, &file)?;
    Ok(file)
}

pub fn store(dir: &Path, name: &str, bytes: &[u8]) -> AppResult<File> {
    if bytes.is_empty() {
        return Err(msg(tr!("This file is empty", "Diese Datei ist leer")));
    }
    if bytes.len() > MAX_FILE {
        return Err(too_large());
    }
    let name = clean_name(name);
    let file = File {
        id: new_id(),
        mime: mime_of(&name).into(),
        name,
        size: bytes.len() as i64,
        sha256: format!("{:x}", Sha256::digest(bytes)),
    };
    write(dir, &file.id, bytes)?;
    Ok(file)
}

pub fn insert(conn: &Connection, file: &File) -> AppResult<()> {
    put(
        conn,
        "files",
        &file.id,
        &[
            ("name", &file.name),
            ("mime", &file.mime),
            ("size", &file.size),
            ("sha256", &file.sha256),
        ],
    )?;
    Ok(())
}

pub fn find(conn: &Connection, id: &str) -> AppResult<Option<File>> {
    Ok(conn
        .query_row(
            "SELECT id, name, mime, size, sha256 FROM files WHERE id = ?1 AND deleted = 0",
            [id],
            |r| {
                Ok(File {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    mime: r.get(2)?,
                    size: r.get(3)?,
                    sha256: r.get(4)?,
                })
            },
        )
        .optional()?)
}

pub fn get_file(conn: &Connection, id: String) -> AppResult<File> {
    find(conn, &id)?.ok_or_else(missing)
}

pub fn content(dir: &Path, id: &str) -> AppResult<Vec<u8>> {
    std::fs::read(path(dir, id)?).map_err(|_| not_here())
}

pub async fn locate_file(state: &AppState, id: String) -> AppResult<String> {
    let dir = state.files_dir();
    let file = get_file(&*state.conn()?, id)?;
    let path = path(&dir, &file.id)?;
    if !path.is_file() {
        return Err(not_here());
    }
    Ok(path.to_string_lossy().into_owned())
}

pub async fn import_file(state: &AppState, path: String) -> AppResult<File> {
    let source = Path::new(&path);
    if !source.is_absolute() || !source.is_file() {
        return Err(msg(tr!(
            "There is no file at {path}. The path has to be absolute.",
            "Unter {path} liegt keine Datei. Der Pfad muss absolut sein."
        )));
    }
    if source.metadata()?.len() > MAX_FILE as u64 {
        return Err(too_large());
    }
    let bytes = std::fs::read(source)?;
    let name = source.file_name().unwrap_or_default().to_string_lossy();
    add(&*state.conn()?, &state.files_dir(), &name, &bytes)
}

fn column(conn: &Connection, sql: &str) -> AppResult<Vec<String>> {
    Ok(conn
        .prepare(sql)?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?)
}

fn used(conn: &Connection, history: bool) -> AppResult<HashSet<String>> {
    let texts = column(
        conn,
        &format!(
            "SELECT markdown FROM bodies WHERE deleted = 0
             UNION ALL SELECT template FROM types WHERE deleted = 0{}",
            if history {
                " UNION ALL SELECT markdown FROM versions"
            } else {
                ""
            }
        ),
    )?;
    let attached = column(
        conn,
        "SELECT j.value FROM page_values v
         JOIN properties p ON p.id = v.property_id AND p.kind = 'files'
         JOIN json_each(CASE WHEN json_valid(v.value) THEN v.value ELSE '[]' END) j
         WHERE v.deleted = 0",
    )?;
    Ok(texts
        .iter()
        .flat_map(|text| targets(text, FILE))
        .chain(attached)
        .collect())
}

pub fn sweep(conn: &Connection, dir: &Path) -> AppResult<()> {
    let used = used(conn, true)?;
    for id in column(
        conn,
        "SELECT id FROM files WHERE deleted = 0
         AND updated_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')",
    )? {
        if !used.contains(&id) {
            tombstone(conn, "files", &id, DETAILS)?;
        }
    }
    for id in column(
        conn,
        &format!("SELECT id FROM files WHERE NOT ({WITHIN_GRACE})"),
    )? {
        if let Ok(path) = path(dir, &id) {
            let _ = std::fs::remove_file(path);
        }
    }
    Ok(())
}

fn revive(conn: &Connection) -> AppResult<()> {
    let gone = list(conn, "deleted = 1 AND sha256 <> ''")?;
    if gone.is_empty() {
        return Ok(());
    }
    let used = used(conn, false)?;
    for file in gone.iter().filter(|file| used.contains(&file.id)) {
        let updated_at: String = conn.query_row(
            "SELECT updated_at FROM files WHERE id = ?1",
            [&file.id],
            |r| r.get(0),
        )?;
        conn.execute(
            "UPDATE files SET deleted = 0, updated_at = ?2 WHERE id = ?1",
            [&file.id, &stamp(Some(&updated_at))],
        )?;
    }
    Ok(())
}

pub fn for_sync(conn: &Connection) -> AppResult<Vec<SyncFile>> {
    revive(conn)?;
    conn.execute(
        "DELETE FROM versions WHERE page_id IN (SELECT id FROM pages WHERE deleted = 1)",
        [],
    )?;
    list(conn, WITHIN_GRACE)
}

pub fn wanted(conn: &Connection) -> AppResult<Vec<SyncFile>> {
    list(conn, "deleted = 0")
}

fn list(conn: &Connection, filter: &str) -> AppResult<Vec<SyncFile>> {
    Ok(conn
        .prepare(&format!(
            "SELECT id, sha256 FROM files WHERE {filter} ORDER BY updated_at, id"
        ))?
        .query_map([], |r| {
            Ok(SyncFile {
                id: r.get(0)?,
                sha256: r.get(1)?,
                path: None,
            })
        })?
        .collect::<Result<_, _>>()?)
}

pub fn missing_in(conn: &Connection, dir: &Path) -> AppResult<usize> {
    let here = |file: &SyncFile| path(dir, &file.id).is_ok_and(|path| path.is_file());
    Ok(wanted(conn)?.iter().filter(|file| !here(file)).count())
}

pub fn header(request: &Request, name: &str) -> String {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(decode)
        .unwrap_or_default()
}

pub fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let hex = (bytes[at] == b'%')
            .then(|| bytes.get(at + 1..at + 3))
            .flatten()
            .and_then(|hex| std::str::from_utf8(hex).ok())
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        match hex {
            Some(byte) => {
                out.push(byte);
                at += 3;
            }
            None => {
                out.push(bytes[at]);
                at += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn body<'a>(request: &'a Request) -> AppResult<&'a [u8]> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err(missing()),
    }
}

#[tauri::command(async)]
pub fn missing_files(state: State<'_, AppState>) -> AppResult<usize> {
    missing_in(&*state.conn()?, &state.files_dir())
}

#[tauri::command(async)]
pub fn add_file(state: State<'_, AppState>, request: Request<'_>) -> AppResult<File> {
    let name = header(&request, "x-name");
    let dir = state.files_dir();
    let file = store(&dir, &name, body(&request)?)?;
    let added = state.conn().and_then(|conn| insert(&conn, &file));
    if added.is_err() {
        let _ = std::fs::remove_file(path(&dir, &file.id)?);
    }
    added.map(|_| file)
}

#[tauri::command(async)]
pub fn read_file(state: State<'_, AppState>, id: String) -> AppResult<Response> {
    let file = find(&*state.conn()?, &id)?.ok_or_else(missing)?;
    Ok(Response::new(content(&state.files_dir(), &file.id)?))
}

#[tauri::command(async)]
pub fn open_link(app: tauri::AppHandle, url: String) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    if !opens(&url) {
        return Err(msg(tr!(
            "This link cannot be opened",
            "Dieser Link lässt sich nicht öffnen"
        )));
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| msg(e.to_string()))
}

fn opens(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    !url.chars().any(|c| c.is_control() || c.is_whitespace())
        && ["https://", "http://", "mailto:"]
            .iter()
            .any(|start| lower.starts_with(start) && lower.len() > start.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{page, state};

    #[test]
    fn a_file_is_kept_with_its_name_and_content() {
        let state = state();
        let conn = state.conn().unwrap();
        let dir = state.files_dir();
        let file = add(&conn, &dir, "../../Photo: garden.PNG", b"pixels").unwrap();
        assert_eq!(file.name, "Photo garden.PNG");
        assert_eq!(file.mime, "image/png");
        assert_eq!(content(&dir, &file.id).unwrap(), b"pixels");
        assert_eq!(wanted(&conn).unwrap()[0].sha256, file.sha256);
        assert!(add(&conn, &dir, "a", b"").is_err());
        for id in ["../x", "", "A/B", "missing"] {
            assert!(content(&dir, id).is_err());
        }
        assert!(path(&dir, "../midashi.db").is_err());
        std::fs::remove_dir_all(&state.dir).unwrap();
    }

    #[test]
    fn only_old_files_nobody_uses_are_removed() {
        let state = state();
        let conn = state.conn().unwrap();
        let dir = state.files_dir();
        let [used, unused, fresh] = ["used.png", "unused.png", "fresh.png"]
            .map(|name| add(&conn, &dir, name, name.as_bytes()).unwrap().id);
        page(&conn, "A", &format!("![x]({FILE}{used})"));
        conn.execute(
            "UPDATE files SET updated_at = '2026-01-01T00:00:00.000Z' WHERE id <> ?1",
            [&fresh],
        )
        .unwrap();
        sweep(&conn, &dir).unwrap();
        let left: Vec<String> = wanted(&conn).unwrap().into_iter().map(|f| f.id).collect();
        assert_eq!(left, [used, fresh.clone()]);
        assert!(dir.join(&unused).exists());
        assert_eq!(for_sync(&conn).unwrap().len(), 3);
        page(&conn, "B", &format!("![x]({FILE}{unused})"));
        for_sync(&conn).unwrap();
        assert_eq!(get_file(&conn, unused.clone()).unwrap().name, "unused.png");
        conn.execute(
            "UPDATE files SET deleted = 1, updated_at = '2026-01-01T00:00:00.000Z' WHERE id = ?1",
            [&fresh],
        )
        .unwrap();
        assert_eq!(for_sync(&conn).unwrap().len(), 2);
        sweep(&conn, &dir).unwrap();
        assert!(!dir.join(fresh).exists());
        assert!(dir.join(unused).exists());
        assert_eq!(missing_in(&conn, &dir).unwrap(), 0);
        std::fs::remove_dir_all(&state.dir).unwrap();
    }

    #[test]
    fn only_web_and_mail_links_are_opened() {
        for good in [
            "https://example.org/a?b=c",
            "HTTP://example.org",
            "mailto:a@example.org",
        ] {
            assert!(opens(good), "{good}");
        }
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "midashi://page/x",
            "https://",
            "smb://nas/share",
            "https://a b",
            "/bin/sh",
        ] {
            assert!(!opens(bad), "{bad}");
        }
    }

    #[test]
    fn names_from_headers_are_decoded() {
        assert_eq!(decode("Gr%C3%BC%C3%9Fe%20100%.png"), "Grüße 100%.png");
        assert_eq!(decode("%"), "%");
    }
}
