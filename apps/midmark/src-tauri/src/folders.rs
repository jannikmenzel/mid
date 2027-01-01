use mid_core::{settings, AppResult};
use rusqlite::Connection;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::vault;

pub const NOTES: &str = "folder_notes";
pub const MEDIA: &str = "folder_media";
pub const TEMPLATES: &str = "folder_templates";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Folders {
    pub notes: String,
    pub media: String,
    pub templates: String,
}

pub fn get(conn: &Connection, key: &str) -> AppResult<String> {
    Ok(settings::get(conn, key)?.unwrap_or_default())
}

pub fn get_folders(conn: &Connection) -> AppResult<Folders> {
    Ok(Folders {
        notes: get(conn, NOTES)?,
        media: get(conn, MEDIA)?,
        templates: get(conn, TEMPLATES)?,
    })
}

pub fn save_folders(conn: &Connection, folders: Folders) -> AppResult<Folders> {
    let root = vault::root(conn)?;
    for (key, folder) in [
        (NOTES, folders.notes),
        (MEDIA, folders.media),
        (TEMPLATES, folders.templates),
    ] {
        if !folder.is_empty() {
            vault::target(&root, &folder)?;
        }
        settings::set(conn, key, &folder)?;
    }
    get_folders(conn)
}
