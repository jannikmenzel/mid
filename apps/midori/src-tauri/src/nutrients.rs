use std::collections::BTreeSet;

use mid_core::error::AppResult;
use rusqlite::Connection;
use serde::Serialize;

use crate::catalog;
use crate::diary::check_date;
use crate::foods::parse_nutrients;

#[derive(Debug, Serialize)]
pub struct NutrientRow {
    pub key: &'static str,
    pub group: &'static str,
    pub unit: &'static str,
    pub name_en: &'static str,
    pub name_de: &'static str,
    pub sum: Option<f64>,
    pub average: Option<f64>,
    pub reference: Option<f64>,
    pub maximum: bool,
    pub unknown: usize,
    pub entries: usize,
}

const MAXIMUMS: [&str; 5] = ["sugar", "saturated_fat", "cholesterol", "salt", "alcohol"];
const PER_100G_MG: f64 = 100_000.0;

pub fn nutrient_report(conn: &Connection, from: String, to: String) -> AppResult<Vec<NutrientRow>> {
    check_date(&from)?;
    check_date(&to)?;
    let entries: Vec<(String, i64, String)> = conn
        .prepare(
            "SELECT date, amount_mg, nutrients FROM diary
             WHERE deleted = 0 AND date BETWEEN ?1 AND ?2",
        )?
        .query_map([&from, &to], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    let days = entries
        .iter()
        .map(|(date, _, _)| date)
        .collect::<BTreeSet<_>>()
        .len();
    let eaten: Vec<_> = entries
        .iter()
        .map(|(_, amount_mg, json)| (parse_nutrients(json), *amount_mg as f64 / PER_100G_MG))
        .collect();
    Ok(catalog::nutrients()
        .iter()
        .map(|nutrient| {
            let known: Vec<f64> = eaten
                .iter()
                .filter_map(|(values, factor)| values.get(nutrient.key).map(|v| v * factor))
                .collect();
            let sum = (!known.is_empty()).then(|| known.iter().sum::<f64>());
            NutrientRow {
                key: nutrient.key,
                group: nutrient.group,
                unit: nutrient.unit,
                name_en: nutrient.name_en,
                name_de: nutrient.name_de,
                sum,
                average: sum.map(|sum| sum / days as f64),
                reference: nutrient.reference,
                maximum: MAXIMUMS.contains(&nutrient.key),
                unknown: eaten.len() - known.len(),
                entries: eaten.len(),
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::diary::{delete_entry, save_entry, EntryInput, Meal};

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn own(conn: &Connection, id: &str, nutrients: &str) {
        conn.execute(
            "INSERT INTO foods (id, name, nutrients, updated_at)
             VALUES (?1, ?1, ?2, '2026-01-01T00:00:00.000Z')",
            [id, nutrients],
        )
        .unwrap();
    }

    fn log(conn: &Connection, date: &str, food: &str, amount_mg: i64) -> String {
        save_entry(
            conn,
            EntryInput {
                id: None,
                date: date.into(),
                meal: Meal::Lunch,
                food_ref: format!("own:{food}"),
                amount_mg,
                refresh: false,
            },
        )
        .unwrap()
        .id
    }

    fn row(conn: &Connection, from: &str, to: &str, key: &str) -> NutrientRow {
        nutrient_report(conn, from.into(), to.into())
            .unwrap()
            .into_iter()
            .find(|r| r.key == key)
            .unwrap()
    }

    #[test]
    fn a_nutrient_no_entry_has_stays_unknown() {
        let conn = conn();
        own(&conn, "a", r#"{"energy_kcal": 100}"#);
        log(&conn, "2026-03-01", "a", 100_000);
        log(&conn, "2026-03-01", "a", 100_000);
        let iron = row(&conn, "2026-03-01", "2026-03-01", "iron");
        assert_eq!(
            (iron.sum, iron.average, iron.unknown, iron.entries),
            (None, None, 2, 2)
        );
    }

    #[test]
    fn a_partly_unknown_nutrient_has_the_known_sum_and_the_count() {
        let conn = conn();
        own(&conn, "a", r#"{"iron": 4}"#);
        own(&conn, "b", r#"{"energy_kcal": 100}"#);
        log(&conn, "2026-03-01", "a", 50_000);
        log(&conn, "2026-03-01", "a", 200_000);
        log(&conn, "2026-03-01", "b", 100_000);
        let iron = row(&conn, "2026-03-01", "2026-03-01", "iron");
        assert_eq!(
            (iron.sum, iron.average, iron.unknown, iron.entries),
            (Some(10.0), Some(10.0), 1, 3)
        );
    }

    #[test]
    fn the_average_counts_only_days_with_entries() {
        let conn = conn();
        own(&conn, "a", r#"{"iron": 4}"#);
        log(&conn, "2026-03-01", "a", 100_000);
        log(&conn, "2026-03-05", "a", 200_000);
        log(&conn, "2026-03-08", "a", 100_000);
        let gone = log(&conn, "2026-03-03", "a", 100_000);
        delete_entry(&conn, gone).unwrap();
        let iron = row(&conn, "2026-03-01", "2026-03-07", "iron");
        assert_eq!(
            (iron.sum, iron.average, iron.entries),
            (Some(12.0), Some(6.0), 2)
        );
        let none = row(&conn, "2026-04-01", "2026-04-07", "iron");
        assert_eq!(
            (none.sum, none.average, none.unknown, none.entries),
            (None, None, 0, 0)
        );
    }

    #[test]
    fn every_nutrient_has_a_row_with_its_reference() {
        let conn = conn();
        let rows = nutrient_report(&conn, "2026-03-01".into(), "2026-03-01".into()).unwrap();
        assert_eq!(rows.len(), catalog::nutrients().len());
        let maximum: Vec<&str> = rows.iter().filter(|r| r.maximum).map(|r| r.key).collect();
        assert_eq!(maximum, MAXIMUMS);
        let iron = rows.iter().find(|r| r.key == "iron").unwrap();
        assert_eq!(
            (iron.group, iron.unit, iron.name_de, iron.reference),
            ("mineral", "mg", "Eisen", Some(14.0))
        );
        assert!(rows.iter().all(|r| r.reference.is_some_and(|v| v > 0.0)));
        assert!(nutrient_report(&conn, "x".into(), "2026-03-01".into()).is_err());
    }
}
