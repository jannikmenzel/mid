use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};

use mid_core::records::{check_row, stamp};
use mid_core::util::{fold, new_id};
use mid_core::{msg, tr, AppError, AppResult, AppState};
use rusqlite::types::Value as Cell;
use rusqlite::{params_from_iter, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::ipc::{Request, Response};
use tauri::State;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::files::{self, clean_name, decode, File, FILE, MAX_FILE};
use crate::pages::{self, NewPage, MAX_TEXT};
use crate::rows::{begin, EARLY};
use crate::search::PAGE;
use crate::spaces;
use crate::types;

const INDEX: &str = "midashi.json";
const FORMAT: i64 = 1;
const MAX_ENTRIES: usize = 50_000;
const MAX_TOTAL: u64 = 2 * 1024 * 1024 * 1024;
const MAX_LINK: usize = 2048;
const TABLES: &[&str] = &[
    "spaces",
    "types",
    "properties",
    "type_properties",
    "views",
    "files",
    "pages",
    "page_values",
    "nav",
];

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Imported {
    pub pages: usize,
    pub files: usize,
    pub skipped: usize,
}

#[derive(Serialize, Deserialize)]
struct Index {
    format: i64,
    paths: HashMap<String, String>,
    tables: HashMap<String, Vec<Map<String, Value>>>,
}

fn unreadable() -> AppError {
    msg(tr!(
        "This file could not be read",
        "Diese Datei ließ sich nicht lesen"
    ))
}

fn columns(conn: &Connection, table: &str) -> AppResult<Vec<String>> {
    Ok(conn
        .prepare("SELECT name FROM pragma_table_info(?1) WHERE name <> 'deleted' ORDER BY cid")?
        .query_map([table], |r| r.get(0))?
        .collect::<Result<_, _>>()?)
}

fn dump(conn: &Connection, table: &str) -> AppResult<Vec<Map<String, Value>>> {
    let columns = columns(conn, table)?;
    let live = "SELECT id FROM pages WHERE deleted = 0 AND trashed_at IS NULL";
    let filter = match table {
        "pages" => " AND trashed_at IS NULL".to_string(),
        "page_values" => format!(" AND page_id IN ({live})"),
        _ => String::new(),
    };
    let mut stmt = conn.prepare(&format!(
        "SELECT {} FROM {table} WHERE deleted = 0{filter} ORDER BY id",
        columns.join(", ")
    ))?;
    let rows = stmt
        .query_map([], |r| {
            columns
                .iter()
                .enumerate()
                .map(|(i, name)| {
                    let value = match r.get(i)? {
                        Cell::Null => Value::Null,
                        Cell::Integer(v) => json!(v),
                        Cell::Real(v) => json!(v),
                        Cell::Text(v) => json!(v),
                        Cell::Blob(_) => Value::Null,
                    };
                    Ok((name.clone(), value))
                })
                .collect()
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

fn unique(taken: &mut HashSet<String>, folder: &str, stem: &str, ending: &str) -> String {
    let mut n = 1;
    loop {
        let suffix = if n == 1 {
            String::new()
        } else {
            format!(" {n}")
        };
        let path = format!("{folder}{stem}{suffix}{ending}");
        if taken.insert(fold(&path)) {
            return path;
        }
        n += 1;
    }
}

fn stem_of(title: &str) -> String {
    let short: String = clean_name(&title.replace(['/', '\\'], " "))
        .chars()
        .take(80)
        .collect();
    short.trim().trim_end_matches('.').to_string()
}

fn encode(path: &str) -> String {
    path.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'/' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn relative(from: &str, to: &str) -> String {
    let up = "../".repeat(from.matches('/').count());
    encode(&format!("{up}{to}"))
}

fn ends(text: &str, marks: &[u8]) -> Option<usize> {
    text.bytes().take(MAX_LINK).position(|b| marks.contains(&b))
}

fn bare(text: &str) -> Option<usize> {
    let mut open = 0;
    text.bytes().take(MAX_LINK).position(|b| match b {
        b'(' => {
            open += 1;
            false
        }
        b')' if open > 0 => {
            open -= 1;
            false
        }
        b => matches!(b, b')' | b' ' | b'\n'),
    })
}

pub fn relink(markdown: &str, mut swap: impl FnMut(&str) -> Option<String>) -> String {
    let mut out = String::with_capacity(markdown.len());
    let mut rest = markdown;
    while let Some(at) = rest.find("](") {
        let start = at + 2;
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        let end = if rest.starts_with('<') {
            ends(rest, b">").map(|end| (1, end, end + 1))
        } else {
            bare(rest).map(|end| (0, end, end))
        };
        let Some((from, to, after)) = end else {
            continue;
        };
        if let Some(target) = swap(&rest[from..to]) {
            out.push_str(&target);
            rest = &rest[after..];
        }
    }
    out.push_str(rest);
    out
}

fn yaml_key(name: &str) -> String {
    if name
        .chars()
        .all(|c| c.is_alphanumeric() || c == ' ' || c == '_' || c == '-')
        && !name.starts_with(['-', ' '])
        && !name.is_empty()
    {
        name.to_string()
    } else {
        json!(name).to_string()
    }
}

fn front_matter(
    page: &pages::Page,
    kinds: &[types::Type],
    titles: &HashMap<String, String>,
) -> String {
    let mut lines = vec![format!("title: {}", json!(page.summary.title))];
    if let Some(kind) = kinds
        .iter()
        .find(|t| Some(&t.id) == page.summary.type_id.as_ref())
    {
        lines.push(format!("type: {}", json!(kind.name)));
    }
    for entry in &page.values {
        let property = &entry.property;
        let readable = |value: &Value| -> Value {
            let id = value.as_str().unwrap_or_default();
            property
                .options
                .iter()
                .find(|o| o.id == id)
                .map(|o| json!(o.name))
                .or_else(|| {
                    titles
                        .get(id)
                        .filter(|_| property.kind == types::Kind::Relation)
                        .map(|t| json!(t))
                })
                .unwrap_or_else(|| value.clone())
        };
        let value = match &entry.value {
            Value::Null => continue,
            Value::Array(list) => Value::Array(list.iter().map(readable).collect()),
            one => readable(one),
        };
        lines.push(format!("{}: {value}", yaml_key(&property.name)));
    }
    format!("---\n{}\n---\n\n", lines.join("\n"))
}

pub struct Export {
    texts: Vec<(String, String)>,
    attached: Vec<(String, String)>,
    index: Index,
}

pub fn collect(conn: &Connection) -> AppResult<Export> {
    let kinds = types::list_types(conn, None)?;
    let pages = pages::list_pages(conn, None, false)?;
    let mut taken = HashSet::from([INDEX.to_string()]);
    let mut paths: HashMap<String, String> = HashMap::new();
    let mut titles: HashMap<String, String> = HashMap::new();
    for page in &pages {
        let folder = kinds
            .iter()
            .find(|t| Some(&t.id) == page.type_id.as_ref())
            .map(|t| format!("{}/", stem_of(&t.name)))
            .unwrap_or_default();
        let path = unique(&mut taken, &folder, &stem_of(&page.title), ".md");
        paths.insert(page.id.clone(), path);
        titles.insert(page.id.clone(), page.title.clone());
    }
    let mut attached: Vec<(String, String)> = Vec::new();
    for file in files::wanted(conn)? {
        let file = files::get_file(conn, file.id)?;
        let name = clean_name(&file.name);
        let (stem, ending) = match name.rsplit_once('.') {
            Some((stem, ending)) => (stem.to_string(), format!(".{ending}")),
            None => (name.clone(), String::new()),
        };
        let path = unique(&mut taken, "files/", &stem, &ending);
        paths.insert(format!("file:{}", file.id), path.clone());
        attached.push((file.id, path));
    }

    let mut texts = Vec::new();
    for page in &pages {
        let page = pages::get_page(conn, page.id.clone())?;
        let path = &paths[&page.summary.id];
        let text = relink(&page.markdown, |target| {
            let key = match target.strip_prefix(PAGE) {
                Some(id) => id.to_string(),
                None => format!("file:{}", target.strip_prefix(FILE)?),
            };
            paths.get(&key).map(|to| relative(path, to))
        });
        let head = front_matter(&page, &kinds, &titles);
        texts.push((path.clone(), head + &text));
    }
    let tables = TABLES
        .iter()
        .map(|table| Ok((table.to_string(), dump(conn, table)?)))
        .collect::<AppResult<_>>()?;
    Ok(Export {
        texts,
        attached,
        index: Index {
            format: FORMAT,
            paths,
            tables,
        },
    })
}

pub fn pack(export: Export, dir: &Path) -> AppResult<Vec<u8>> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default();
    for (path, text) in export.texts {
        zip.start_file(path, options).map_err(|_| unreadable())?;
        zip.write_all(text.as_bytes())?;
    }
    let mut total = 0u64;
    for (id, path) in export.attached {
        if let Ok(bytes) = files::content(dir, &id) {
            total += bytes.len() as u64;
            if total > MAX_TOTAL {
                return Err(msg(tr!(
                    "The attachments are larger than 2 GB, that does not fit into one export",
                    "Die Anhänge sind größer als 2 GB, das passt nicht in einen Export"
                )));
            }
            zip.start_file(path, options).map_err(|_| unreadable())?;
            zip.write_all(&bytes)?;
        }
    }
    zip.start_file(INDEX, options).map_err(|_| unreadable())?;
    zip.write_all(&serde_json::to_vec_pretty(&export.index)?)?;
    Ok(zip.finish().map_err(|_| unreadable())?.into_inner())
}

fn split_front_matter(text: &str) -> (&str, &str) {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some(rest) = text
        .strip_prefix("---\n")
        .or_else(|| text.strip_prefix("---\r\n"))
    else {
        return ("", text);
    };
    let mut at = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end() == "---" {
            let after = &rest[at + line.len()..];
            let after = after
                .strip_prefix("\r\n")
                .or_else(|| after.strip_prefix('\n'))
                .unwrap_or(after);
            return (&rest[..at], after);
        }
        at += line.len();
    }
    ("", text)
}

struct Archive {
    entries: Vec<(String, Vec<u8>)>,
}

impl Archive {
    fn open(bytes: &[u8]) -> AppResult<Self> {
        let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|_| unreadable())?;
        if zip.len() > MAX_ENTRIES {
            return Err(unreadable());
        }
        let mut entries = Vec::new();
        let mut total = 0u64;
        for i in 0..zip.len() {
            let entry = zip.by_index(i).map_err(|_| unreadable())?;
            if entry.is_dir() || entry.enclosed_name().is_none() {
                continue;
            }
            let name = entry.name().replace('\\', "/");
            if name.starts_with("__MACOSX/") || name.rsplit('/').next() == Some(".DS_Store") {
                continue;
            }
            let mut body = Vec::new();
            entry
                .take(MAX_FILE as u64 + 1)
                .read_to_end(&mut body)
                .map_err(|_| unreadable())?;
            total += body.len() as u64;
            if body.len() > MAX_FILE || total > MAX_TOTAL {
                return Err(msg(tr!(
                    "The archive is too large",
                    "Das Archiv ist zu groß"
                )));
            }
            entries.push((name, body));
        }
        Ok(Self { entries })
    }

    fn get(&self, path: &str) -> Option<&[u8]> {
        self.entries
            .iter()
            .find(|(name, _)| name == path)
            .map(|(_, body)| body.as_slice())
    }
}

fn exists(conn: &Connection, table: &str, id: &str, touched: bool) -> AppResult<bool> {
    Ok(conn.query_row(
        &format!(
            "SELECT COUNT(*) > 0 FROM {table} WHERE id = ?1 AND deleted = 0 AND NOT (?2 AND updated_at = ?3)"
        ),
        (id, touched, EARLY),
        |r| r.get(0),
    )?)
}

fn removed(conn: &Connection, table: &str, id: &str) -> AppResult<bool> {
    Ok(conn.query_row(
        &format!("SELECT COUNT(*) > 0 FROM {table} WHERE id = ?1 AND deleted = 1"),
        [id],
        |r| r.get(0),
    )?)
}

fn resolve(from: &str, target: &str) -> Option<String> {
    let target = decode(target.split(['#', '?']).next().unwrap_or_default());
    if target.is_empty() || target.contains("://") || target.starts_with('/') {
        return None;
    }
    let mut parts: Vec<&str> = from.split('/').collect();
    parts.pop();
    for part in target.split('/') {
        match part {
            "." | "" => {}
            ".." => {
                parts.pop()?;
            }
            part => parts.push(part),
        }
    }
    Some(parts.join("/"))
}

fn valid_id(id: &str) -> bool {
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, ':' | '/' | '_' | '-');
    !id.is_empty() && id.len() <= 200 && id.chars().all(plain)
}

fn restore(
    conn: &Connection,
    dir: &Path,
    archive: &Archive,
    index: Index,
    written: &mut Vec<PathBuf>,
) -> AppResult<Imported> {
    if index.format != FORMAT {
        return Err(msg(tr!(
            "This export comes from a newer version of Midashi",
            "Dieser Export stammt aus einer neueren Version von Midashi"
        )));
    }
    let mut done = Imported::default();
    let targets: HashMap<&str, String> = index
        .paths
        .iter()
        .map(|(key, path)| {
            let link = match key.strip_prefix("file:") {
                Some(id) => format!("{FILE}{id}"),
                None => format!("{PAGE}{key}"),
            };
            (path.as_str(), link)
        })
        .collect();
    let now = stamp(None);
    let mut fresh: HashSet<String> = HashSet::new();
    for table in TABLES {
        let known = columns(conn, table)?;
        for row in index.tables.get(*table).into_iter().flatten() {
            let id = row.get("id").and_then(Value::as_str).unwrap_or_default();
            let owner = row.get("page_id").and_then(Value::as_str);
            let early = row.get("updated_at").and_then(Value::as_str) == Some(EARLY)
                && !removed(conn, table, id)?;
            let touched = !early && *table != "pages";
            if !valid_id(id) {
                return Err(unreadable());
            }
            if exists(conn, table, id, touched)? || owner.is_some_and(|o| !fresh.contains(o)) {
                if *table == "pages" {
                    done.skipped += 1;
                }
                continue;
            }
            if *table == "files" {
                let content = index
                    .paths
                    .get(&format!("file:{id}"))
                    .and_then(|path| archive.get(path));
                let Some(content) = content else { continue };
                let name = row.get("name").and_then(Value::as_str).unwrap_or_default();
                let target = files::path(dir, id)?;
                if !target.exists() {
                    written.push(target);
                }
                files::write(dir, id, content)?;
                files::insert(conn, &File::of(id, name, content))?;
                done.files += 1;
                continue;
            }
            let previous: Option<String> = conn
                .query_row(
                    &format!("SELECT updated_at FROM {table} WHERE id = ?1"),
                    [id],
                    |r| r.get(0),
                )
                .optional()?;
            let changed = match &previous {
                Some(previous) => stamp(Some(previous)),
                None => now.clone(),
            };
            let mut names = Vec::new();
            let mut cells = Vec::new();
            for name in &known {
                let Some(value) = row.get(name) else { continue };
                names.push(name.as_str());
                cells.push(match value {
                    _ if name == "updated_at" && !early => Cell::Text(changed.clone()),
                    Value::String(text) => Cell::Text(text.clone()),
                    Value::Number(number) => Cell::Integer(number.as_i64().unwrap_or_default()),
                    Value::Bool(on) => Cell::Integer(i64::from(*on)),
                    _ => Cell::Null,
                });
            }
            let slots: Vec<String> = (1..=names.len()).map(|i| format!("?{i}")).collect();
            conn.execute(
                &format!(
                    "INSERT OR REPLACE INTO {table} ({}) VALUES ({})",
                    names.join(", "),
                    slots.join(", ")
                ),
                params_from_iter(cells),
            )
            .map_err(|_| unreadable())?;
            check_row(conn, table, id).map_err(|_| unreadable())?;
            if *table == "pages" {
                let path = index.paths.get(id).ok_or_else(unreadable)?;
                let text = archive.get(path).ok_or_else(unreadable)?;
                let text = std::str::from_utf8(text).map_err(|_| unreadable())?;
                let text = relink(split_front_matter(text).1, |target| {
                    targets.get(resolve(path, target)?.as_str()).cloned()
                });
                pages::put_body(conn, id, &text)?;
                fresh.insert(id.to_string());
                done.pages += 1;
            }
        }
    }
    let home = spaces::or_first(conn, None)?;
    for table in ["pages", "types", "properties"] {
        let lost: Vec<String> = conn
            .prepare(&format!(
                "SELECT id FROM {table} WHERE deleted = 0 AND space_id NOT IN (SELECT id FROM spaces)"
            ))?
            .query_map([], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        for id in lost {
            spaces::move_to(conn, table, &id, &home)?;
        }
    }
    Ok(done)
}

fn without_code(stem: &str) -> &str {
    match stem.rsplit_once(' ') {
        Some((name, code)) if code.len() == 32 && code.chars().all(|c| c.is_ascii_hexdigit()) => {
            name
        }
        _ => stem,
    }
}

fn title_and_text(path: &str, text: &str) -> (String, String) {
    let file = path.rsplit('/').next().unwrap_or(path);
    let stem = without_code(file.rsplit_once('.').map_or(file, |(stem, _)| stem));
    let (head, body) = split_front_matter(text);
    let titled = head.lines().find_map(|line| {
        let value = line.strip_prefix("title:")?.trim();
        let value = serde_json::from_str::<String>(value).unwrap_or_else(|_| value.into());
        Some(value.trim_matches(['"', '\'']).to_string()).filter(|v| !v.is_empty())
    });
    let start = body.trim_start_matches(['\n', '\r']);
    let (first, rest) = start.split_once('\n').unwrap_or((start, ""));
    let heading = first.trim_end().strip_prefix("# ").map(str::trim);
    let title = titled
        .or_else(|| heading.map(String::from))
        .unwrap_or_else(|| stem.to_string());
    if heading == Some(title.as_str()) {
        let rest = rest.trim_start_matches(['\n', '\r']);
        let kept = if head.is_empty() {
            String::new()
        } else {
            format!("---\n{head}---\n\n")
        };
        return (title, format!("{kept}{rest}"));
    }
    (title, text.trim_start_matches('\u{feff}').to_string())
}

fn adopt(
    conn: &Connection,
    dir: &Path,
    archive: &Archive,
    space_id: Option<&str>,
    written: &mut Vec<PathBuf>,
) -> AppResult<Imported> {
    let mut done = Imported::default();
    let mut notes: Vec<(&str, String, String, String)> = Vec::new();
    let mut targets: HashMap<&str, String> = HashMap::new();
    let mut by_name: HashMap<String, String> = HashMap::new();
    for (path, body) in &archive.entries {
        let ending = path.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
        if !matches!(ending.as_deref(), Some("md" | "markdown")) {
            continue;
        }
        let Some(text) = std::str::from_utf8(body)
            .ok()
            .filter(|text| text.len() <= MAX_TEXT)
        else {
            done.skipped += 1;
            continue;
        };
        let (title, text) = title_and_text(path, text);
        let id = new_id();
        targets.insert(path, format!("{PAGE}{id}"));
        by_name.insert(fold(&title), id.clone());
        notes.push((path, id, title, text));
    }
    let mut linked: HashSet<String> = HashSet::new();
    for (path, _, _, text) in &notes {
        relink(text, |target| {
            linked.insert(resolve(path, target)?);
            None
        });
    }
    for (path, body) in &archive.entries {
        if linked.contains(path) && !targets.contains_key(path.as_str()) && !body.is_empty() {
            let file = files::add(conn, dir, path, body)?;
            written.push(files::path(dir, &file.id)?);
            targets.insert(path, format!("{FILE}{}", file.id));
            done.files += 1;
        }
    }
    for (path, id, title, text) in &notes {
        let text = relink(text, |target| {
            targets.get(resolve(path, target)?.as_str()).cloned()
        });
        let text = wiki_links(&text, &by_name);
        pages::insert(
            conn,
            id,
            NewPage {
                title: title.clone(),
                markdown: Some(text),
                space_id: space_id.map(Into::into),
                ..Default::default()
            },
        )?;
        done.pages += 1;
    }
    Ok(done)
}

fn wiki_links(text: &str, by_name: &HashMap<String, String>) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("[[") {
        let embedded = rest[..at].ends_with('!');
        let inner = &rest[at + 2..];
        let end = ends(inner, b"]\n").filter(|end| inner[*end..].starts_with("]]"));
        let page = end.filter(|_| !embedded).and_then(|end| {
            let (name, label) = inner[..end].split_once('|').unwrap_or((&inner[..end], ""));
            let name = name.split('#').next().unwrap_or_default().trim();
            let id = by_name.get(&fold(name))?;
            let label = if label.is_empty() { name } else { label };
            Some((end, format!("[{label}]({PAGE}{id})")))
        });
        match page {
            Some((end, link)) => {
                out.push_str(&rest[..at]);
                out.push_str(&link);
                rest = &inner[end + 2..];
            }
            None => {
                out.push_str(&rest[..at + 2]);
                rest = inner;
            }
        }
    }
    out.push_str(rest);
    out
}

fn unpack(name: &str, bytes: &[u8]) -> AppResult<Archive> {
    if bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(b"PK\x05\x06") {
        return Archive::open(bytes);
    }
    Ok(Archive {
        entries: vec![(clean_name(name), bytes.to_vec())],
    })
}

fn import(
    conn: &Connection,
    dir: &Path,
    archive: &Archive,
    space_id: Option<&str>,
) -> AppResult<Imported> {
    let mut written = Vec::new();
    let done = import_all(conn, dir, archive, space_id, &mut written);
    if done.is_err() {
        for path in written {
            let _ = std::fs::remove_file(path);
        }
    }
    done
}

fn import_all(
    conn: &Connection,
    dir: &Path,
    archive: &Archive,
    space_id: Option<&str>,
    written: &mut Vec<PathBuf>,
) -> AppResult<Imported> {
    let tx = begin(conn)?;
    let done = match archive.get(INDEX) {
        Some(index) => {
            let index = serde_json::from_slice(index).map_err(|_| unreadable())?;
            restore(&tx, dir, archive, index, written)?
        }
        None => adopt(&tx, dir, archive, space_id, written)?,
    };
    if done == Imported::default() {
        return Err(msg(tr!(
            "There are no Markdown files in here",
            "Hier sind keine Markdown-Dateien drin"
        )));
    }
    tx.commit()?;
    Ok(done)
}

impl File {
    fn of(id: &str, name: &str, content: &[u8]) -> Self {
        use sha2::{Digest, Sha256};
        let name = clean_name(name);
        Self {
            id: id.into(),
            mime: files::mime_of(&name).into(),
            name,
            size: content.len() as i64,
            sha256: format!("{:x}", Sha256::digest(content)),
        }
    }
}

#[tauri::command(async)]
pub fn export_pages(state: State<'_, AppState>) -> AppResult<Response> {
    let export = collect(&*state.conn()?)?;
    Ok(Response::new(pack(export, &state.files_dir())?))
}

#[tauri::command(async)]
pub fn import_pages(state: State<'_, AppState>, request: Request<'_>) -> AppResult<Imported> {
    let name = files::header(&request, "x-name");
    let archive = unpack(&name, files::body(&request)?)?;
    let space = files::header(&request, "x-space");
    let space = Some(space.as_str()).filter(|id| !id.is_empty());
    import(&*state.conn()?, &state.files_dir(), &archive, space)
}

#[cfg(desktop)]
#[tauri::command(async)]
pub fn save_download(app: tauri::AppHandle, request: Request<'_>) -> AppResult<bool> {
    use tauri_plugin_dialog::DialogExt;
    let name = clean_name(&files::header(&request, "x-name"));
    let Some(path) = app
        .dialog()
        .file()
        .set_file_name(name)
        .blocking_save_file()
        .and_then(|path| path.into_path().ok())
    else {
        return Ok(false);
    };
    std::fs::write(path, files::body(&request)?)?;
    Ok(true)
}

#[cfg(mobile)]
#[tauri::command]
pub fn save_download() -> AppResult<bool> {
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{page, state, text_of, typed};
    use crate::values;

    fn export(conn: &Connection, dir: &Path) -> AppResult<Vec<u8>> {
        pack(collect(conn)?, dir)
    }

    fn import(
        conn: &Connection,
        dir: &Path,
        name: &str,
        bytes: &[u8],
        space_id: Option<&str>,
    ) -> AppResult<Imported> {
        super::import(conn, dir, &unpack(name, bytes)?, space_id)
    }

    fn zip(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        for (name, text) in entries {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    fn content(conn: &Connection) -> Vec<Vec<Map<String, Value>>> {
        TABLES
            .iter()
            .chain(&["bodies"])
            .map(|table| {
                let mut rows = dump(conn, table).unwrap();
                for row in &mut rows {
                    row.remove("updated_at");
                    row.remove("origin");
                }
                rows
            })
            .collect()
    }

    #[test]
    fn an_export_can_be_read_back_without_loss() {
        let first = state();
        let conn = first.conn().unwrap();
        let dir = first.files_dir();
        let garden = typed(&conn, "Garden: plan/2026", "project");
        let twin = typed(&conn, "Garden: plan/2026", "project");
        let photo = files::add(&conn, &dir, "Photo one.png", b"pixels").unwrap();
        files::add(&conn, &dir, "photo one.png", b"other").unwrap();
        let note = page(
            &conn,
            "",
            &format!(
                "---\nown: front matter\n---\n\n[Garden]({PAGE}{garden}) and [twin](<{PAGE}{twin}>)\n\n![Photo]({FILE}{})\n\n[gone]({PAGE}missing) [web](https://example.org/a.md)\n\n```\n](x\n```\n",
                photo.id
            ),
        );
        page(
            &conn,
            "Diary",
            "Dug the beds\n\n[Tasks](midashi://database/block-1)",
        );
        spaces::save_space(
            &conn,
            spaces::SpaceInput {
                id: Some(spaces::MAIN.into()),
                name: "Allotment".into(),
                icon: Some("sprout".into()),
                home: Some(garden.clone()),
            },
        )
        .unwrap();
        spaces::save_nav(
            &conn,
            spaces::NavInput {
                id: None,
                space_id: spaces::MAIN.into(),
                parent: None,
                kind: spaces::NavKind::Page,
                target: Some(garden.clone()),
                name: None,
            },
        )
        .unwrap();
        values::set_value(&conn, garden.clone(), "status".into(), json!("doing")).unwrap();
        values::set_value(&conn, note.clone(), "project".into(), json!([garden, twin])).unwrap();
        conn.execute(
            "UPDATE types SET template = 'Steps', updated_at = '2026-03-01T00:00:00.000Z' WHERE id = 'task'",
            [],
        )
        .unwrap();
        types::delete_property(&conn, "website".into()).unwrap();
        let bytes = export(&conn, &dir).unwrap();

        let second = AppState::new(
            crate::testing::empty(),
            std::env::temp_dir().join(format!("midashi-{}", new_id())),
        );
        let other = second.conn().unwrap();
        let done = import(&other, &second.files_dir(), "a.zip", &bytes, None).unwrap();
        assert_eq!(
            done,
            Imported {
                pages: 4,
                files: 2,
                skipped: 0
            }
        );
        let original = content(&conn);
        let normal: Vec<_> = original
            .into_iter()
            .map(|rows| {
                rows.into_iter()
                    .map(|mut row| {
                        if let Some(Value::String(text)) = row.get_mut("markdown") {
                            *text = text
                                .replace(&format!("(<{PAGE}{twin}>)"), &format!("({PAGE}{twin})"));
                        }
                        row
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
        assert_eq!(content(&other), normal);
        assert_eq!(
            files::content(&second.files_dir(), &photo.id).unwrap(),
            b"pixels"
        );
        let again = import(&other, &second.files_dir(), "a.zip", &bytes, None).unwrap();
        assert_eq!(
            again,
            Imported {
                pages: 0,
                files: 0,
                skipped: 4
            }
        );
        for state in [&first, &second] {
            std::fs::remove_dir_all(&state.dir).unwrap();
        }
    }

    #[test]
    fn exported_pages_are_readable_markdown() {
        let state = state();
        let conn = state.conn().unwrap();
        let garden = typed(&conn, "Garden", "project");
        let dig = typed(&conn, "Dig", "task");
        let base = pages::get_page(&conn, dig.clone()).unwrap().version;
        pages::save_body(
            &conn,
            dig.clone(),
            format!("See [Garden]({PAGE}{garden})."),
            base,
        )
        .unwrap();
        values::set_value(&conn, dig.clone(), "status".into(), json!("todo")).unwrap();
        values::set_value(&conn, dig, "project".into(), json!([garden])).unwrap();
        let archive = Archive::open(&export(&conn, &state.files_dir()).unwrap()).unwrap();
        assert_eq!(
            std::str::from_utf8(archive.get("Task/Dig.md").unwrap()).unwrap(),
            "---\ntitle: \"Dig\"\ntype: \"Task\"\nStatus: \"To do\"\nProject: [\"Garden\"]\n---\n\nSee [Garden](../Project/Garden.md)."
        );
    }

    #[test]
    fn foreign_markdown_keeps_links_images_and_front_matter() {
        let state = state();
        let conn = state.conn().unwrap();
        let bytes = zip(&[
            ("Notes/Trip 0123456789abcdef0123456789abcdef.md", "# Trip\n\nSee [list](../List.md), [[List|the list]], [[Nowhere]] and ![](pic%20one.png)"),
            ("List.md", "---\ntags: [a]\n---\n# List\n- tent"),
            ("Notes/pic one.png", "pixels"),
            ("Notes/unused.png", "pixels"),
            ("../evil.md", "x"),
        ]);
        let done = import(&conn, &state.files_dir(), "a.zip", &bytes, None).unwrap();
        assert_eq!(
            done,
            Imported {
                pages: 2,
                files: 1,
                skipped: 0
            }
        );
        let pages = pages::list_pages(&conn, None, false).unwrap();
        let id = |title: &str| pages.iter().find(|p| p.title == title).unwrap().id.clone();
        let file = files::wanted(&conn).unwrap()[0].id.clone();
        let list = id("List");
        assert_eq!(
            text_of(&conn, &id("Trip")),
            format!("See [list]({PAGE}{list}), [the list]({PAGE}{list}), [[Nowhere]] and ![]({FILE}{file})")
        );
        assert_eq!(text_of(&conn, &list), "---\ntags: [a]\n---\n\n- tent");
        std::fs::remove_dir_all(&state.dir).unwrap();
    }

    #[test]
    fn a_single_markdown_file_becomes_a_page() {
        let state = state();
        let conn = state.conn().unwrap();
        import(&conn, &state.files_dir(), "Ideas.md", b"One\n\nTwo", None).unwrap();
        let page = &pages::list_pages(&conn, None, false).unwrap()[0];
        assert_eq!(page.title, "Ideas");
        assert_eq!(text_of(&conn, &page.id), "One\n\nTwo");
        for wrong in [&b"PK broken"[..], &zip(&[("a.txt", "x")])] {
            assert!(import(&conn, &state.files_dir(), "a.zip", wrong, None).is_err());
        }
        assert!(import(&conn, &state.files_dir(), "a.txt", b"x", None).is_err());
    }

    #[test]
    fn endless_links_do_not_stall_the_import() {
        let state = state();
        let conn = state.conn().unwrap();
        let text = "](<[[".repeat(40_000);
        import(&conn, &state.files_dir(), "a.md", text.as_bytes(), None).unwrap();
        let _ = std::fs::remove_dir_all(&state.dir);
    }

    #[test]
    fn a_damaged_export_leaves_nothing_behind() {
        let state = state();
        let conn = state.conn().unwrap();
        for index in [
            "{}",
            r#"{"format":9,"paths":{},"tables":{}}"#,
            r#"{"format":1,"paths":{},"tables":{"pages":[{"id":"a","title":"A","created_at":"x","updated_at":"x"}]}}"#,
            r#"{"format":1,"paths":{},"tables":{"types":[{"id":"a","name":"A","position":"x","updated_at":"2026-01-01T00:00:00.000Z"}]}}"#,
            r#"{"format":1,"paths":{"a)":"x"},"tables":{"pages":[{"id":"a)","title":"A","created_at":"x","updated_at":"x"}]}}"#,
            r#"{"format":1,"paths":{"file:../x":"x"},"tables":{"files":[{"id":"../x","name":"A"}]}}"#,
        ] {
            let bytes = zip(&[(INDEX, index), ("x", "y")]);
            assert!(
                import(&conn, &state.files_dir(), "a.zip", &bytes, None).is_err(),
                "{index}"
            );
        }
        assert!(pages::list_pages(&conn, None, false).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&state.dir);
    }

    #[test]
    fn links_may_contain_parentheses() {
        let mut seen = Vec::new();
        relink("![](Shot%20(1).png) and [a](b.md) (c)", |target| {
            seen.push(target.to_string());
            None
        });
        assert_eq!(seen, ["Shot%20(1).png", "b.md"]);
    }

    #[test]
    fn a_text_that_starts_like_a_zip_is_a_text() {
        let state = state();
        let conn = state.conn().unwrap();
        let done = import(&conn, &state.files_dir(), "PKM.md", b"PKM is short", None).unwrap();
        assert_eq!(done.pages, 1);
    }
}
