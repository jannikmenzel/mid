use mid_core::{msg, tr, AppResult, AppState};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;

use crate::{notes, vault};

const MAX_FILE: usize = 500 * 1024 * 1024;

const DOCUMENTS: &[&str] = &[
    "pdf", "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "heic", "tif", "tiff", "mp3", "m4a",
    "wav", "ogg", "flac", "mp4", "mov", "webm", "mkv", "txt", "csv", "json", "tex", "bib", "doc",
    "docx", "odt", "rtf", "xls", "xlsx", "ods", "ppt", "pptx", "odp", "pages", "numbers", "key",
    "epub", "zip", "md",
];

#[tauri::command(async)]
pub fn read_file(state: State<'_, AppState>, path: String) -> AppResult<Response> {
    let root = vault::root(&*state.conn()?)?;
    Ok(Response::new(std::fs::read(vault::existing(
        &root, &path,
    )?)?))
}

#[tauri::command(async)]
pub fn add_file(state: State<'_, AppState>, request: Request<'_>) -> AppResult<String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(msg("missing file content"));
    };
    if bytes.len() > MAX_FILE {
        return Err(msg(tr!(
            "This file is too large",
            "Diese Datei ist zu groß"
        )));
    }
    let name = request
        .headers()
        .get("x-name")
        .and_then(|name| name.to_str().ok())
        .map(crate::links::decode)
        .unwrap_or_default();
    let conn = state.conn()?;
    let path = notes::free_media_path(&conn, &name)?;
    vault::write(&vault::fresh(&vault::root(&conn)?, &path)?, bytes)?;
    Ok(path)
}

fn opens(path: &str) -> bool {
    path.rsplit_once('.')
        .is_some_and(|(_, ending)| DOCUMENTS.contains(&ending.to_lowercase().as_str()))
}

#[tauri::command(async)]
pub fn open_file(app: tauri::AppHandle, state: State<'_, AppState>, path: String) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    let root = vault::root(&*state.conn()?)?;
    let full = vault::existing(&root, &path)?;
    let opener = app.opener();
    match opens(&path) {
        true => opener.open_path(full.to_string_lossy(), None::<&str>),
        false => opener.reveal_item_in_dir(full),
    }
    .map_err(|e| msg(e.to_string()))
}

#[tauri::command(async)]
pub fn reveal_file(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    let root = vault::root(&*state.conn()?)?;
    app.opener()
        .reveal_item_in_dir(vault::target(&root, &path)?)
        .map_err(|e| msg(e.to_string()))
}

fn is_web(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    !url.chars().any(|c| c.is_control() || c.is_whitespace())
        && ["https://", "http://", "mailto:"]
            .iter()
            .any(|start| lower.starts_with(start) && lower.len() > start.len())
}

#[tauri::command(async)]
pub fn open_link(app: tauri::AppHandle, url: String) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    if !is_web(&url) {
        return Err(msg(tr!(
            "This link cannot be opened",
            "Dieser Link lässt sich nicht öffnen"
        )));
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| msg(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_addresses_are_links() {
        assert!(is_web("https://example.com"));
        for url in [
            "file:///etc/hosts",
            "javascript:alert(1)",
            "https://",
            "https://a b",
        ] {
            assert!(!is_web(url), "{url}");
        }
    }

    #[test]
    fn programs_are_shown_in_their_folder_instead_of_started() {
        assert!(opens("a/b.PDF"));
        for path in ["a.command", "a.app", "a.exe", "a.html", "noending"] {
            assert!(!opens(path), "{path}");
        }
    }
}
