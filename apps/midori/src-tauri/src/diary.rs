use std::collections::{HashMap, HashSet};

use mid_core::error::{msg, AppError, AppResult};
use mid_core::util::{iso, new_id, parse_date};
use mid_core::{records, tr};
use rusqlite::{params, Connection, OptionalExtension};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::foods::{favourite_refs, get_food, parse_nutrients, FoodSummary, Macros};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Meal {
    Breakfast,
    Lunch,
    Dinner,
    Snack,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct EntryInput {
    pub id: Option<String>,
    pub date: String,
    pub meal: Meal,
    pub food_ref: String,
    pub amount_mg: i64,
    #[serde(default)]
    pub refresh: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct FoodAmount {
    pub food_ref: String,
    pub amount_mg: i64,
}

#[derive(Debug, Serialize)]
pub struct UsualFood {
    #[serde(flatten)]
    pub food: FoodSummary,
    pub amount_mg: i64,
}

#[derive(Debug, Serialize)]
pub struct Entry {
    pub id: String,
    pub date: String,
    pub meal: String,
    pub food_ref: String,
    pub name: String,
    pub amount_mg: i64,
    #[serde(flatten)]
    pub eaten: Macros,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Total {
    pub sum: Option<f64>,
    pub unknown: usize,
}

#[derive(Debug, Serialize)]
pub struct Totals {
    pub kcal: Total,
    pub protein: Total,
    pub carbs: Total,
    pub fat: Total,
}

#[derive(Debug, Serialize)]
pub struct Day {
    pub date: String,
    pub entries: Vec<Entry>,
    pub totals: Totals,
}

#[derive(Debug, Serialize)]
pub struct DayTotals {
    pub date: String,
    pub entries: usize,
    pub totals: Totals,
}

const MAX_AMOUNT_MG: i64 = 10_000_000;
const COPY: &str = "copy:";
const MAX_FOODS: usize = 100;
const USUAL_DAYS: i64 = 60;
const USUAL_HALF_LIFE: f64 = 14.0;
const USUAL_LIMIT: usize = 8;
const PER_100G_MG: f64 = 100_000.0;

impl Meal {
    fn key(self) -> &'static str {
        match self {
            Meal::Breakfast => "breakfast",
            Meal::Lunch => "lunch",
            Meal::Dinner => "dinner",
            Meal::Snack => "snack",
        }
    }
}

impl Total {
    fn of(values: impl Iterator<Item = Option<f64>>) -> Self {
        let mut total = Total {
            sum: None,
            unknown: 0,
        };
        for value in values {
            match value {
                Some(value) => total.sum = Some(total.sum.unwrap_or(0.0) + value),
                None => total.unknown += 1,
            }
        }
        total
    }
}

pub(crate) fn check_date(date: &str) -> AppResult<()> {
    if parse_date(date).is_some_and(|d| iso(d) == date) {
        return Ok(());
    }
    Err(msg(tr!("Invalid date: {date}", "Ungültiges Datum: {date}")))
}

pub(crate) fn is_time(time: &str) -> bool {
    let bytes = time.as_bytes();
    bytes.len() == 5
        && bytes[2] == b':'
        && [0, 1, 3, 4].iter().all(|&i| bytes[i].is_ascii_digit())
        && &time[..2] < "24"
        && &time[3..] < "60"
}

pub(crate) fn check_time(time: &str) -> AppResult<()> {
    if is_time(time) {
        return Ok(());
    }
    Err(msg(tr!(
        "Invalid time: {time}",
        "Ungültige Uhrzeit: {time}"
    )))
}

pub fn check_amount(amount_mg: i64) -> AppResult<()> {
    if (1..=MAX_AMOUNT_MG).contains(&amount_mg) {
        return Ok(());
    }
    Err(msg(tr!(
        "The amount has to be above 0 and at most 10 kg",
        "Die Menge muss über 0 und darf höchstens 10 kg sein"
    )))
}

fn not_found() -> AppError {
    msg(tr!("Entry not found", "Eintrag nicht gefunden"))
}

fn entries(conn: &Connection, column: &str, value: &str) -> AppResult<Vec<Entry>> {
    let mut statement = conn.prepare(&format!(
        "SELECT id, date, meal, food_ref, name, amount_mg, nutrients FROM diary
         WHERE deleted = 0 AND {column} = ?1 ORDER BY rowid"
    ))?;
    let entries = statement
        .query_map([value], |r| {
            let amount_mg: i64 = r.get(5)?;
            let nutrients = parse_nutrients(&r.get::<_, String>(6)?);
            Ok(Entry {
                id: r.get(0)?,
                date: r.get(1)?,
                meal: r.get(2)?,
                food_ref: r.get(3)?,
                name: r.get(4)?,
                amount_mg,
                eaten: Macros::of(&nutrients, amount_mg as f64 / PER_100G_MG),
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(entries)
}

pub fn get_diary(conn: &Connection, date: String) -> AppResult<Day> {
    check_date(&date)?;
    let entries = entries(conn, "date", &date)?;
    let total =
        |value: fn(&Macros) -> Option<f64>| Total::of(entries.iter().map(|e| value(&e.eaten)));
    let totals = Totals {
        kcal: total(|m| m.kcal),
        protein: total(|m| m.protein),
        carbs: total(|m| m.carbs),
        fat: total(|m| m.fat),
    };
    Ok(Day {
        date,
        entries,
        totals,
    })
}

pub fn diary_days(conn: &Connection, from: String, to: String) -> AppResult<Vec<DayTotals>> {
    check_date(&from)?;
    check_date(&to)?;
    let columns: Vec<String> = ["energy_kcal", "protein", "carbs", "fat"]
        .iter()
        .map(|key| {
            let value = format!("json_extract(nutrients, '$.{key}')");
            format!("SUM(amount_mg / {PER_100G_MG:?} * {value}), SUM({value} IS NULL)")
        })
        .collect();
    let mut statement = conn.prepare(&format!(
        "SELECT date, COUNT(*), {} FROM diary
         WHERE deleted = 0 AND date BETWEEN ?1 AND ?2 GROUP BY date ORDER BY date",
        columns.join(", ")
    ))?;
    let days = statement
        .query_map([&from, &to], |r| {
            let total = |i: usize| -> rusqlite::Result<Total> {
                Ok(Total {
                    sum: r.get(i)?,
                    unknown: r.get::<_, i64>(i + 1)? as usize,
                })
            };
            Ok(DayTotals {
                date: r.get(0)?,
                entries: r.get::<_, i64>(1)? as usize,
                totals: Totals {
                    kcal: total(2)?,
                    protein: total(4)?,
                    carbs: total(6)?,
                    fat: total(8)?,
                },
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(days)
}

fn snapshot(conn: &Connection, food_ref: &str) -> AppResult<(String, String)> {
    let food = get_food(conn, food_ref.to_string())?;
    let nutrients = serde_json::to_string(&food.nutrients).map_err(|e| msg(e.to_string()))?;
    Ok((food.name, nutrients))
}

pub fn save_entry(conn: &Connection, input: EntryInput) -> AppResult<Entry> {
    check_date(&input.date)?;
    check_amount(input.amount_mg)?;
    let id = match &input.id {
        Some(id) => {
            let (food_ref, name, nutrients, updated_at): (String, String, String, String) = conn
                .query_row(
                    "SELECT food_ref, name, nutrients, updated_at FROM diary WHERE id = ?1 AND deleted = 0",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?
                .ok_or_else(not_found)?;
            let (name, nutrients) = if food_ref == input.food_ref && !input.refresh {
                (name, nutrients)
            } else {
                snapshot(conn, &input.food_ref)?
            };
            conn.execute(
                "UPDATE diary SET date = ?2, meal = ?3, food_ref = ?4, name = ?5, amount_mg = ?6,
                 nutrients = ?7, updated_at = ?8 WHERE id = ?1",
                params![
                    id,
                    input.date,
                    input.meal.key(),
                    input.food_ref,
                    name,
                    input.amount_mg,
                    nutrients,
                    records::stamp(Some(&updated_at))
                ],
            )?;
            id.clone()
        }
        None => {
            let (name, nutrients) = snapshot(conn, &input.food_ref)?;
            let id = new_id();
            conn.execute(
                "INSERT INTO diary (id, date, meal, food_ref, name, amount_mg, nutrients, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    id,
                    input.date,
                    input.meal.key(),
                    input.food_ref,
                    name,
                    input.amount_mg,
                    nutrients,
                    records::stamp(None)
                ],
            )?;
            id
        }
    };
    entries(conn, "id", &id)?.pop().ok_or_else(not_found)
}

pub fn add_entries(
    conn: &Connection,
    date: String,
    meal: Meal,
    foods: Vec<FoodAmount>,
) -> AppResult<Vec<Entry>> {
    if !(1..=MAX_FOODS).contains(&foods.len()) {
        return Err(msg(tr!(
            "Log 1 to 100 foods at once",
            "Trag 1 bis 100 Lebensmittel auf einmal ein"
        )));
    }
    let tx = conn.unchecked_transaction()?;
    let entries = foods
        .into_iter()
        .map(|food| {
            let input = EntryInput {
                id: None,
                date: date.clone(),
                meal,
                food_ref: food.food_ref,
                amount_mg: food.amount_mg,
                refresh: false,
            };
            save_entry(&tx, input)
        })
        .collect::<AppResult<_>>()?;
    tx.commit()?;
    Ok(entries)
}

pub fn usual_foods(conn: &Connection, date: String, meal: Meal) -> AppResult<Vec<UsualFood>> {
    check_date(&date)?;
    let mut statement = conn.prepare(
        "SELECT food_ref, date, amount_mg, julianday(?1) - julianday(date) FROM diary
         WHERE deleted = 0 AND meal = ?2 AND date <= ?1 AND julianday(?1) - julianday(date) < ?3
         ORDER BY date DESC, updated_at DESC, rowid DESC",
    )?;
    let rows = statement
        .query_map(params![date, meal.key(), USUAL_DAYS], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?
        .collect::<Result<Vec<(String, String, i64, f64)>, _>>()?;
    let mut seen = HashSet::new();
    let mut usual: Vec<(String, i64, f64)> = Vec::new();
    for (food_ref, day, amount_mg, age) in rows {
        if !seen.insert((food_ref.clone(), day)) {
            continue;
        }
        let weight = 0.5_f64.powf(age / USUAL_HALF_LIFE);
        match usual.iter_mut().find(|(known, ..)| *known == food_ref) {
            Some((_, _, score)) => *score += weight,
            None => usual.push((food_ref, amount_mg, weight)),
        }
    }
    usual.sort_by(|a, b| b.2.total_cmp(&a.2));
    let favourites = favourite_refs(conn)?;
    Ok(usual
        .into_iter()
        .filter_map(|(food_ref, amount_mg, _)| {
            let mut food = get_food(conn, food_ref).ok()?;
            food.favourite = favourites.contains(&food.food_ref);
            Some(UsualFood {
                food: food.into(),
                amount_mg,
            })
        })
        .take(USUAL_LIMIT)
        .collect())
}

pub fn delete_entry(conn: &Connection, id: String) -> AppResult<()> {
    if records::tombstone(conn, "diary", &id, &[])? {
        Ok(())
    } else {
        Err(not_found())
    }
}

fn copy_id(source: &str, date: &str, repeat: usize) -> String {
    let root = source
        .strip_prefix(COPY)
        .and_then(|rest| rest.split(':').next())
        .unwrap_or(source);
    if repeat == 1 {
        format!("{COPY}{root}:{date}")
    } else {
        format!("{COPY}{root}:{date}:{repeat}")
    }
}

pub fn copy_day(
    conn: &Connection,
    from: String,
    to: String,
    meal: Option<Meal>,
) -> AppResult<usize> {
    check_date(&from)?;
    check_date(&to)?;
    if from == to {
        return Err(msg(tr!(
            "A day cannot be copied onto itself",
            "Ein Tag kann nicht auf sich selbst kopiert werden"
        )));
    }
    let tx = conn.unchecked_transaction()?;
    let sources: Vec<(String, String)> = tx
        .prepare("SELECT id, meal FROM diary WHERE deleted = 0 AND date = ?1 ORDER BY rowid")?
        .query_map([&from], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let mut ids: Vec<&str> = sources.iter().map(|(id, _)| id.as_str()).collect();
    ids.sort_unstable();
    let mut taken = HashSet::new();
    let targets: HashMap<&str, String> = ids
        .into_iter()
        .map(|source| {
            let id = (1..)
                .map(|repeat| copy_id(source, &to, repeat))
                .find(|id| !taken.contains(id))
                .unwrap_or_default();
            taken.insert(id.clone());
            (source, id)
        })
        .collect();
    let mut copied = 0;
    for (source, source_meal) in &sources {
        if meal.is_some_and(|m| m.key() != source_meal) {
            continue;
        }
        let id = &targets[source.as_str()];
        let existing: Option<(bool, String)> = tx
            .query_row(
                "SELECT deleted, updated_at FROM diary WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let stamp = match existing {
            Some((false, _)) => continue,
            Some((true, previous)) => records::stamp(Some(&previous)),
            None => records::stamp(None),
        };
        tx.execute(
            "INSERT OR REPLACE INTO diary (id, date, meal, food_ref, name, amount_mg, nutrients, updated_at)
             SELECT ?2, ?3, meal, food_ref, name, amount_mg, nutrients, ?4 FROM diary WHERE id = ?1",
            params![source, id, to, stamp],
        )?;
        copied += 1;
    }
    tx.commit()?;
    Ok(copied)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mid_core::sync::{Local, Records};
    use mid_core::{AppState, SyncKind};

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn own(conn: &Connection, id: &str, name: &str, nutrients: &str) {
        conn.execute(
            "INSERT OR REPLACE INTO foods (id, name, nutrients, updated_at)
             VALUES (?1, ?2, ?3, '2026-01-01T00:00:00.000Z')",
            [id, name, nutrients],
        )
        .unwrap();
    }

    #[test]
    fn days_have_the_same_totals_as_the_diary() {
        let conn = conn();
        own(&conn, "a", "Skyr", r#"{"energy_kcal": 60, "protein": 11}"#);
        own(&conn, "b", "Tee", r#"{"energy_kcal": 1, "protein": null}"#);
        for (date, food) in [
            ("2026-03-01", "own:a"),
            ("2026-03-01", "own:b"),
            ("2026-03-03", "own:b"),
            ("2026-03-09", "own:a"),
        ] {
            let entry = EntryInput {
                date: date.into(),
                ..input(food, 150_000)
            };
            save_entry(&conn, entry).unwrap();
        }
        let gone = save_entry(&conn, input("own:a", 100_000)).unwrap();
        delete_entry(&conn, gone.id).unwrap();
        let days = diary_days(&conn, "2026-03-01".into(), "2026-03-08".into()).unwrap();
        let dates: Vec<_> = days.iter().map(|d| (d.date.as_str(), d.entries)).collect();
        assert_eq!(dates, [("2026-03-01", 2), ("2026-03-03", 1)]);
        for day in days {
            let diary = get_diary(&conn, day.date).unwrap().totals;
            assert_eq!(day.totals.kcal, diary.kcal);
            assert_eq!(day.totals.protein, diary.protein);
            assert_eq!(day.totals.fat, diary.fat);
        }
        assert!(diary_days(&conn, "x".into(), "2026-03-08".into()).is_err());
    }

    fn input(food_ref: &str, amount_mg: i64) -> EntryInput {
        EntryInput {
            id: None,
            date: "2026-03-01".into(),
            meal: Meal::Lunch,
            food_ref: food_ref.into(),
            amount_mg,
            refresh: false,
        }
    }

    fn day(conn: &Connection) -> Day {
        get_diary(conn, "2026-03-01".into()).unwrap()
    }

    fn eat(conn: &Connection, date: &str, meal: Meal, food_ref: &str, amount_mg: i64) -> Entry {
        let entry = EntryInput {
            date: date.into(),
            meal,
            ..input(food_ref, amount_mg)
        };
        save_entry(conn, entry).unwrap()
    }

    fn usual(conn: &Connection, date: &str, meal: Meal) -> Vec<(String, i64)> {
        usual_foods(conn, date.into(), meal)
            .unwrap()
            .into_iter()
            .map(|u| (u.food.name, u.amount_mg))
            .collect()
    }

    #[test]
    fn usual_foods_are_the_frequent_and_recent_ones_of_the_meal() {
        let conn = conn();
        for (id, name) in [("a", "Skyr"), ("b", "Hafer"), ("c", "Suppe"), ("d", "Alt")] {
            own(&conn, id, name, r#"{"energy_kcal": 60}"#);
        }
        eat(&conn, "2026-01-01", Meal::Breakfast, "own:d", 10_000);
        eat(&conn, "2026-03-01", Meal::Breakfast, "own:a", 100_000);
        eat(&conn, "2026-03-02", Meal::Breakfast, "own:a", 150_000);
        eat(&conn, "2026-03-03", Meal::Breakfast, "own:b", 50_000);
        eat(&conn, "2026-03-03", Meal::Breakfast, "own:b", 60_000);
        eat(&conn, "2026-03-03", Meal::Lunch, "own:c", 300_000);
        eat(&conn, "2026-03-09", Meal::Breakfast, "own:c", 300_000);
        let gone = eat(&conn, "2026-03-04", Meal::Breakfast, "own:c", 1_000);
        delete_entry(&conn, gone.id).unwrap();
        assert_eq!(
            usual(&conn, "2026-03-05", Meal::Breakfast),
            [("Skyr".to_string(), 150_000), ("Hafer".to_string(), 60_000)]
        );
        assert_eq!(
            usual(&conn, "2026-03-05", Meal::Lunch),
            [("Suppe".to_string(), 300_000)]
        );
        assert!(usual(&conn, "2026-03-05", Meal::Dinner).is_empty());
        assert!(usual_foods(&conn, "x".into(), Meal::Lunch).is_err());
    }

    #[test]
    fn usual_foods_leave_out_deleted_foods_and_stop_at_the_limit() {
        let conn = conn();
        for i in 0..=USUAL_LIMIT {
            let id = format!("f{i}");
            own(&conn, &id, &id, "{}");
            eat(
                &conn,
                "2026-03-01",
                Meal::Lunch,
                &format!("own:{id}"),
                1_000,
            );
        }
        own(&conn, "gone", "Gone", "{}");
        eat(&conn, "2026-03-01", Meal::Lunch, "own:gone", 1_000);
        crate::foods::delete_food(&conn, "gone".into()).unwrap();
        crate::foods::set_favourite(&conn, "own:f1".into(), true).unwrap();
        let found = usual_foods(&conn, "2026-03-01".into(), Meal::Lunch).unwrap();
        assert_eq!(found.len(), USUAL_LIMIT);
        assert!(found.iter().all(|u| u.food.name != "Gone"));
        assert!(found
            .iter()
            .all(|u| u.food.favourite == (u.food.name == "f1")));
    }

    #[test]
    fn several_foods_are_logged_together_or_not_at_all() {
        let conn = conn();
        own(&conn, "a", "Skyr", r#"{"energy_kcal": 60}"#);
        let food = |food_ref: &str, amount_mg| FoodAmount {
            food_ref: food_ref.into(),
            amount_mg,
        };
        let add = |foods| add_entries(&conn, "2026-03-01".into(), Meal::Lunch, foods);
        assert!(add(vec![food("own:a", 100_000), food("own:nope", 1)]).is_err());
        assert!(add(vec![food("own:a", 100_000), food("own:a", 0)]).is_err());
        assert!(add(Vec::new()).is_err());
        assert!(day(&conn).entries.is_empty());
        let saved = add(vec![food("own:a", 100_000), food("bls:B101000", 50_000)]).unwrap();
        assert_eq!(saved.len(), 2);
        let entries = day(&conn).entries;
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].eaten.kcal, Some(60.0));
        assert_eq!(entries[1].amount_mg, 50_000);
    }

    #[test]
    fn a_snapshot_survives_a_food_change() {
        let conn = conn();
        own(&conn, "a", "Old", r#"{"energy_kcal": 100}"#);
        own(&conn, "b", "Other", r#"{"energy_kcal": 10}"#);
        let saved = save_entry(&conn, input("own:a", 200_000)).unwrap();
        own(&conn, "a", "New", r#"{"energy_kcal": 500}"#);
        assert_eq!(day(&conn).entries[0].name, "Old");
        assert_eq!(day(&conn).entries[0].eaten.kcal, Some(200.0));

        let edit = EntryInput {
            id: Some(saved.id.clone()),
            date: "2026-03-02".into(),
            meal: Meal::Snack,
            ..input("own:a", 50_000)
        };
        let edited = save_entry(&conn, edit.clone()).unwrap();
        assert_eq!(
            (edited.name.as_str(), edited.meal.as_str()),
            ("Old", "snack")
        );
        assert_eq!(edited.eaten.kcal, Some(50.0));
        assert!(day(&conn).entries.is_empty());

        let refreshed = save_entry(
            &conn,
            EntryInput {
                refresh: true,
                ..edit.clone()
            },
        )
        .unwrap();
        assert_eq!(refreshed.name, "New");
        assert_eq!(refreshed.eaten.kcal, Some(250.0));

        let changed = save_entry(
            &conn,
            EntryInput {
                food_ref: "own:b".into(),
                ..edit
            },
        )
        .unwrap();
        assert_eq!(changed.name, "Other");
        assert_eq!(changed.eaten.kcal, Some(5.0));
    }

    #[test]
    fn every_change_moves_the_stamp_forward() {
        let conn = conn();
        let saved = save_entry(&conn, input("bls:B101000", 1000)).unwrap();
        let stamp = |conn: &Connection| -> String {
            conn.query_row("SELECT updated_at FROM diary", [], |r| r.get(0))
                .unwrap()
        };
        let first = stamp(&conn);
        let edit = EntryInput {
            id: Some(saved.id),
            ..input("bls:B101000", 2000)
        };
        save_entry(&conn, edit).unwrap();
        assert!(stamp(&conn) > first);
    }

    #[test]
    fn a_deleted_entry_leaves_the_day_and_stays_as_a_tombstone() {
        let conn = conn();
        let saved = save_entry(&conn, input("bls:B101000", 1000)).unwrap();
        delete_entry(&conn, saved.id.clone()).unwrap();
        assert!(day(&conn).entries.is_empty());
        let deleted: i64 = conn
            .query_row(
                "SELECT deleted FROM diary WHERE id = ?1",
                [&saved.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(deleted, 1);
        assert!(delete_entry(&conn, saved.id.clone()).is_err());
        let edit = EntryInput {
            id: Some(saved.id),
            ..input("bls:B101000", 1000)
        };
        assert!(save_entry(&conn, edit).is_err());
    }

    #[test]
    fn unknown_values_are_not_counted_as_zero() {
        let conn = conn();
        own(&conn, "a", "A", r#"{"energy_kcal": 100, "protein": 10}"#);
        own(&conn, "b", "B", r#"{"energy_kcal": 50, "fat": null}"#);
        save_entry(&conn, input("own:a", 100_000)).unwrap();
        save_entry(&conn, input("own:b", 100_000)).unwrap();
        let totals = day(&conn).totals;
        assert_eq!(
            totals.kcal,
            Total {
                sum: Some(150.0),
                unknown: 0
            }
        );
        assert_eq!(
            totals.protein,
            Total {
                sum: Some(10.0),
                unknown: 1
            }
        );
        assert_eq!(
            totals.fat,
            Total {
                sum: None,
                unknown: 2
            }
        );
        assert_eq!(day(&conn).entries[1].eaten.protein, None);
    }

    #[test]
    fn an_empty_day_has_no_sums() {
        let totals = day(&conn()).totals;
        assert_eq!(
            totals.kcal,
            Total {
                sum: None,
                unknown: 0
            }
        );
    }

    #[test]
    fn input_is_validated() {
        let conn = conn();
        for amount in [0, -1, 10_000_001, i64::MAX] {
            assert!(
                save_entry(&conn, input("bls:B101000", amount)).is_err(),
                "{amount}"
            );
        }
        assert!(save_entry(&conn, input("bls:B101000", 10_000_000)).is_ok());
        for date in [
            "",
            "2026-3-1",
            "2026-02-30",
            "01.03.2026",
            "2026-03-01x",
            "ü026-03-01",
        ] {
            let entry = EntryInput {
                date: date.into(),
                ..input("bls:B101000", 1)
            };
            assert!(save_entry(&conn, entry).is_err(), "{date}");
            assert!(get_diary(&conn, date.into()).is_err(), "{date}");
        }
        assert!(save_entry(&conn, input("bls:nope", 1)).is_err());
        assert!(serde_json::from_str::<Meal>("\"brunch\"").is_err());
    }

    #[test]
    fn an_entry_reaches_a_second_data_folder() {
        crate::init();
        let SyncKind::Records { tables } = crate::CONFIG.sync else {
            panic!("Midori syncs records");
        };
        let root = std::env::temp_dir().join(format!("midori-{}", mid_core::util::new_id()));
        let first = AppState::open(&root.join("first")).unwrap();
        let second = AppState::open(&root.join("second")).unwrap();
        let local = |state| Records { state, tables };
        let saved = save_entry(&first.conn().unwrap(), input("bls:B101000", 100_000)).unwrap();

        let snapshot = local(&first).export().unwrap();
        assert!(local(&second).merge(&snapshot).unwrap());
        let entries = day(&second.conn().unwrap()).entries;
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].eaten.kcal, Some(210.0));

        delete_entry(&second.conn().unwrap(), saved.id).unwrap();
        let back = local(&second).export().unwrap();
        assert!(local(&first).merge(&back).unwrap());
        assert!(day(&first.conn().unwrap()).entries.is_empty());
        drop((first, second));
        std::fs::remove_dir_all(root).unwrap();
    }

    fn logged(conn: &Connection, date: &str) -> Vec<Entry> {
        get_diary(conn, date.into()).unwrap().entries
    }

    fn copy(conn: &Connection, from: &str, to: &str, meal: Option<Meal>) -> usize {
        copy_day(conn, from.into(), to.into(), meal).unwrap()
    }

    fn two_meals(conn: &Connection) -> (String, String) {
        let lunch = save_entry(conn, input("bls:B101000", 1000)).unwrap();
        let dinner = save_entry(
            conn,
            EntryInput {
                meal: Meal::Dinner,
                ..input("bls:F110100", 2000)
            },
        )
        .unwrap();
        (lunch.id, dinner.id)
    }

    #[test]
    fn copying_twice_adds_nothing() {
        let conn = conn();
        let (lunch, dinner) = two_meals(&conn);
        assert_eq!(copy(&conn, "2026-03-01", "2026-03-02", None), 2);
        assert_eq!(copy(&conn, "2026-03-01", "2026-03-02", None), 0);
        let ids: Vec<String> = logged(&conn, "2026-03-02")
            .into_iter()
            .map(|e| e.id)
            .collect();
        assert_eq!(
            ids,
            [
                format!("copy:{lunch}:2026-03-02"),
                format!("copy:{dinner}:2026-03-02")
            ]
        );
        assert_eq!(logged(&conn, "2026-03-01").len(), 2);
    }

    #[test]
    fn a_single_meal_is_copied_with_its_values() {
        let conn = conn();
        own(&conn, "a", "A", r#"{"energy_kcal": 100}"#);
        save_entry(&conn, input("own:a", 200_000)).unwrap();
        two_meals(&conn);
        own(&conn, "a", "Changed", r#"{"energy_kcal": 500}"#);
        assert_eq!(
            copy(&conn, "2026-03-01", "2026-03-02", Some(Meal::Dinner)),
            1
        );
        assert_eq!(logged(&conn, "2026-03-02")[0].meal, "dinner");
        assert_eq!(
            copy(&conn, "2026-03-01", "2026-03-02", Some(Meal::Lunch)),
            2
        );
        let copied = logged(&conn, "2026-03-02");
        assert_eq!(copied[1].name, "A");
        assert_eq!(copied[1].eaten.kcal, Some(200.0));
        assert_eq!(
            copy(&conn, "2026-03-01", "2026-03-02", Some(Meal::Snack)),
            0
        );
        assert_eq!(copy(&conn, "2026-02-01", "2026-03-02", None), 0);
    }

    #[test]
    fn copying_again_brings_back_a_deleted_copy() {
        let conn = conn();
        two_meals(&conn);
        copy(&conn, "2026-03-01", "2026-03-02", None);
        let id = logged(&conn, "2026-03-02")[0].id.clone();
        delete_entry(&conn, id.clone()).unwrap();
        let stamp = |conn: &Connection| -> String {
            conn.query_row("SELECT updated_at FROM diary WHERE id = ?1", [&id], |r| {
                r.get(0)
            })
            .unwrap()
        };
        let deleted = stamp(&conn);
        assert_eq!(copy(&conn, "2026-03-01", "2026-03-02", None), 1);
        assert_eq!(logged(&conn, "2026-03-02").len(), 2);
        assert!(stamp(&conn) > deleted);
    }

    #[test]
    fn copies_of_copies_keep_short_ids_and_lose_nothing() {
        let conn = conn();
        let saved = save_entry(&conn, input("bls:B101000", 1000)).unwrap();
        let days = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04"];
        for pair in days.windows(2) {
            assert_eq!(copy(&conn, pair[0], pair[1], None), 1);
        }
        assert_eq!(
            logged(&conn, "2026-03-04")[0].id,
            format!("copy:{}:2026-03-04", saved.id)
        );
        assert_eq!(copy(&conn, "2026-03-02", "2026-03-01", None), 1);
        assert_eq!(logged(&conn, "2026-03-01").len(), 2);
        assert_eq!(copy(&conn, "2026-03-01", "2026-03-05", None), 2);
        assert_eq!(copy(&conn, "2026-03-01", "2026-03-05", None), 0);
        assert_eq!(copy(&conn, "2026-03-05", "2026-03-06", None), 2);
        assert!(logged(&conn, "2026-03-06")
            .iter()
            .all(|e| e.id.len() <= "copy::2026-03-06:2".len() + saved.id.len()));
    }

    #[test]
    fn copying_is_validated() {
        let conn = conn();
        for (from, to) in [
            ("2026-03-01", "2026-03-01"),
            ("", "2026-03-01"),
            ("2026-03-01", "2026-02-30"),
        ] {
            assert!(copy_day(&conn, from.into(), to.into(), None).is_err());
        }
    }
}
