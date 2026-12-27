use mid_core::error::{msg, AppError, AppResult};
use mid_core::util::new_id;
use mid_core::{records, tr};
use rusqlite::{params, Connection};
use serde::Serialize;

use crate::diary::check_date;

#[derive(Debug, PartialEq, Serialize)]
pub struct Water {
    pub id: String,
    pub date: String,
    pub ml: i64,
}

const MAX_ML: i64 = 5_000;

fn not_found() -> AppError {
    msg(tr!("Water entry not found", "Wassereintrag nicht gefunden"))
}

pub fn list_water(conn: &Connection, date: String) -> AppResult<Vec<Water>> {
    check_date(&date)?;
    let list = conn
        .prepare(
            "SELECT id, date, ml FROM water
             WHERE deleted = 0 AND date = ?1 ORDER BY updated_at, rowid",
        )?
        .query_map([&date], |r| {
            Ok(Water {
                id: r.get(0)?,
                date: r.get(1)?,
                ml: r.get(2)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(list)
}

pub fn add_water(conn: &Connection, date: String, ml: i64) -> AppResult<String> {
    check_date(&date)?;
    if !(1..=MAX_ML).contains(&ml) {
        return Err(msg(tr!(
            "The amount has to be between 1 and 5000 ml",
            "Die Menge muss zwischen 1 und 5000 ml liegen"
        )));
    }
    let id = new_id();
    conn.execute(
        "INSERT INTO water (id, date, ml, updated_at) VALUES (?1, ?2, ?3, ?4)",
        params![id, date, ml, records::stamp(None)],
    )?;
    Ok(id)
}

pub fn delete_water(conn: &Connection, id: String) -> AppResult<()> {
    if records::tombstone(conn, "water", &id, &[])? {
        Ok(())
    } else {
        Err(not_found())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mid_core::sync::{Local, Records};
    use mid_core::{AppState, SyncKind};

    const DATE: &str = "2026-03-01";

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn add(conn: &Connection, ml: i64) -> String {
        add_water(conn, DATE.into(), ml).unwrap()
    }

    fn amounts(conn: &Connection) -> Vec<i64> {
        list_water(conn, DATE.into())
            .unwrap()
            .into_iter()
            .map(|w| w.ml)
            .collect()
    }

    #[test]
    fn entries_of_a_day_are_listed_oldest_first() {
        let conn = conn();
        add(&conn, 200);
        add(&conn, 500);
        add_water(&conn, "2026-03-02".into(), 300).unwrap();
        assert_eq!(amounts(&conn), [200, 500]);
    }

    #[test]
    fn the_order_follows_the_time_of_adding_not_of_arrival() {
        let conn = conn();
        add(&conn, 200);
        conn.execute(
            "INSERT INTO water (id, date, ml, updated_at) VALUES ('other', ?1, 300, '2000-01-01T00:00:00.000Z')",
            [DATE],
        )
        .unwrap();
        assert_eq!(amounts(&conn), [300, 200]);
    }

    #[test]
    fn a_deleted_entry_leaves_the_day_and_stays_as_a_tombstone() {
        let conn = conn();
        let id = add(&conn, 200);
        let stamp = |conn: &Connection| -> (i64, String) {
            conn.query_row("SELECT deleted, updated_at FROM water", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap()
        };
        let before = stamp(&conn);
        delete_water(&conn, id.clone()).unwrap();
        let after = stamp(&conn);
        assert!(amounts(&conn).is_empty());
        assert_eq!(after.0, 1);
        assert!(after.1 > before.1);
        assert!(delete_water(&conn, id).is_err());
        assert!(delete_water(&conn, "missing".into()).is_err());
    }

    #[test]
    fn amounts_and_dates_are_checked() {
        let conn = conn();
        for ml in [i64::MIN, -200, 0, 5_001, i64::MAX] {
            assert!(add_water(&conn, DATE.into(), ml).is_err(), "{ml}");
        }
        assert!(add_water(&conn, "2026-02-30".into(), 200).is_err());
        assert!(list_water(&conn, "today".into()).is_err());
        add(&conn, 1);
        add(&conn, 5_000);
        assert_eq!(amounts(&conn), [1, 5_000]);
    }

    #[test]
    fn water_from_two_devices_adds_up_after_a_merge() {
        crate::init();
        let SyncKind::Records { tables, .. } = crate::CONFIG.sync else {
            panic!("Midori syncs records");
        };
        let root = std::env::temp_dir().join(format!("midori-{}", mid_core::util::new_id()));
        let first = AppState::open(&root.join("first")).unwrap();
        let second = AppState::open(&root.join("second")).unwrap();
        let local = |state| Records { state, tables };
        let removed = add(&first.conn().unwrap(), 200);
        add(&second.conn().unwrap(), 200);

        let snapshot = local(&first).export().unwrap();
        local(&second).merge(&snapshot).unwrap();
        let back = local(&second).export().unwrap();
        local(&first).merge(&back).unwrap();
        for state in [&first, &second] {
            assert_eq!(amounts(&state.conn().unwrap()), [200, 200]);
        }

        delete_water(&first.conn().unwrap(), removed).unwrap();
        let snapshot = local(&first).export().unwrap();
        local(&second).merge(&snapshot).unwrap();
        assert_eq!(amounts(&second.conn().unwrap()), [200]);
        drop((first, second));
        std::fs::remove_dir_all(root).unwrap();
    }
}
