use std::path::{Path, PathBuf};

use rusqlite::Connection;

use crate::config::{Config, Hooks, McpConfig, McpHooks, SyncKind, UpdaterConfig};
use crate::db::{AppState, Migration};
use crate::error::AppResult;

fn seed(conn: &Connection) -> AppResult<()> {
    conn.execute("INSERT INTO seeded (note) VALUES ('once')", [])?;
    Ok(())
}

pub const MIGRATIONS: &[Migration] = &[
    Migration::sql("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);"),
    Migration::with_data(
        "ALTER TABLE items ADD COLUMN tag TEXT NOT NULL DEFAULT 'none'; CREATE TABLE seeded (note TEXT NOT NULL);",
        seed,
    ),
    Migration::sql(
        "CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE marks (id TEXT PRIMARY KEY, note_id TEXT NOT NULL REFERENCES notes(id), updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);",
    ),
    Migration::sql("ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;"),
];

pub mod items {
    use rusqlite::{params, Connection};
    use serde::{Deserialize, Serialize};

    use crate::db::AppState;
    use crate::error::{msg, AppResult};

    #[derive(Debug, Serialize, Deserialize, schemars::JsonSchema)]
    pub struct ItemInput {
        pub id: Option<i64>,
        pub name: String,
        pub tag: String,
    }

    pub fn list_items(conn: &Connection) -> AppResult<Vec<String>> {
        Ok(super::item_names(conn))
    }

    pub fn save_item(conn: &Connection, input: ItemInput) -> AppResult<i64> {
        if input.name.trim().is_empty() {
            return Err(msg("name is missing"));
        }
        match input.id {
            Some(id) => {
                conn.execute(
                    "UPDATE items SET name = ?2, tag = ?3 WHERE id = ?1",
                    params![id, input.name, input.tag],
                )?;
                Ok(id)
            }
            None => {
                conn.execute(
                    "INSERT INTO items (name, tag) VALUES (?1, ?2)",
                    params![input.name, input.tag],
                )?;
                Ok(conn.last_insert_rowid())
            }
        }
    }

    pub fn delete_item(conn: &Connection, id: i64) -> AppResult<()> {
        conn.execute("DELETE FROM items WHERE id = ?1", [id])?;
        Ok(())
    }

    pub async fn count_items(state: &AppState) -> AppResult<i64> {
        Ok(state
            .conn()?
            .query_row("SELECT COUNT(*) FROM items", [], |r| r.get(0))?)
    }

    pub async fn echo(text: String) -> AppResult<String> {
        Ok(text)
    }
}

pub mod commands {
    use super::items::ItemInput;
    use crate::settings::McpAccess;

    crate::commands! {
        read items::list_items() -> Vec<String>, "Lists item names.";
        write items::save_item(input: ItemInput) -> i64, "Creates or updates an item.";
        delete items::delete_item(id: i64) -> (), "Deletes an item.";
        #[state] read items::count_items() -> i64, "Counts items.";
        #[stateless] add items::echo(text: String) -> String, "Returns the text.";
        app settings::save_mcp_access(access: McpAccess) -> McpAccess, "Saves the MCP access.";

        @extra { ping }
    }

    #[tauri::command]
    pub fn ping() -> String {
        "pong".into()
    }
}

fn hide_count(state: &crate::db::AppState, name: &str) -> Option<String> {
    let hide = crate::settings::get(&*state.conn().ok()?, "hide_count")
        .ok()
        .flatten()
        .is_some();
    (hide && name == "count_items").then(|| "Counting is turned off.".to_string())
}

pub static CONFIG: Config = Config {
    name: "Test App",
    slug: "test-app",
    identifier: "app.mid.test",
    version: "0.1.0",
    migrations: MIGRATIONS,
    sync: SyncKind::Database { untracked: &[] },
    mcp: McpConfig {
        instructions: "Test App keeps items.",
        tools: commands::TOOLS,
        dispatch: commands::dispatch,
        full_writes: &[crate::config::FullWrite::new("save_item", "input")],
        access_options: &["private"],
        hooks: McpHooks {
            hidden: Some(hide_count),
            before: None,
            after: None,
            note: None,
        },
    },
    updater: UpdaterConfig {
        latest: "",
        apk: "",
        changelog: "",
    },
    hooks: Hooks {
        after_open: None,
        after_restore: None,
        before_sync: None,
        after_sync: None,
        quit: None,
    },
};

pub fn init() {
    crate::config::init(&CONFIG);
}

pub fn state() -> AppState {
    init();
    AppState::new(
        crate::db::open_in_memory().expect("in-memory db"),
        std::env::temp_dir(),
    )
}

pub fn add_item(conn: &Connection, name: &str) {
    conn.execute("INSERT INTO items (name) VALUES (?1)", [name])
        .unwrap();
}

pub fn item_names(conn: &Connection) -> Vec<String> {
    conn.prepare("SELECT name FROM items ORDER BY name")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

pub struct TempDir(PathBuf);

impl TempDir {
    pub fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("mid-{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
