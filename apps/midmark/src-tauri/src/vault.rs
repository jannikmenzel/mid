use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use mid_core::{msg, settings, tr, AppError, AppResult};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;

pub const KEY: &str = "vault";

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub path: String,
    pub size: i64,
    pub modified: i64,
}

#[derive(Debug, Default)]
pub struct Listing {
    pub files: Vec<Entry>,
    pub folders: Vec<String>,
}

pub fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub fn hash_file(path: &Path) -> AppResult<String> {
    let mut digest = Sha256::new();
    std::io::copy(&mut std::fs::File::open(path)?, &mut digest)?;
    Ok(format!("{:x}", digest.finalize()))
}

pub fn fold(path: &str) -> String {
    path.nfc().collect::<String>().to_lowercase()
}

pub fn id_of(path: &str) -> String {
    hash(fold(path).as_bytes())[..32].to_string()
}

pub fn is_note(path: &str) -> bool {
    Path::new(path)
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md"))
}

pub fn name_of(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

pub fn folder_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(folder, _)| folder)
}

pub fn title_of(path: &str) -> &str {
    let name = name_of(path);
    if is_note(name) {
        &name[..name.len() - 3]
    } else {
        name
    }
}

pub fn join(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.to_string()
    } else {
        format!("{folder}/{name}")
    }
}

pub fn root(conn: &Connection) -> AppResult<PathBuf> {
    settings::get(conn, KEY)?
        .map(PathBuf::from)
        .ok_or_else(|| msg(tr!("No vault is open", "Es ist kein Vault geöffnet")))
}

fn outside() -> AppError {
    msg(tr!(
        "This file is not in the open vault",
        "Diese Datei liegt nicht im geöffneten Vault"
    ))
}

pub fn taken(path: &str) -> AppError {
    msg(tr!("{path} exists already", "{path} gibt es schon"))
}

pub fn is_plain(path: &str) -> bool {
    !path.is_empty()
        && !path.contains('\\')
        && Path::new(path).components().all(|part| {
            matches!(part, Component::Normal(name) if !name.to_string_lossy().starts_with('.'))
        })
}

fn is_portable(path: &str) -> bool {
    path.split('/').all(|name| {
        !name.trim().is_empty()
            && name.len() <= 240
            && name == name.trim()
            && !name.ends_with('.')
            && !name
                .chars()
                .any(|c| c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
    })
}

pub fn target(root: &Path, path: &str) -> AppResult<PathBuf> {
    if !is_plain(path) {
        return Err(outside());
    }
    let full = root.join(path);
    let mut known = full.as_path();
    while std::fs::symlink_metadata(known).is_err() {
        known = known.parent().ok_or_else(outside)?;
    }
    if !known.canonicalize()?.starts_with(root.canonicalize()?) {
        return Err(outside());
    }
    Ok(full)
}

pub fn fresh(root: &Path, path: &str) -> AppResult<PathBuf> {
    if !is_portable(path) {
        return Err(msg(tr!(
            "This name contains characters that files cannot have: < > : \" | ? *",
            "Dieser Name enthält Zeichen, die in Dateinamen nicht gehen: < > : \" | ? *"
        )));
    }
    target(root, path)
}

pub fn named(root: &Path, path: &str) -> AppResult<PathBuf> {
    let full = fresh(root, path)?;
    let mut place = root.to_path_buf();
    for name in path.split('/') {
        place.push(name);
        if name.contains(['#', '^', '[', ']']) && !place.exists() {
            return Err(msg(tr!(
                "Links do not work with these characters in a name: # ^ [ ]",
                "Mit diesen Zeichen im Namen funktionieren Links nicht: # ^ [ ]"
            )));
        }
    }
    Ok(full)
}

pub fn existing(root: &Path, path: &str) -> AppResult<PathBuf> {
    let full = target(root, path)?;
    if full.is_file() {
        Ok(full)
    } else {
        Err(msg(tr!("{path} does not exist", "{path} gibt es nicht")))
    }
}

fn stat(root: &Path, path: String) -> std::io::Result<Entry> {
    let meta = std::fs::metadata(root.join(&path))?;
    let modified = meta
        .modified()?
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as i64);
    Ok(Entry {
        path,
        size: meta.len() as i64,
        modified,
    })
}

pub fn look(root: &Path, path: &str) -> AppResult<Entry> {
    Ok(stat(root, path.to_string())?)
}

fn walk(root: &Path, folder: &str, found: &mut Listing) -> std::io::Result<()> {
    for entry in std::fs::read_dir(root.join(folder))? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str().filter(|name| !name.starts_with('.')) else {
            continue;
        };
        let path = join(folder, name);
        let kind = entry.file_type()?;
        if kind.is_dir() {
            walk(root, &path, found)?;
            found.folders.push(path);
        } else if kind.is_file() {
            match stat(root, path) {
                Ok(entry) => found.files.push(entry),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e),
            }
        }
    }
    Ok(())
}

pub fn list(root: &Path) -> AppResult<Listing> {
    let mut found = Listing::default();
    walk(root, "", &mut found).map_err(|e| {
        msg(tr!(
            "The folder {} cannot be read: {e}",
            "Der Ordner {} lässt sich nicht lesen: {e}",
            root.display()
        ))
    })?;
    found
        .files
        .sort_by_cached_key(|entry| entry.path.to_lowercase());
    found.folders.sort_by_cached_key(|path| path.to_lowercase());
    Ok(found)
}

