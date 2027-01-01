use mid_core::{settings, AppResult};
use rusqlite::Connection;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

const KEY: &str = "formulas";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Formulas {
    pub on: bool,
    pub shortcuts: String,
}

pub fn get_formulas(conn: &Connection) -> AppResult<Formulas> {
    let stored = settings::get(conn, KEY)?.and_then(|text| serde_json::from_str(&text).ok());
    Ok(stored.unwrap_or(Formulas {
        on: true,
        shortcuts: String::new(),
    }))
}

pub fn save_formulas(conn: &Connection, formulas: Formulas) -> AppResult<Formulas> {
    settings::set(conn, KEY, &serde_json::to_string(&formulas)?)?;
    get_formulas(conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn help_with_formulas_is_on_until_it_is_turned_off() {
        crate::init();
        let conn = mid_core::db::open_in_memory().unwrap();
        assert!(get_formulas(&conn).unwrap().on);
        let off = Formulas {
            on: false,
            shortcuts: "al \\alpha".into(),
        };
        assert_eq!(save_formulas(&conn, off.clone()).unwrap(), off);
    }
}
