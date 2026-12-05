use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::AppResult;

pub fn get(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![key],
            |r| r.get(0),
        )
        .optional()?)
}

pub fn set(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn flag(conn: &Connection, key: &str, default: bool) -> AppResult<bool> {
    Ok(match get(conn, key)?.as_deref() {
        Some("1") => true,
        Some("0") => false,
        _ => default,
    })
}

pub fn set_flag(conn: &Connection, key: &str, on: bool) -> AppResult<()> {
    set(conn, key, if on { "1" } else { "0" })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, schemars::JsonSchema)]
pub struct CoreSettings {
    pub language: String,
    #[serde(default = "enabled")]
    pub check_updates: bool,
    #[serde(default)]
    pub onboarded: bool,
}

fn enabled() -> bool {
    true
}

pub fn language(conn: &Connection) -> AppResult<String> {
    Ok(match get(conn, "language")?.as_deref() {
        Some("de") => "de".into(),
        _ => "en".into(),
    })
}

pub fn get_settings(conn: &Connection) -> AppResult<CoreSettings> {
    Ok(CoreSettings {
        language: language(conn)?,
        check_updates: flag(conn, "check_updates", true)?,
        onboarded: flag(conn, "onboarded", false)?,
    })
}

pub fn save_settings(conn: &Connection, settings: CoreSettings) -> AppResult<CoreSettings> {
    let language = if settings.language == "de" {
        "de"
    } else {
        "en"
    };
    set(conn, "language", language)?;
    set_flag(conn, "check_updates", settings.check_updates)?;
    if settings.onboarded {
        set_flag(conn, "onboarded", true)?;
    }
    crate::i18n::set_language(language);
    get_settings(conn)
}

const MCP_KEY: &str = "mcp_access";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, schemars::JsonSchema)]
pub struct McpAccess {
    pub read_only: bool,
    #[serde(flatten)]
    pub options: BTreeMap<String, bool>,
}

impl McpAccess {
    pub fn locked() -> Self {
        Self {
            read_only: true,
            options: option_keys()
                .iter()
                .map(|key| (key.to_string(), true))
                .collect(),
        }
    }

    pub fn is(&self, option: &str) -> bool {
        self.options.get(option).copied().unwrap_or(false)
    }

    fn known(mut self) -> Self {
        let mut options = BTreeMap::new();
        for &key in option_keys() {
            options.insert(key.to_string(), self.options.remove(key).unwrap_or(false));
        }
        self.options = options;
        self
    }
}

fn option_keys() -> &'static [&'static str] {
    crate::config::config().mcp.access_options
}

pub fn get_mcp_access(conn: &Connection) -> AppResult<McpAccess> {
    Ok(match get(conn, MCP_KEY)? {
        None => McpAccess::default().known(),
        Some(json) => serde_json::from_str::<McpAccess>(&json)
            .map(McpAccess::known)
            .unwrap_or_else(|_| McpAccess::locked()),
    })
}

pub fn save_mcp_access(conn: &Connection, access: McpAccess) -> AppResult<McpAccess> {
    let access = access.known();
    set(conn, MCP_KEY, &serde_json::to_string(&access)?)?;
    Ok(access)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing;

    #[test]
    fn settings_round_trip() {
        let state = testing::state();
        let conn = state.conn().unwrap();
        let s = get_settings(&conn).unwrap();
        assert_eq!(s.language, "en");
        assert!(s.check_updates);
        assert!(!s.onboarded);
        let saved = save_settings(
            &conn,
            CoreSettings {
                language: "fr".into(),
                check_updates: false,
                onboarded: true,
            },
        )
        .unwrap();
        assert_eq!(saved.language, "en", "unknown languages fall back");
        assert!(!saved.check_updates);
        assert!(saved.onboarded);
        save_settings(
            &conn,
            CoreSettings {
                onboarded: false,
                ..saved
            },
        )
        .unwrap();
        assert!(
            get_settings(&conn).unwrap().onboarded,
            "onboarding stays done"
        );
    }

    #[test]
    fn mcp_access_defaults_to_full_and_locks_down_when_broken() {
        let state = testing::state();
        let conn = state.conn().unwrap();
        let open = get_mcp_access(&conn).unwrap();
        assert!(!open.read_only && !open.is("private"));
        let mut access = McpAccess {
            read_only: true,
            ..McpAccess::default()
        };
        access.options.insert("private".into(), true);
        access.options.insert("unknown".into(), true);
        let saved = save_mcp_access(&conn, access).unwrap();
        assert!(saved.read_only && saved.is("private"));
        assert!(!saved.options.contains_key("unknown"), "only known options");
        assert_eq!(get_mcp_access(&conn).unwrap(), saved);
        set(&conn, MCP_KEY, "broken").unwrap();
        assert_eq!(get_mcp_access(&conn).unwrap(), McpAccess::locked());
        assert!(McpAccess::locked().is("private"));
    }

    #[test]
    fn mcp_access_is_stored_flat() {
        let state = testing::state();
        let conn = state.conn().unwrap();
        set(&conn, MCP_KEY, r#"{"read_only":false,"private":true}"#).unwrap();
        let access = get_mcp_access(&conn).unwrap();
        assert!(access.is("private"));
        assert_eq!(
            serde_json::to_value(&access).unwrap(),
            serde_json::json!({ "read_only": false, "private": true })
        );
    }
}
