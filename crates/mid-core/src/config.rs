use std::path::Path;
use std::sync::OnceLock;

use rusqlite::Connection;
use serde_json::Value;

use crate::commands::ToolSpec;
use crate::db::{AppState, Migration};
use crate::error::AppResult;

pub struct Config {
    pub name: &'static str,
    pub slug: &'static str,
    pub identifier: &'static str,
    pub version: &'static str,
    pub migrations: &'static [Migration],
    pub sync: SyncKind,
    pub mcp: McpConfig,
    pub updater: UpdaterConfig,
    pub hooks: Hooks,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Untracked {
    Rows(&'static str, &'static str),
    Columns(&'static str, &'static [&'static str]),
}

#[derive(Clone, Copy, Debug)]
pub enum SyncKind {
    Database {
        untracked: &'static [Untracked],
    },
    Archive {
        skip: &'static [&'static str],
        untracked: &'static [Untracked],
    },
    Records {
        tables: &'static [&'static str],
        files: Option<FileList>,
        encrypted: bool,
    },
}

pub type FileList = fn(&Connection) -> AppResult<Vec<SyncFile>>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SyncFile {
    pub id: String,
    pub sha256: String,
}

impl SyncKind {
    pub const fn records(tables: &'static [&'static str]) -> Self {
        SyncKind::Records {
            tables,
            files: None,
            encrypted: false,
        }
    }

    pub fn encrypted(&self) -> bool {
        matches!(
            self,
            SyncKind::Records {
                encrypted: true,
                ..
            }
        )
    }
}

pub struct McpConfig {
    pub instructions: &'static str,
    pub tools: &'static [ToolSpec],
    pub dispatch: fn(&AppState, &str, Value) -> Result<Value, String>,
    pub full_writes: &'static [FullWrite],
    pub access_options: &'static [&'static str],
    pub hooks: McpHooks,
}

#[derive(Clone, Copy, Debug)]
pub struct FullWrite {
    pub tool: &'static str,
    pub arg: &'static str,
    pub key: Option<&'static str>,
    pub optional: &'static [&'static str],
}

impl FullWrite {
    pub const fn new(tool: &'static str, arg: &'static str) -> Self {
        Self {
            tool,
            arg,
            key: Some("id"),
            optional: &[],
        }
    }

    pub const fn key(self, key: &'static str) -> Self {
        Self {
            key: Some(key),
            ..self
        }
    }

    pub const fn always(self) -> Self {
        Self { key: None, ..self }
    }

    pub const fn optional(self, optional: &'static [&'static str]) -> Self {
        Self { optional, ..self }
    }
}

pub type HideTool = fn(&AppState, &str) -> Option<String>;
pub type BeforeCall = fn(&AppState, &str, &mut Value) -> Option<String>;
pub type AfterCall = fn(&AppState, &str, &Value, &mut Value) -> Result<(), String>;
pub type ExtraNote = fn(&AppState) -> Option<String>;

#[derive(Default)]
pub struct McpHooks {
    pub hidden: Option<HideTool>,
    pub before: Option<BeforeCall>,
    pub after: Option<AfterCall>,
    pub note: Option<ExtraNote>,
}

pub struct UpdaterConfig {
    pub latest: &'static str,
    pub apk: &'static str,
    pub changelog: &'static str,
}

#[derive(Default)]
pub struct Hooks {
    pub after_open: Option<fn(&Connection) -> AppResult<()>>,
    pub after_restore: Option<fn(&Connection, &Path) -> AppResult<()>>,
    pub quit: Option<fn(&tauri::AppHandle)>,
}

static CONFIG: OnceLock<&'static Config> = OnceLock::new();

pub fn init(config: &'static Config) {
    let _ = CONFIG.set(config);
}

pub fn config() -> &'static Config {
    CONFIG
        .get()
        .copied()
        .expect("mid_core::init must run before the app starts")
}

impl Config {
    pub fn db_file(&self) -> String {
        format!("{}.db", self.slug)
    }

    pub fn mcp_binary(&self) -> String {
        if cfg!(windows) {
            format!("{}-mcp.exe", self.slug)
        } else {
            format!("{}-mcp", self.slug)
        }
    }

    pub fn data_dir_env(&self) -> String {
        format!("{}_DATA_DIR", self.slug.to_uppercase().replace('-', "_"))
    }
}
