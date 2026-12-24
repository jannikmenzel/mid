use std::collections::{BTreeSet, HashSet};

use mid_core::error::{msg, AppResult};
use mid_core::tr;
use rusqlite::{params, Connection};
use serde::Serialize;

use crate::catalog;
use crate::diary::check_date;
use crate::foods::{from_catalog, get_food, parse_nutrients, FoodDetail, FoodSummary};
use crate::goals::chosen_diet;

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

#[derive(Debug, Serialize)]
pub struct NutrientSource {
    pub food_ref: String,
    pub name: String,
    pub average: f64,
    pub share: f64,
}

#[derive(Debug, Serialize)]
pub struct NutrientIdea {
    #[serde(flatten)]
    pub food: FoodSummary,
    pub amount_mg: i64,
    pub value: f64,
    pub eaten_before: bool,
}

#[derive(Debug, Serialize)]
pub struct NutrientDetail {
    pub key: &'static str,
    pub unit: &'static str,
    pub from: String,
    pub to: String,
    pub sources: Vec<NutrientSource>,
    pub ideas: Vec<NutrientIdea>,
}

const MAX_SOURCES: usize = 5;
const LEAST_SHARE: f64 = 0.01;
const MAX_IDEAS: usize = 6;
const MAX_EATEN_IDEAS: usize = 3;
const IDEA_DAYS: i64 = 90;
const IDEA_SHARE: f64 = 0.1;
const FROM_SALT: &str = "chloride";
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

fn sources(conn: &Connection, key: &str, from: &str, to: &str) -> AppResult<Vec<NutrientSource>> {
    let rows: Vec<(String, String, String, i64, String)> = conn
        .prepare(
            "SELECT date, food_ref, name, amount_mg, nutrients FROM diary
             WHERE deleted = 0 AND date BETWEEN ?1 AND ?2
             ORDER BY date DESC, updated_at DESC, rowid DESC",
        )?
        .query_map([from, to], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })?
        .collect::<Result<_, _>>()?;
    let days = rows
        .iter()
        .map(|(date, ..)| date)
        .collect::<BTreeSet<_>>()
        .len() as f64;
    let mut sources: Vec<NutrientSource> = Vec::new();
    for (_, food_ref, name, amount_mg, json) in &rows {
        let Some(per_100g) = parse_nutrients(json).get(key).copied() else {
            continue;
        };
        let average = per_100g * *amount_mg as f64 / PER_100G_MG / days;
        match sources.iter_mut().find(|s| s.food_ref == *food_ref) {
            Some(source) => source.average += average,
            None => sources.push(NutrientSource {
                food_ref: food_ref.clone(),
                name: name.clone(),
                average,
                share: 0.0,
            }),
        }
    }
    let total: f64 = sources.iter().map(|s| s.average).sum();
    for source in &mut sources {
        source.share = source.average / total;
    }
    sources.retain(|s| s.share >= LEAST_SHARE);
    sources.sort_by(|a, b| b.average.total_cmp(&a.average));
    sources.truncate(MAX_SOURCES);
    Ok(sources)
}

fn idea(
    food: FoodDetail,
    key: &str,
    least: f64,
    last_mg: Option<i64>,
    eaten_before: bool,
) -> Option<NutrientIdea> {
    let amount_mg = food.portion_mg.or(last_mg)?;
    let value = food.nutrients.get(key)? * amount_mg as f64 / PER_100G_MG;
    (value >= least).then(|| NutrientIdea {
        food: food.into(),
        amount_mg,
        value,
        eaten_before,
    })
}

fn best(mut ideas: Vec<NutrientIdea>, limit: usize) -> Vec<NutrientIdea> {
    ideas.sort_by(|a, b| b.value.total_cmp(&a.value));
    ideas.truncate(limit);
    ideas
}

