use std::path::Path;

use rusqlite::{params, Connection};
use serde_json::{json, Value};

use crate::db::AppState;
use crate::error::AppResult;

const PIN_KEY: &str = "app_pin";
const TOUCH_ID_KEY: &str = "touch_id";
const LOCK_FILE: &str = "lock.json";

pub fn move_lock_to_file(state: &AppState) -> AppResult<()> {
    move_lock(&*state.conn()?, &state.dir)
}

fn move_lock(conn: &Connection, dir: &Path) -> AppResult<()> {
    let Some(raw) = mid_core::settings::get(conn, PIN_KEY)? else {
        return Ok(());
    };
    let target = dir.join(LOCK_FILE);
    let pin = serde_json::from_str::<Value>(&raw).ok();
    if let Some(pin) = pin.filter(|_| !target.exists()) {
        let biometrics = mid_core::settings::get(conn, TOUCH_ID_KEY)?.as_deref() == Some("true");
        let tmp = dir.join(format!("{LOCK_FILE}.tmp"));
        std::fs::write(
            &tmp,
            serde_json::to_vec(&json!({ "pin": pin, "biometrics": biometrics }))?,
        )?;
        std::fs::rename(tmp, &target)?;
    }
    conn.execute(
        "DELETE FROM settings WHERE key IN (?1, ?2)",
        params![PIN_KEY, TOUCH_ID_KEY],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lock_file(dir: &Path) -> Value {
        serde_json::from_slice(&std::fs::read(dir.join(LOCK_FILE)).unwrap()).unwrap()
    }

    #[test]
    fn the_pin_moves_from_the_database_into_the_lock_file() {
        let dir = tempfile::tempdir().unwrap();
        let conn = crate::db::open_in_memory().unwrap();
        let pin = json!({ "salt": "s", "hash": "h" });
        mid_core::settings::set(&conn, PIN_KEY, &pin.to_string()).unwrap();
        mid_core::settings::set(&conn, TOUCH_ID_KEY, "true").unwrap();

        move_lock(&conn, dir.path()).unwrap();
        assert_eq!(
            lock_file(dir.path()),
            json!({ "pin": pin, "biometrics": true })
        );
        assert_eq!(mid_core::settings::get(&conn, PIN_KEY).unwrap(), None);
        assert_eq!(mid_core::settings::get(&conn, TOUCH_ID_KEY).unwrap(), None);

        move_lock(&conn, dir.path()).unwrap();
        assert_eq!(
            lock_file(dir.path())["pin"],
            pin,
            "nothing left to move, the file stays"
        );
    }

    #[test]
    fn an_existing_lock_file_wins_over_an_old_pin() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join(LOCK_FILE),
            r#"{"pin":{"salt":"new","hash":"new"}}"#,
        )
        .unwrap();
        let conn = crate::db::open_in_memory().unwrap();
        mid_core::settings::set(&conn, PIN_KEY, r#"{"salt":"old","hash":"old"}"#).unwrap();

        move_lock(&conn, dir.path()).unwrap();
        assert_eq!(lock_file(dir.path())["pin"]["salt"], "new");
        assert_eq!(mid_core::settings::get(&conn, PIN_KEY).unwrap(), None);
    }
}
