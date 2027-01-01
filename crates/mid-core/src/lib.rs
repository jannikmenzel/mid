extern crate self as mid_core;

#[cfg(all(target_os = "android", not(debug_assertions)))]
mod android;
pub mod commands;
pub mod config;
pub mod db;
#[cfg(desktop)]
pub mod desktop;
pub mod download;
pub mod error;
pub mod i18n;
pub mod leave;
pub mod lock;
pub mod mcp;
pub mod mcp_setup;
pub mod records;
pub mod runtime;
pub mod schedule;
pub mod seal;
pub mod secrets;
pub mod settings;
pub mod sync;
pub mod updater;
pub mod util;

pub use config::{
    config, init, Config, FullWrite, Hooks, McpConfig, McpHooks, SyncKind, Untracked, UpdaterConfig,
};
pub use db::{AppState, Migration};
pub use error::{msg, AppError, AppResult};
pub use runtime::{builder, on_event, setup};

#[doc(hidden)]
pub mod __private {
    pub use schemars;
    pub use serde;
    pub use serde_json;
    pub use tauri;
}

#[cfg(test)]
pub(crate) mod testing;
#[cfg(test)]
pub(crate) use testing::items;