fn ideas(
    conn: &Connection,
    key: &str,
    reference: f64,
    to: &str,
    sources: &[NutrientSource],
) -> AppResult<Vec<NutrientIdea>> {
    let least = reference * IDEA_SHARE;
    let eaten: Vec<(String, i64)> = conn
        .prepare(
            "SELECT food_ref, amount_mg FROM diary
             WHERE deleted = 0 AND date <= ?1 AND julianday(?1) - julianday(date) < ?2
             ORDER BY date DESC, updated_at DESC, rowid DESC",
        )?
        .query_map(params![to, IDEA_DAYS], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let diet = chosen_diet(conn)?;
    let mut seen: HashSet<String> = sources.iter().map(|s| s.food_ref.clone()).collect();
    let own = eaten
        .into_iter()
        .filter(|(food_ref, _)| seen.insert(food_ref.clone()))
        .filter_map(|(food_ref, amount_mg)| {
            let food = get_food(conn, food_ref).ok()?;
            if !diet.allows(food.least_diet) {
                return None;
            }
            idea(food, key, least, Some(amount_mg), true)
        })
        .collect();
    let mut ideas = best(own, MAX_EATEN_IDEAS);
    let others = catalog::suggestions()
        .filter(|food| diet.allows(food.diet))
        .map(from_catalog)
        .filter(|food| !seen.contains(&food.food_ref))
        .filter_map(|food| idea(food, key, least, None, false))
        .collect();
    ideas.extend(best(others, MAX_IDEAS - ideas.len()));
    Ok(ideas)
}

pub fn nutrient_detail(
    conn: &Connection,
    key: String,
    from: String,
    to: String,
) -> AppResult<NutrientDetail> {
    check_date(&from)?;
    check_date(&to)?;
    let Some(nutrient) = catalog::nutrients().iter().find(|n| n.key == key) else {
        return Err(msg(tr!(
            "Unknown nutrient: {key}",
            "Unbekannter Nährstoff: {key}"
        )));
    };
    let sources = sources(conn, nutrient.key, &from, &to)?;
    let helpful = !MAXIMUMS.contains(&nutrient.key) && nutrient.key != FROM_SALT;
    let ideas = match nutrient.reference.filter(|_| helpful) {
        Some(reference) => ideas(conn, nutrient.key, reference, &to, &sources)?,
        None => Vec::new(),
    };
    Ok(NutrientDetail {
        key: nutrient.key,
        unit: nutrient.unit,
        from,
        to,
        sources,
        ideas,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::diary::{delete_entry, save_entry, EntryInput, Meal};
    use crate::diet::Diet;
    use crate::goals::{save_profile, ProfileInput};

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
    fn ideas_follow_the_diet() {
        let conn = conn();
        let ideas = |diet, key: &str| {
            let profile = ProfileInput {
                diet: Some(diet),
                ..Default::default()
            };
            save_profile(&conn, profile).unwrap();
            let day = "2026-03-01".to_string();
            nutrient_detail(&conn, key.into(), day.clone(), day)
                .unwrap()
                .ideas
        };
        for diet in [Diet::Pescetarian, Diet::Vegetarian, Diet::Vegan] {
            for (key, least) in [
                ("vitamin_b12", 6),
                ("iron", 6),
                ("calcium", 6),
                ("iodine", 2),
            ] {
                let found = ideas(diet, key);
                assert!(found.len() >= least, "{diet:?} {key} {}", found.len());
                for idea in found {
                    let code = idea.food.food_ref.strip_prefix("bls:").unwrap();
                    assert!(diet.allows(catalog::food(code).unwrap().diet), "{code}");
                }
            }
        }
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

    fn detail(conn: &Connection, key: &str, from: &str, to: &str) -> NutrientDetail {
        nutrient_detail(conn, key.into(), from.into(), to.into()).unwrap()
    }

    #[test]
    fn sources_are_the_foods_with_the_largest_share() {
        let conn = conn();
        own(&conn, "lentils", r#"{"iron": 8}"#);
        own(&conn, "bread", r#"{"iron": 2}"#);
        own(&conn, "oil", r#"{"iron": 0.01}"#);
        own(&conn, "bar", r#"{"energy_kcal": 100}"#);
        log(&conn, "2026-03-01", "bread", 100_000);
        log(&conn, "2026-03-01", "bar", 100_000);
        log(&conn, "2026-03-02", "lentils", 100_000);
        log(&conn, "2026-03-02", "bread", 100_000);
        log(&conn, "2026-03-02", "oil", 100_000);
        log(&conn, "2026-03-09", "lentils", 900_000);
        let found = detail(&conn, "iron", "2026-03-01", "2026-03-07");
        let shares: Vec<_> = found
            .sources
            .iter()
            .map(|s| (s.name.as_str(), s.average, (s.share * 100.0).round()))
            .collect();
        assert_eq!(shares, [("lentils", 4.0, 67.0), ("bread", 2.0, 33.0)]);
    }

    #[test]
    fn a_nutrient_without_any_amount_has_no_source() {
        let conn = conn();
        own(&conn, "oil", r#"{"iron": 0}"#);
        log(&conn, "2026-03-01", "oil", 100_000);
        let found = detail(&conn, "iron", "2026-03-01", "2026-03-01");
        assert!(found.sources.is_empty());
    }

    #[test]
    fn ideas_start_with_what_the_user_already_eats() {
        let conn = conn();
        for id in ["today", "old", "weak", "gone"] {
            own(&conn, id, r#"{"iron": 5}"#);
        }
        own(&conn, "known", r#"{"iron": 4}"#);
        log(&conn, "2025-11-01", "old", 100_000);
        log(&conn, "2026-03-01", "known", 50_000);
        log(&conn, "2026-03-01", "weak", 20_000);
        log(&conn, "2026-03-01", "gone", 100_000);
        log(&conn, "2026-03-10", "today", 100_000);
        crate::foods::delete_food(&conn, "gone".into()).unwrap();
        let ideas = detail(&conn, "iron", "2026-03-10", "2026-03-10").ideas;
        assert_eq!(ideas.len(), MAX_IDEAS);
        assert_eq!(
            (ideas[0].food.name.as_str(), ideas[0].amount_mg),
            ("known", 50_000)
        );
        assert_eq!(ideas[0].value, 2.0);
        assert_eq!(ideas.iter().filter(|i| i.eaten_before).count(), 1);
        assert!(ideas[1..]
            .windows(2)
            .all(|pair| pair[0].value >= pair[1].value));
        assert!(ideas[1..]
            .iter()
            .all(|i| i.food.food_ref.starts_with("bls:") && i.value >= 1.4));
    }

    #[test]
    fn a_portion_beats_the_last_amount() {
        let conn = conn();
        own(&conn, "bread", r#"{"iron": 4}"#);
        conn.execute("UPDATE foods SET portion_mg = 50000", [])
            .unwrap();
        log(&conn, "2026-03-01", "bread", 300_000);
        let ideas = detail(&conn, "iron", "2026-03-10", "2026-03-10").ideas;
        assert_eq!((ideas[0].amount_mg, ideas[0].value), (50_000, 2.0));
    }

    #[test]
    fn upper_limits_have_sources_but_no_ideas() {
        let conn = conn();
        own(&conn, "crisps", r#"{"salt": 2, "chloride": 1000}"#);
        log(&conn, "2026-03-01", "crisps", 100_000);
        for key in MAXIMUMS.into_iter().chain([FROM_SALT]) {
            assert!(
                detail(&conn, key, "2026-03-01", "2026-03-01")
                    .ideas
                    .is_empty(),
                "{key}"
            );
        }
        let salt = detail(&conn, "salt", "2026-03-01", "2026-03-01");
        assert_eq!(salt.sources[0].share, 1.0);
    }

    #[test]
    fn every_other_nutrient_has_ideas() {
        let conn = conn();
        for nutrient in catalog::nutrients() {
            let helpful = !MAXIMUMS.contains(&nutrient.key)
                && nutrient.key != FROM_SALT
                && nutrient.group != "energy";
            if helpful {
                let found = detail(&conn, nutrient.key, "2026-03-01", "2026-03-01");
                assert!(!found.ideas.is_empty(), "{}", nutrient.key);
                assert!(found.sources.is_empty());
            }
        }
        let unknown = nutrient_detail(
            &conn,
            "gold".into(),
            "2026-03-01".into(),
            "2026-03-01".into(),
        );
        assert!(unknown.is_err());
    }
}
