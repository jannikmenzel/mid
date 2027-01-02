use std::path::Path;

use mid_core::util::now_ts;
use mid_core::{db, msg, settings, sync, tr, AppError, AppResult, AppState};
use rusqlite::{Connection, OptionalExtension};
use schemars::JsonSchema;
use serde::Serialize;
use serde_json::Value;

use crate::mirror::{self, begin, device, origin, put_note, Refresh};
use crate::vault::{self, hash, id_of, is_note, join, name_of, title_of};
use crate::{folders, search};

const MAX_TEXT: usize = 5_000_000;

#[derive(Debug, Serialize, JsonSchema)]
pub struct Vault {
    pub path: String,
    pub name: String,
    pub notes: Vec<String>,
    pub files: Vec<String>,
    pub folders: Vec<String>,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct Note {
    pub text: String,
    pub version: String,
    pub modified: String,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct Saved {
    pub saved: bool,
    pub version: String,
    pub text: Option<String>,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct Version {
    pub id: i64,
    pub text: String,
    pub origin: &'static str,
    pub written_at: String,
}

fn no_note() -> AppError {
    msg(tr!("This is not a note", "Das ist keine Notiz"))
}

pub fn get_vault(conn: &Connection) -> AppResult<Option<Vault>> {
    let Some(root) = settings::get(conn, vault::KEY)? else {
        return Ok(None);
    };
    let root = Path::new(&root);
    let listing = vault::list(root)?;
    let (notes, files) = listing
        .files
        .into_iter()
        .map(|file| file.path)
        .partition(|path| is_note(path));
    Ok(Some(Vault {
        path: root.to_string_lossy().into_owned(),
        name: root
            .file_name()
            .unwrap_or(root.as_os_str())
            .to_string_lossy()
            .into_owned(),
        notes,
        files,
        folders: listing.folders,
    }))
}

fn obsidian(root: &Path, file: &str, key: &str) -> Option<String> {
    let text = std::fs::read_to_string(root.join(".obsidian").join(file)).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    let folder = value[key].as_str()?.trim_matches('/').to_string();
    (vault::is_plain(&folder) && root.join(&folder).is_dir()).then_some(folder)
}

fn adopt(conn: &Connection, root: &Path) -> AppResult<()> {
    let own = [
        (folders::NOTES, "app.json", "newFileFolderPath"),
        (folders::MEDIA, "app.json", "attachmentFolderPath"),
        (folders::TEMPLATES, "templates.json", "folder"),
    ];
    for (setting, file, key) in own {
        let folder = obsidian(root, file, key).unwrap_or_default();
        settings::set(conn, setting, &folder)?;
    }
    settings::set(conn, folders::TAGS, "")?;
    settings::set(conn, folders::TITLES, "")
}

pub async fn open_vault(state: &AppState, path: String) -> AppResult<Option<Vault>> {
    let conn = state.conn()?;
    if settings::get(&conn, vault::KEY)?.as_deref() != Some(path.as_str()) {
        if sync::is_ready(&state.dir) {
            return Err(msg(tr!(
                "Disconnect the sync before you switch the vault",
                "Trenne den Sync, bevor du den Vault wechselst"
            )));
        }
        let root = Path::new(&path);
        vault::list(root)?;
        let same = mirror::is_same_vault(&conn, root)?;
        if !same {
            db::backup(&conn, "before-folder", 3)?;
        }
        let tx = begin(&conn)?;
        if !same {
            mirror::forget(&tx)?;
            adopt(&tx, root)?;
        }
        settings::set(&tx, vault::KEY, &path)?;
        tx.commit()?;
        sync::forget_state(&state.dir)?;
    }
    mirror::refresh(&conn)?;
    get_vault(&conn)
}

pub fn refresh_vault(conn: &Connection) -> AppResult<Refresh> {
    mirror::refresh(conn)
}

pub fn accept_missing(conn: &Connection) -> AppResult<Refresh> {
    mirror::accept_missing(conn)
}

pub fn list_notes(conn: &Connection) -> AppResult<Vec<String>> {
    Ok(conn
        .prepare("SELECT path FROM notes WHERE deleted = 0 ORDER BY path")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?)
}

pub fn read_note(conn: &Connection, path: String) -> AppResult<Note> {
    if !is_note(&path) {
        return Err(no_note());
    }
    let root = vault::root(conn)?;
    let bytes = std::fs::read(vault::existing(&root, &path)?)?;
    let version = hash(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| {
        msg(tr!(
            "This note is not UTF-8 and stays untouched",
            "Diese Notiz ist kein UTF-8 und bleibt unverändert"
        ))
    })?;
    let modified = conn
        .query_row(
            "SELECT updated_at FROM notes WHERE id = ?1 AND deleted = 0",
            [id_of(&path)],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_else(now_ts);
    Ok(Note {
        text,
        version,
        modified,
    })
}

fn put(conn: &Connection, root: &Path, path: &str, text: &str) -> AppResult<String> {
    if text.len() > MAX_TEXT {
        return Err(msg(tr!("This text is too long", "Dieser Text ist zu lang")));
    }
    vault::write(&vault::target(root, path)?, text.as_bytes())?;
    put_note(conn, path, text, &origin(conn)?, None)?;
    let version = hash(text.as_bytes());
    mirror::note_seen(conn, root, path, &version)?;
    search::refresh(conn)?;
    Ok(version)
}

pub fn save_note(conn: &Connection, path: String, text: String, base: String) -> AppResult<Saved> {
    let tx = begin(conn)?;
    let saved = save(&tx, path, text, base)?;
    tx.commit()?;
    Ok(saved)
}

fn save(conn: &Connection, path: String, text: String, base: String) -> AppResult<Saved> {
    let current = read_note(conn, path.clone())?;
    if current.version != base && current.text != text {
        return Ok(Saved {
            saved: false,
            version: current.version,
            text: Some(current.text),
        });
    }
    let version = match current.text == text {
        true => current.version,
        false => put(conn, &vault::root(conn)?, &path, &text)?,
    };
    Ok(Saved {
        saved: true,
        version,
        text: None,
    })
}

pub fn append_note(conn: &Connection, path: String, text: String) -> AppResult<Saved> {
    let tx = begin(conn)?;
    let current = read_note(&tx, path.clone())?;
    let gap = match current.text.trim_end() {
        "" => "",
        _ if current.text.ends_with("\n\n") => "",
        _ if current.text.ends_with('\n') => "\n",
        _ => "\n\n",
    };
    let next = format!("{}{gap}{}\n", current.text, text.trim_end());
    let saved = save(&tx, path, next, current.version)?;
    tx.commit()?;
    Ok(saved)
}

fn free(root: &Path, folder: &str, title: &str, ending: &str) -> AppResult<String> {
    for count in 1..1000 {
        let name = match count {
            1 => format!("{title}{ending}"),
            _ => format!("{title} {count}{ending}"),
        };
        let path = join(folder, &name);
        if !vault::fresh(root, &path)?.exists() {
            return Ok(path);
        }
    }
    Err(vault::taken(title))
}

pub fn create_note(
    conn: &Connection,
    title: String,
    folder: Option<String>,
    text: Option<String>,
) -> AppResult<String> {
    let tx = begin(conn)?;
    let root = vault::root(&tx)?;
    let folder = match folder {
        Some(folder) => folder,
        None => folders::get(&tx, folders::NOTES)?,
    };
    let title = title.trim();
    let path = match title.is_empty() {
        true => free(&root, &folder, &tr!("Untitled", "Ohne Titel"), ".md")?,
        false => join(&folder, &format!("{title}.md")),
    };
    if vault::named(&root, &path)?.exists() {
        return Err(vault::taken(&path));
    }
    put(&tx, &root, &path, &text.unwrap_or_default())?;
    tx.commit()?;
    Ok(path)
}

pub fn duplicate_note(conn: &Connection, path: String) -> AppResult<String> {
    let tx = begin(conn)?;
    let text = read_note(&tx, path.clone())?.text;
    let root = vault::root(&tx)?;
    let copy = free(&root, vault::folder_of(&path), title_of(&path), ".md")?;
    put(&tx, &root, &copy, &text)?;
    tx.commit()?;
    Ok(copy)
}

pub fn create_folder(conn: &Connection, path: String) -> AppResult<String> {
    let full = vault::named(&vault::root(conn)?, &path)?;
    if full.exists() {
        return Err(vault::taken(&path));
    }
    std::fs::create_dir_all(full)?;
    Ok(path)
}

pub fn move_path(conn: &Connection, from: String, to: String) -> AppResult<String> {
    let root = vault::root(conn)?;
    let from = vault::actual(&root, &from)?;
    if from == to {
        return Ok(to);
    }
    let source = vault::target(&root, &from)?;
    if !source.exists() {
        return Err(msg(tr!("{from} does not exist", "{from} gibt es nicht")));
    }
    let inside = to.starts_with(&format!("{from}/"));
    if inside || (source.is_file() && is_note(&from) != is_note(&to)) {
        return Err(msg(tr!(
            "{from} cannot be moved there",
            "{from} lässt sich nicht dorthin verschieben"
        )));
    }
    let target = vault::fresh(&root, &to)?;
    let renamed = match name_of(&from) == name_of(&to) {
        true => vault::folder_of(&to),
        false => &to,
    };
    if !renamed.is_empty() {
        vault::named(&root, renamed)?;
    }
    let same = target.exists() && target.canonicalize()? == source.canonicalize()?;
    if target.exists() && !same {
        return Err(vault::taken(&to));
    }
    mirror::refresh(conn)?;
    mirror::relocate(conn, &root, &from, &to)?;
    Ok(to)
}

pub fn trash_path(conn: &Connection, path: String) -> AppResult<()> {
    let root = vault::root(conn)?;
    let path = vault::actual(&root, &path)?;
    mirror::refresh(conn)?;
    vault::discard(&vault::target(&root, &path)?)?;
    mirror::drop_below(conn, &path)
}

pub fn list_versions(conn: &Connection, path: String) -> AppResult<Vec<Version>> {
    let own = device(conn)?;
    let elsewhere = mirror::elsewhere(conn)?;
    Ok(conn
        .prepare(
            "SELECT id, text, origin, written_at FROM versions WHERE note_id = ?1 ORDER BY id DESC",
        )?
        .query_map([id_of(&path)], |r| {
            let origin: String = r.get(2)?;
            Ok(Version {
                id: r.get(0)?,
                text: r.get(1)?,
                origin: match origin.as_str() {
                    id if id == own => "this_device",
                    id if id == elsewhere => "other_app",
                    id if id.starts_with("mcp:") => "assistant",
                    _ => "other_device",
                },
                written_at: r.get(3)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

pub fn keep_version(conn: &Connection, path: String, text: String) -> AppResult<()> {
    mirror::keep(conn, &id_of(&path), &text, &origin(conn)?)
}

pub fn free_media_path(conn: &Connection, name: &str) -> AppResult<String> {
    let name: String = name_of(name)
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '|' | '?' | '*' | '\\' | '#' | '^' | '[' | ']' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    let name = name.trim().trim_start_matches('.');
    let (stem, ending) = match name.rsplit_once('.') {
        Some((stem, ending)) => (stem, format!(".{ending}")),
        None => (name, String::new()),
    };
    if is_note(name) || stem.is_empty() {
        return Err(msg(tr!(
            "This file cannot be attached",
            "Diese Datei lässt sich nicht anhängen"
        )));
    }
    let folder = folders::get(conn, folders::MEDIA)?;
    free(&vault::root(conn)?, &folder, stem, &ending)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::Folder;

    fn block<T>(run: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(run)
    }

    #[test]
    fn saving_keeps_every_byte_and_refuses_an_old_base() {
        let folder = Folder::new();
        folder.put("a.md", "# A\r\n\ttext  \r\n");
        let conn = folder.open();
        let note = read_note(&conn, "a.md".into()).unwrap();
        let same = save_note(
            &conn,
            "a.md".into(),
            note.text.clone(),
            note.version.clone(),
        );
        assert!(same.unwrap().saved);
        assert_eq!(folder.text("a.md").unwrap(), "# A\r\n\ttext  \r\n");
        folder.put("a.md", "theirs");
        let clash = save_note(&conn, "a.md".into(), "mine".into(), note.version).unwrap();
        assert!(!clash.saved);
        assert_eq!(clash.text.as_deref(), Some("theirs"));
        assert!(
            save_note(&conn, "a.md".into(), "mine".into(), clash.version)
                .unwrap()
                .saved
        );
        assert_eq!(folder.text("a.md").unwrap(), "mine");
    }

    #[test]
    fn a_deleted_note_is_not_brought_back_by_saving() {
        let folder = Folder::new();
        folder.put("a.md", "a");
        let conn = folder.open();
        let note = read_note(&conn, "a.md".into()).unwrap();
        std::fs::remove_file(folder.0.join("a.md")).unwrap();
        assert!(save_note(&conn, "a.md".into(), "b".into(), note.version).is_err());
        assert!(folder.text("a.md").is_none());
    }

    #[test]
    fn a_new_note_never_replaces_another() {
        let folder = Folder::new();
        folder.put("In/Plan.md", "old");
        let conn = folder.open();
        settings::set(&conn, folders::NOTES, "In").unwrap();
        assert!(
            create_note(&conn, "plan".into(), None, None).is_err() || !cfg!(target_os = "macos")
        );
        assert!(create_note(&conn, "Plan".into(), None, None).is_err());
        assert!(create_note(&conn, "a/../../b".into(), None, None).is_err());
        let first = create_note(&conn, String::new(), None, None).unwrap();
        let second = create_note(&conn, String::new(), None, None).unwrap();
        assert_eq!(
            (first.as_str(), second.as_str()),
            ("In/Untitled.md", "In/Untitled 2.md")
        );
        assert_eq!(
            duplicate_note(&conn, "In/Plan.md".into()).unwrap(),
            "In/Plan 2.md"
        );
        assert_eq!(folder.text("In/Plan.md").unwrap(), "old");
    }

    #[test]
    fn renaming_carries_links_history_and_folders_over() {
        let folder = Folder::new();
        folder.put("A/Old.md", "one");
        folder.put("A/pic.png", "png");
        folder.put("x.md", "[[Old]] [[A/Old|t]] ![[pic.png]]");
        let conn = folder.open();
        let note = read_note(&conn, "A/Old.md".into()).unwrap();
        save_note(&conn, "A/Old.md".into(), "two".into(), note.version).unwrap();
        move_path(&conn, "A/Old.md".into(), "A/New.md".into()).unwrap();
        assert_eq!(
            folder.text("x.md").unwrap(),
            "[[New]] [[New|t]] ![[pic.png]]"
        );
        assert_eq!(
            list_versions(&conn, "A/New.md".into()).unwrap()[0].text,
            "one"
        );
        move_path(&conn, "A".into(), "B/C".into()).unwrap();
        assert_eq!(folder.text("B/C/New.md").unwrap(), "two");
        assert_eq!(list_notes(&conn).unwrap(), ["B/C/New.md", "x.md"]);
        assert!(move_path(&conn, "B".into(), "B/C/D".into()).is_err());
        assert!(move_path(&conn, "x.md".into(), "B/C/New.md".into()).is_err());
        assert!(move_path(&conn, "x.md".into(), "x.txt".into()).is_err());
        assert_eq!(mirror::refresh(&conn).unwrap().missing, 0);
        assert_eq!(list_notes(&conn).unwrap().len(), 2);
    }

    #[test]
    fn a_path_in_another_case_still_carries_links_over() {
        let folder = Folder::new();
        folder.put("Uni/a.md", "a");
        folder.put("x.md", "[[Uni/a]]");
        let conn = folder.open();
        move_path(&conn, "uni/".into(), "Study".into()).unwrap();
        assert_eq!(folder.text("Study/a.md").unwrap(), "a");
        assert!(list_notes(&conn)
            .unwrap()
            .contains(&"Study/a.md".to_string()));
    }

    #[test]
    fn a_folder_that_was_moved_keeps_its_history() {
        let (first, second) = (Folder::new(), Folder::new());
        first.put("a.md", "one");
        second.put("a.md", "two");
        let state = first.state();
        let base = hash(b"one");
        save_note(&state.conn().unwrap(), "a.md".into(), "two".into(), base).unwrap();
        let chosen = [
            (folders::NOTES, "In"),
            (folders::MEDIA, "Media"),
            (folders::TAGS, "[]"),
            (folders::TITLES, "[]"),
        ];
        for (key, value) in chosen {
            settings::set(&state.conn().unwrap(), key, value).unwrap();
        }
        block(open_vault(&state, second.0.to_str().unwrap().to_string())).unwrap();
        let conn = state.conn().unwrap();
        let kept = list_versions(&conn, "a.md".into()).unwrap();
        assert_eq!(kept[0].text, "one");
        assert_eq!(list_notes(&conn).unwrap(), ["a.md"]);
        for (key, value) in chosen {
            assert_eq!(folders::get(&conn, key).unwrap(), value);
        }
    }

    #[test]
    fn a_name_can_change_only_its_case() {
        let folder = Folder::new();
        folder.put("note.md", "text");
        let conn = folder.open();
        move_path(&conn, "note.md".into(), "Note.md".into()).unwrap();
        assert_eq!(list_notes(&conn).unwrap(), ["Note.md"]);
        assert_eq!(get_vault(&conn).unwrap().unwrap().notes, ["Note.md"]);
    }

    #[test]
    fn the_trash_takes_whole_folders_and_keeps_the_history() {
        let folder = Folder::new();
        folder.put("A/a.md", "text");
        folder.put("b.md", "b");
        let conn = folder.open();
        trash_path(&conn, "A".into()).unwrap();
        assert_eq!(list_notes(&conn).unwrap(), ["b.md"]);
        assert_eq!(
            list_versions(&conn, "A/a.md".into()).unwrap()[0].text,
            "text"
        );
        assert!(trash_path(&conn, "../x".into()).is_err());
    }

    #[test]
    fn text_is_appended_with_one_blank_line() {
        let folder = Folder::new();
        folder.put("a.md", "one");
        folder.put("b.md", "");
        let conn = folder.open();
        append_note(&conn, "a.md".into(), "two\n\n".into()).unwrap();
        append_note(&conn, "a.md".into(), "three".into()).unwrap();
        append_note(&conn, "b.md".into(), "one".into()).unwrap();
        assert_eq!(folder.text("a.md").unwrap(), "one\n\ntwo\n\nthree\n");
        assert_eq!(folder.text("b.md").unwrap(), "one\n");
    }

    #[test]
    fn opening_a_folder_takes_over_the_settings_of_obsidian() {
        let (first, second) = (Folder::new(), Folder::new());
        first.put("a.md", "a");
        second.put("Media/p.png", "");
        second.put("b.md", "b");
        second.put(
            ".obsidian/app.json",
            r#"{"attachmentFolderPath":"Media","newFileFolderPath":"../out"}"#,
        );
        let state = first.state();
        let path = second.0.to_str().unwrap().to_string();
        let opened = block(open_vault(&state, path)).unwrap().unwrap();
        assert_eq!(opened.notes, ["b.md"]);
        let conn = state.conn().unwrap();
        assert_eq!(list_notes(&conn).unwrap(), ["b.md"]);
        assert_eq!(folders::get(&conn, folders::MEDIA).unwrap(), "Media");
        assert_eq!(folders::get(&conn, folders::NOTES).unwrap(), "");
        assert_eq!(first.text("a.md").unwrap(), "a");
        assert_eq!(free_media_path(&conn, "x/p.png").unwrap(), "Media/p 2.png");
        assert_eq!(free_media_path(&conn, "a#b.png").unwrap(), "Media/a-b.png");
        assert!(free_media_path(&conn, "a.md").is_err());
    }

    #[test]
    fn a_rename_cannot_break_links_but_old_names_can_still_move() {
        let folder = Folder::new();
        folder.put("Old.md", "x");
        folder.put("Odd #1.md", "y");
        folder.put("S.md", "[[Old]]");
        let conn = folder.open();
        assert!(move_path(&conn, "Old.md".into(), "C# [x].md".into()).is_err());
        assert_eq!(folder.text("S.md").unwrap(), "[[Old]]");
        move_path(&conn, "Odd #1.md".into(), "A/Odd #1.md".into()).unwrap();
        move_path(&conn, "A/Odd #1.md".into(), "Even.md".into()).unwrap();
        assert_eq!(folder.text("Even.md").unwrap(), "y");
    }
}