pub fn write(path: &Path, bytes: &[u8]) -> AppResult<()> {
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder)?;
    }
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let draft = path.with_file_name(format!(".{}.midmark", &hash(name.as_bytes())[..16]));
    let result = (|| -> std::io::Result<()> {
        match std::fs::remove_file(&draft) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
        let mut file = std::fs::File::options()
            .write(true)
            .create_new(true)
            .open(&draft)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        if let Ok(meta) = std::fs::metadata(path) {
            std::fs::set_permissions(&draft, meta.permissions())?;
        }
        std::fs::rename(&draft, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&draft);
    }
    Ok(result?)
}

pub fn is_writable(path: &str) -> bool {
    !cfg!(windows) || is_portable(path)
}

pub fn actual(root: &Path, path: &str) -> AppResult<String> {
    let path = path.trim_end_matches('/');
    let id = id_of(path);
    let listing = list(root)?;
    Ok(listing
        .files
        .into_iter()
        .map(|file| file.path)
        .chain(listing.folders)
        .find(|real| id_of(real) == id)
        .unwrap_or_else(|| path.to_string()))
}

pub fn drop_empty(root: &Path, file: &Path) {
    for folder in file.ancestors().skip(1) {
        if folder == root || !folder.starts_with(root) || std::fs::remove_dir(folder).is_err() {
            return;
        }
    }
}

#[cfg(test)]
pub fn discard(path: &Path) -> AppResult<()> {
    if path.is_dir() {
        std::fs::remove_dir_all(path)?;
    } else {
        std::fs::remove_file(path)?;
    }
    Ok(())
}

#[cfg(not(test))]
pub fn discard(path: &Path) -> AppResult<()> {
    #[allow(unused_mut)]
    let mut bin = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        bin.set_delete_method(DeleteMethod::NsFileManager);
    }
    bin.delete(path).map_err(|e| {
        msg(tr!(
            "{} could not be moved to the trash: {e}",
            "{} ließ sich nicht in den Papierkorb legen: {e}",
            path.display()
        ))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::Folder;

    #[test]
    fn a_listing_has_notes_files_and_folders_but_nothing_hidden() {
        let folder = Folder::new();
        folder.put("Notes/a.md", "a");
        folder.put("Notes/plan.pdf", "%PDF");
        folder.put(".obsidian/app.md", "hidden");
        std::fs::create_dir(folder.0.join("Empty")).unwrap();
        let found = list(&folder.0).unwrap();
        let paths: Vec<&str> = found.files.iter().map(|e| e.path.as_str()).collect();
        assert_eq!(paths, ["Notes/a.md", "Notes/plan.pdf"]);
        assert_eq!(found.folders, ["Empty", "Notes"]);
    }

    #[test]
    fn an_id_ignores_case_and_the_unicode_form() {
        assert_eq!(id_of("Notes/Ärger.md"), id_of("notes/A\u{308}RGER.md"));
        assert_ne!(id_of("a.md"), id_of("b.md"));
    }

    #[cfg(unix)]
    #[test]
    fn writing_does_not_follow_a_planted_link() {
        let (folder, other) = (Folder::new(), Folder::new());
        other.put("secret", "untouched");
        let draft = format!(".{}.midmark", &hash(b"a.md")[..16]);
        std::os::unix::fs::symlink(other.0.join("secret"), folder.0.join(&draft)).unwrap();
        write(&folder.0.join("a.md"), b"text").unwrap();
        assert_eq!(folder.text("a.md").unwrap(), "text");
        assert!(!folder.0.join("a.md").is_symlink());
        assert!(!folder.0.join(&draft).exists());
        assert_eq!(other.text("secret").unwrap(), "untouched");
    }

    #[test]
    fn paths_outside_the_folder_are_refused() {
        let folder = Folder::new();
        folder.put("Notes/a.md", "a");
        for path in [
            "",
            "/etc/hosts",
            "../x.md",
            "Notes/../../x.md",
            ".obsidian/app.md",
            "a\\b.md",
        ] {
            assert!(target(&folder.0, path).is_err(), "{path}");
        }
        assert!(existing(&folder.0, "Notes").is_err());
        assert!(existing(&folder.0, "Notes/a.md").is_ok());
        for name in ["a?.md", "a:b.md", " .md", "x./y.md", "a\n.md"] {
            assert!(fresh(&folder.0, name).is_err(), "{name}");
        }
        assert!(fresh(&folder.0, "New/Ärger & Co.md").is_ok());
    }

    #[test]
    fn new_names_leave_out_what_links_cannot_hold() {
        let folder = Folder::new();
        folder.put("C#/a.md", "a");
        for name in ["C# [x].md", "a^b.md", "F#/a.md", "C#/b#.md"] {
            assert!(named(&folder.0, name).is_err(), "{name}");
        }
        assert!(named(&folder.0, "C#/b.md").is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_folder_is_refused() {
        let folder = Folder::new();
        std::os::unix::fs::symlink("/etc", folder.0.join("out")).unwrap();
        assert!(target(&folder.0, "out/hosts").is_err());
        assert!(target(&folder.0, "out/new.md").is_err());
        assert!(list(&folder.0).unwrap().files.is_empty());
    }

    #[test]
    fn writing_replaces_the_file_and_leaves_no_draft() {
        let folder = Folder::new();
        folder.put("a.md", "old");
        write(&folder.0.join("a.md"), b"new\r\n").unwrap();
        assert_eq!(std::fs::read(folder.0.join("a.md")).unwrap(), b"new\r\n");
        assert_eq!(std::fs::read_dir(&folder.0).unwrap().count(), 1);
    }
}
