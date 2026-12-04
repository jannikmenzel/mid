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
pub enum SyncKind {
    Database,
    Archive { skip: &'static [&'static str] },
}

pub struct McpConfig {
    pub instructions: &'static str,
    pub tools: &'static [ToolSpec],
    pub dispatch: fn(&AppState, &str, Value) -> Result<Value, String>,
    pub full_writes: &'static [(&'static str, &'static str)],
    pub hooks: McpHooks,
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
