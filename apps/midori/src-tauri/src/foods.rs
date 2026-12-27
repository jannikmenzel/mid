use std::collections::{BTreeMap, HashSet};

use mid_core::error::{msg, AppResult};
use mid_core::i18n::is_de;
use mid_core::util::new_id;
use mid_core::{records, tr};
use rusqlite::{params, Connection, OptionalExtension};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::barcode;
use crate::catalog::{self, Query, Rank};
use crate::diet::Diet;
use crate::recipes;

pub type Nutrients = BTreeMap<String, f64>;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Macros {
    pub kcal: Option<f64>,
    pub protein: Option<f64>,
    pub carbs: Option<f64>,
    pub fat: Option<f64>,
}

#[derive(Debug, Serialize)]
pub struct FoodSummary {
    pub food_ref: String,
    pub name: String,
    pub brand: Option<String>,
    pub portion_name: Option<String>,
    pub portion_mg: Option<i64>,
    pub favourite: bool,
    #[serde(flatten)]
    pub per_100g: Macros,
}

#[derive(Debug, Serialize)]
pub struct FoodDetail {
    pub food_ref: String,
    pub name: String,
    pub brand: Option<String>,
    pub portion_name: Option<String>,
    pub portion_mg: Option<i64>,
    pub favourite: bool,
    pub diet: Option<Diet>,
    #[serde(skip)]
    pub least_diet: Option<Diet>,
    pub nutrients: Nutrients,
}

#[derive(Debug, Serialize)]
pub struct OwnFood {
    pub id: String,
    pub name: String,
    pub brand: Option<String>,
    pub barcode: Option<String>,
    pub portion_name: Option<String>,
    pub portion_mg: Option<i64>,
    pub diet: Option<Diet>,
    pub nutrients: Nutrients,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct FoodInput {
    pub id: Option<String>,
    pub name: String,
    pub brand: Option<String>,
    pub barcode: Option<String>,
    pub portion_name: Option<String>,
    pub portion_mg: Option<i64>,
    pub diet: Option<Diet>,
    pub nutrients: BTreeMap<String, Option<f64>>,
}

const DEFAULT_LIMIT: usize = 20;
const MAX_LIMIT: usize = 100;
pub(crate) const OWN: &str = "own:";
pub(crate) const CATALOG: &str = "bls:";
const KJ_PER_KCAL: f64 = 4.184;
const MAX_KCAL: f64 = 1000.0;
const MAX_NAME: usize = 200;
const MAX_BRAND: usize = 100;
const MAX_PORTION_NAME: usize = 50;

impl Macros {
    pub fn of(nutrients: &Nutrients, factor: f64) -> Self {
        let get = |key: &str| nutrients.get(key).map(|v| v * factor);
        Self {
            kcal: get("energy_kcal"),
            protein: get("protein"),
            carbs: get("carbs"),
            fat: get("fat"),
        }
    }
}

impl From<FoodDetail> for FoodSummary {
    fn from(food: FoodDetail) -> Self {
        Self {
            per_100g: Macros::of(&food.nutrients, 1.0),
            food_ref: food.food_ref,
            name: food.name,
            brand: food.brand,
            portion_name: food.portion_name,
            portion_mg: food.portion_mg,
            favourite: food.favourite,
        }
    }
}

pub fn parse_nutrients(json: &str) -> Nutrients {
    serde_json::from_str::<BTreeMap<String, Option<f64>>>(json)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(key, value)| Some((key, value?)))
        .collect()
}

pub(crate) fn from_catalog(food: &catalog::Food) -> FoodDetail {
    let name = if is_de() {
        &food.name_de
    } else {
        &food.name_en
    };
    let portion_name = |p: catalog::Portion| if is_de() { p.name_de } else { p.name_en };
    FoodDetail {
        food_ref: format!("{CATALOG}{}", food.code),
        name: name.to_string(),
        brand: None,
        portion_name: food.portion.map(|p| portion_name(p).to_string()),
        portion_mg: food.portion.map(|p| p.mg),
        favourite: false,
        diet: food.diet,
        least_diet: food.diet,
        nutrients: catalog::nutrients()
            .iter()
            .zip(&food.values)
            .filter_map(|(nutrient, value)| Some((nutrient.key.to_string(), (*value)?)))
            .collect(),
    }
}

fn with_kj(mut nutrients: Nutrients) -> Nutrients {
    if let Some(kcal) = nutrients.get("energy_kcal") {
        let kj = kcal * KJ_PER_KCAL;
        nutrients.insert("energy_kj".into(), kj);
    }
    nutrients
}

fn stored_foods(conn: &Connection, id: Option<&str>) -> AppResult<Vec<OwnFood>> {
    let mut statement = conn.prepare(
        "SELECT id, name, brand, portion_name, portion_mg, nutrients, barcode, diet FROM foods
         WHERE deleted = 0 AND (?1 IS NULL OR id = ?1) ORDER BY name COLLATE NOCASE, id",
    )?;
    let foods = statement
        .query_map([id], |r| {
            Ok(OwnFood {
                id: r.get(0)?,
                name: r.get(1)?,
                brand: r.get(2)?,
                portion_name: r.get(3)?,
                portion_mg: r.get(4)?,
                nutrients: parse_nutrients(&r.get::<_, String>(5)?),
                barcode: r.get(6)?,
                diet: r.get::<_, Option<String>>(7)?.as_deref().and_then(Diet::of),
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(foods)
}

fn own_foods(conn: &Connection, id: Option<&str>) -> AppResult<Vec<FoodDetail>> {
    Ok(stored_foods(conn, id)?
        .into_iter()
        .map(|food| FoodDetail {
            food_ref: format!("{OWN}{}", food.id),
            name: food.name,
            brand: food.brand,
            portion_name: food.portion_name,
            portion_mg: food.portion_mg,
            favourite: false,
            diet: food.diet,
            least_diet: food.diet,
            nutrients: with_kj(food.nutrients),
        })
        .collect())
}

pub fn food_with_barcode(conn: &Connection, barcode: &str) -> AppResult<Option<FoodDetail>> {
    let id: Option<String> = conn
        .query_row(
            "SELECT id FROM foods WHERE deleted = 0 AND barcode = ?1
             ORDER BY updated_at DESC, id LIMIT 1",
            [barcode],
            |r| r.get(0),
        )
        .optional()?;
    id.map(|id| get_food(conn, format!("{OWN}{id}")))
        .transpose()
}

fn check_barcode(text: Option<String>) -> AppResult<Option<String>> {
    let Some(text) = text.filter(|t| !t.trim().is_empty()) else {
        return Ok(None);
    };
    barcode::normalize(&text).map(Some).ok_or_else(|| {
        msg(tr!(
            "This barcode is not valid, check the digits",
            "Dieser Barcode ist ungültig, prüf die Ziffern"
        ))
    })
}

pub fn list_foods(conn: &Connection) -> AppResult<Vec<OwnFood>> {
    stored_foods(conn, None)
}

pub fn check_name(name: &str) -> AppResult<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME {
        return Err(msg(tr!(
            "Enter a name of at most 200 characters",
            "Gib einen Namen mit höchstens 200 Zeichen ein"
        )));
    }
    Ok(name.to_string())
}

fn optional_text(text: Option<String>, max: usize) -> AppResult<Option<String>> {
    let text = text.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
    if text.as_ref().is_some_and(|t| t.chars().count() > max) {
        return Err(msg(tr!(
            "At most {max} characters",
            "Höchstens {max} Zeichen"
        )));
    }
    Ok(text)
}

fn maximum(unit: &str) -> f64 {
    match unit {
        "kcal" => MAX_KCAL,
        "g" => 100.0,
        "mg" => 100_000.0,
        _ => 100_000_000.0,
    }
}

fn check_nutrients(input: BTreeMap<String, Option<f64>>) -> AppResult<Nutrients> {
    if input.get("energy_kj").is_some_and(Option::is_some)
        && input.get("energy_kcal").copied().flatten().is_none()
    {
        return Err(msg(tr!(
            "Enter the energy in kcal",
            "Gib die Energie in kcal an"
        )));
    }
    let mut nutrients = Nutrients::new();
    for (key, value) in input {
        let Some(nutrient) = catalog::nutrients().iter().find(|n| n.key == key) else {
            return Err(msg(tr!(
                "Unknown nutrient: {key}",
                "Unbekannter Nährstoff: {key}"
            )));
        };
        let Some(value) = value else { continue };
        if key == "energy_kj" {
            continue;
        }
        if !(0.0..=maximum(nutrient.unit)).contains(&value) {
            return Err(msg(tr!(
                "Impossible value per 100 g: {key}",
                "Unmöglicher Wert pro 100 g: {key}"
            )));
        }
        nutrients.insert(key, value);
    }
    Ok(nutrients)
}

pub fn save_food(conn: &Connection, input: FoodInput) -> AppResult<String> {
    let name = check_name(&input.name)?;
    let brand = optional_text(input.brand, MAX_BRAND)?;
    let barcode = check_barcode(input.barcode)?;
    let portion_name = optional_text(input.portion_name, MAX_PORTION_NAME)?;
    if let Some(mg) = input.portion_mg {
        crate::diary::check_amount(mg)?;
    } else if portion_name.is_some() {
        return Err(msg(tr!(
            "Enter the weight of the portion",
            "Gib das Gewicht der Portion an"
        )));
    }
    let nutrients = serde_json::to_string(&check_nutrients(input.nutrients)?)
        .map_err(|e| msg(e.to_string()))?;
    let (id, stamp) = match input.id {
        Some(id) => {
            let previous: String = conn
                .query_row(
                    "SELECT updated_at FROM foods WHERE id = ?1 AND deleted = 0",
                    [&id],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or_else(food_not_found)?;
            (id, records::stamp(Some(&previous)))
        }
        None => (new_id(), records::stamp(None)),
    };
    conn.execute(
        "INSERT INTO foods (id, name, brand, portion_name, portion_mg, nutrients, updated_at, barcode, diet)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT (id) DO UPDATE SET name = ?2, brand = ?3, portion_name = ?4, portion_mg = ?5,
         nutrients = ?6, updated_at = ?7, barcode = ?8, diet = ?9",
        params![
            id,
            name,
            brand,
            portion_name,
            input.portion_mg,
            nutrients,
            stamp,
            barcode,
            input.diet.map(Diet::key)
        ],
    )?;
    Ok(id)
}

fn food_not_found() -> mid_core::error::AppError {
    msg(tr!("Food not found", "Lebensmittel nicht gefunden"))
}

pub fn delete_food(conn: &Connection, id: String) -> AppResult<()> {
    if records::tombstone(conn, "foods", &id, &["diet"])? {
        Ok(())
    } else {
        Err(food_not_found())
    }
}

pub(crate) fn favourite_refs(conn: &Connection) -> AppResult<HashSet<String>> {
    let refs = conn
        .prepare("SELECT id FROM favourites WHERE deleted = 0")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(refs)
}

pub fn set_favourite(conn: &Connection, food_ref: String, on: bool) -> AppResult<()> {
    if !on {
        records::tombstone(conn, "favourites", &food_ref, &[])?;
        return Ok(());
    }
    get_food(conn, food_ref.clone())?;
    let existing: Option<(bool, String)> = conn
        .query_row(
            "SELECT deleted, updated_at FROM favourites WHERE id = ?1",
            [&food_ref],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    match existing {
        Some((false, _)) => {}
        Some((true, previous)) => {
            conn.execute(
                "UPDATE favourites SET deleted = 0, updated_at = ?2 WHERE id = ?1",
                [&food_ref, &records::stamp(Some(&previous))],
            )?;
        }
        None => {
            conn.execute(
                "INSERT INTO favourites (id, updated_at) VALUES (?1, ?2)",
                [&food_ref, &records::stamp(None)],
            )?;
        }
    }
    Ok(())
}

fn favourite_foods(conn: &Connection, limit: usize) -> AppResult<Vec<FoodSummary>> {
    let mut foods: Vec<FoodDetail> = favourite_refs(conn)?
        .into_iter()
        .filter_map(|food_ref| get_food(conn, food_ref).ok())
        .collect();
    foods.sort_by_cached_key(|f| (f.name.to_lowercase(), f.food_ref.clone()));
    Ok(foods.into_iter().take(limit).map(Into::into).collect())
}

pub fn search_foods(
    conn: &Connection,
    query: String,
    limit: Option<usize>,
) -> AppResult<Vec<FoodSummary>> {
    let limit = limit.unwrap_or(DEFAULT_LIMIT).min(MAX_LIMIT);
    let text = query.as_str();
    let Some(query) = Query::new(text) else {
        return if text.trim().is_empty() {
            favourite_foods(conn, limit)
        } else {
            Ok(Vec::new())
        };
    };
    if let Some(food) = barcode::normalize(text)
        .map(|code| food_with_barcode(conn, &code))
        .transpose()?
        .flatten()
    {
        return Ok(vec![food.into()].into_iter().take(limit).collect());
    }
    let favourites = favourite_refs(conn)?;
    let mut own = own_foods(conn, None)?;
    own.extend(recipes::foods(conn)?);
    let mut hits: Vec<(Rank, FoodDetail)> = own
        .into_iter()
        .filter_map(|food| {
            let text = match &food.brand {
                Some(brand) => format!("{} {brand}", food.name),
                None => food.name.clone(),
            };
            let rank = [query.rank(&food.name), query.rank(&text)]
                .into_iter()
                .flatten()
                .min()?;
            Some((rank, food))
        })
        .collect();
    let mut others = 0;
    for (rank, food) in catalog::ranked(&query) {
        let favourite = favourites.contains(&format!("{CATALOG}{}", food.code));
        if !favourite {
            others += 1;
        }
        if favourite || others <= limit {
            hits.push((rank, from_catalog(food)));
        }
    }
    for (_, food) in &mut hits {
        food.favourite = favourites.contains(&food.food_ref);
    }
    hits.sort_by_key(|(rank, food)| (!food.favourite, *rank));
    Ok(hits
        .into_iter()
        .take(limit)
        .map(|(_, food)| food.into())
        .collect())
}

pub fn get_food(conn: &Connection, food_ref: String) -> AppResult<FoodDetail> {
    let food = if let Some(code) = food_ref.strip_prefix(CATALOG) {
        catalog::food(code).map(from_catalog)
    } else if let Some(id) = food_ref.strip_prefix(OWN) {
        own_foods(conn, Some(id))?.pop()
    } else if let Some(id) = food_ref.strip_prefix(recipes::PREFIX) {
        recipes::food(conn, id)?
    } else {
        None
    };
    let mut food = food.ok_or_else(|| {
        msg(tr!(
            "Unknown food: {food_ref}",
            "Unbekanntes Lebensmittel: {food_ref}"
        ))
    })?;
    food.favourite = conn.query_row(
        "SELECT COUNT(*) > 0 FROM favourites WHERE id = ?1 AND deleted = 0",
        [&food.food_ref],
        |r| r.get(0),
    )?;
    Ok(food)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mid_core::settings::{save_settings, CoreSettings};

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn own(conn: &Connection, id: &str, name: &str, brand: Option<&str>, deleted: bool) {
        conn.execute(
            "INSERT INTO foods (id, name, brand, portion_name, portion_mg, nutrients, updated_at, deleted)
             VALUES (?1, ?2, ?3, 'Becher', 150000, '{\"energy_kcal\": 100, \"protein\": null}', '2026-01-01T00:00:00.000Z', ?4)",
            rusqlite::params![id, name, brand, deleted],
        )
        .unwrap();
    }

    fn refs(conn: &Connection, query: &str) -> Vec<String> {
        search_foods(conn, query.into(), None)
            .unwrap()
            .into_iter()
            .map(|f| f.food_ref)
            .collect()
    }

    #[test]
    fn search_covers_the_catalog_and_own_foods() {
        let conn = conn();
        own(&conn, "a", "Skyr Natur", Some("Hofgut"), false);
        own(&conn, "b", "Skyr Vanille", None, true);
        assert_eq!(refs(&conn, "skyr")[0], "own:a");
        assert!(!refs(&conn, "skyr").contains(&"own:b".to_string()));
        assert_eq!(refs(&conn, "hofgut"), ["own:a"]);
        assert!(refs(&conn, "Apfel")[0].starts_with("bls:"));
        assert!(refs(&conn, "  ").is_empty());
    }

    #[test]
    fn search_limits_the_results() {
        let conn = conn();
        assert_eq!(search_foods(&conn, "a".into(), None).unwrap().len(), 20);
        assert_eq!(search_foods(&conn, "a".into(), Some(3)).unwrap().len(), 3);
        assert_eq!(
            search_foods(&conn, "a".into(), Some(100_000))
                .unwrap()
                .len(),
            100
        );
        assert!(search_foods(&conn, "a".into(), Some(0)).unwrap().is_empty());
    }

    #[test]
    fn a_food_is_read_by_its_reference() {
        let conn = conn();
        own(&conn, "a", "Skyr", None, false);
        let food = get_food(&conn, "own:a".into()).unwrap();
        assert_eq!(food.nutrients.get("energy_kcal"), Some(&100.0));
        assert!(!food.nutrients.contains_key("protein"));
        assert_eq!(food.portion_mg, Some(150_000));
        let bread = get_food(&conn, "bls:B101000".into()).unwrap();
        assert_eq!(bread.nutrients.get("energy_kcal"), Some(&210.0));
        assert_eq!(bread.portion_name.as_deref(), Some("Slice"));
        assert_eq!(bread.portion_mg, Some(50_000));
        for unknown in ["", "own:x", "bls:nope", "recipe:a", "B101000"] {
            assert!(get_food(&conn, unknown.into()).is_err(), "{unknown}");
        }
    }

    #[test]
    fn names_follow_the_app_language() {
        let conn = conn();
        let name = |conn: &Connection| get_food(conn, "bls:B101000".into()).unwrap().name;
        assert_eq!(name(&conn), "Wholemeal bread");
        save_settings(
            &conn,
            CoreSettings {
                language: "de".into(),
                check_updates: true,
                onboarded: false,
            },
        )
        .unwrap();
        assert_eq!(name(&conn), "Vollkornbrot");
    }

    fn input(name: &str, nutrients: &[(&str, Option<f64>)]) -> FoodInput {
        FoodInput {
            id: None,
            name: name.into(),
            brand: None,
            barcode: None,
            portion_name: None,
            portion_mg: None,
            diet: None,
            nutrients: nutrients.iter().map(|(k, v)| (k.to_string(), *v)).collect(),
        }
    }

    #[test]
    fn an_own_food_is_found_by_its_barcode() {
        let conn = conn();
        let with_code = |code: &str| FoodInput {
            barcode: Some(code.into()),
            ..input("Riegel", &[])
        };
        let id = save_food(&conn, with_code(" 4006381 333931 ")).unwrap();
        assert_eq!(
            list_foods(&conn).unwrap()[0].barcode.as_deref(),
            Some("4006381333931")
        );
        assert_eq!(refs(&conn, "4006381333931"), [format!("own:{id}")]);
        assert_eq!(refs(&conn, "04006381333931"), [format!("own:{id}")]);
        assert!(refs(&conn, "96385074").is_empty());
        assert!(save_food(&conn, with_code("4006381333930")).is_err());

        let cleared = FoodInput {
            id: Some(id.clone()),
            ..with_code(" ")
        };
        save_food(&conn, cleared).unwrap();
        assert!(refs(&conn, "4006381333931").is_empty());
    }

    #[test]
    fn an_own_food_keeps_its_diet() {
        let conn = conn();
        let food = FoodInput {
            diet: Some(Diet::Vegetarian),
            ..input("Riegel", &[])
        };
        let id = save_food(&conn, food).unwrap();
        assert_eq!(list_foods(&conn).unwrap()[0].diet, Some(Diet::Vegetarian));
        let detail = get_food(&conn, format!("own:{id}")).unwrap();
        assert_eq!(detail.diet, Some(Diet::Vegetarian));
        let cleared = FoodInput {
            id: Some(id),
            ..input("Riegel", &[])
        };
        save_food(&conn, cleared).unwrap();
        assert_eq!(list_foods(&conn).unwrap()[0].diet, None);
    }

    #[test]
    fn a_deleted_food_loses_its_barcode() {
        let conn = conn();
        let food = FoodInput {
            barcode: Some("4006381333931".into()),
            ..input("Riegel", &[])
        };
        let id = save_food(&conn, food).unwrap();
        delete_food(&conn, id).unwrap();
        assert!(food_with_barcode(&conn, "4006381333931").unwrap().is_none());
        let left: Option<String> = conn
            .query_row("SELECT barcode FROM foods", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, None);
    }

    #[test]
    fn an_own_food_is_saved_listed_changed_and_deleted() {
        let conn = conn();
        let new = FoodInput {
            brand: Some("  ".into()),
            portion_name: Some(" Becher ".into()),
            portion_mg: Some(150_000),
            ..input(
                "  Skyr ",
                &[
                    ("energy_kcal", Some(60.0)),
                    ("protein", None),
                    ("fat", Some(0.0)),
                ],
            )
        };
        let id = save_food(&conn, new).unwrap();
        let listed = list_foods(&conn).unwrap();
        assert_eq!(listed[0].id, id);
        assert_eq!(listed[0].name, "Skyr");
        assert_eq!(listed[0].brand, None);
        assert_eq!(listed[0].portion_name.as_deref(), Some("Becher"));
        assert_eq!(
            listed[0].nutrients.keys().collect::<Vec<_>>(),
            ["energy_kcal", "fat"]
        );
        let food = get_food(&conn, format!("own:{id}")).unwrap();
        assert_eq!(food.nutrients.get("energy_kj"), Some(&(60.0 * 4.184)));
        assert!(!food.nutrients.contains_key("protein"));

        let change = FoodInput {
            id: Some(id.clone()),
            ..input(
                "Quark",
                &[("energy_kj", Some(1.0)), ("energy_kcal", Some(70.0))],
            )
        };
        assert_eq!(save_food(&conn, change.clone()).unwrap(), id);
        let food = get_food(&conn, format!("own:{id}")).unwrap();
        assert_eq!(food.nutrients.get("energy_kj"), Some(&(70.0 * 4.184)));
        delete_food(&conn, id.clone()).unwrap();
        assert!(list_foods(&conn).unwrap().is_empty());
        assert!(delete_food(&conn, id).is_err());
        assert!(save_food(&conn, change).is_err());
    }

    #[test]
    fn own_food_input_is_validated() {
        let conn = conn();
        let ok = || input("A", &[]);
        let bad = [
            input(" ", &[]),
            input(&"x".repeat(201), &[]),
            FoodInput {
                brand: Some("x".repeat(101)),
                ..ok()
            },
            FoodInput {
                portion_name: Some("x".repeat(51)),
                portion_mg: Some(1),
                ..ok()
            },
            FoodInput {
                portion_name: Some("Becher".into()),
                ..ok()
            },
            FoodInput {
                portion_mg: Some(0),
                ..ok()
            },
            FoodInput {
                portion_mg: Some(10_000_001),
                ..ok()
            },
            input("A", &[("caffeine", Some(1.0))]),
            input("A", &[("caffeine", None)]),
            input("A", &[("protein", Some(-0.1))]),
            input("A", &[("protein", Some(f64::NAN))]),
            input("A", &[("protein", Some(f64::INFINITY))]),
            input("A", &[("protein", Some(100.1))]),
            input("A", &[("iron", Some(100_001.0))]),
            input("A", &[("iodine", Some(100_000_001.0))]),
            input("A", &[("energy_kcal", Some(1001.0))]),
            input("A", &[("energy_kj", Some(100.0))]),
        ];
        for (i, food) in bad.into_iter().enumerate() {
            assert!(save_food(&conn, food).is_err(), "{i}");
        }
        assert!(list_foods(&conn).unwrap().is_empty());
        let edge = input(
            "Öl 🫒 '; DROP TABLE foods",
            &[("fat", Some(100.0)), ("energy_kcal", Some(1000.0))],
        );
        assert!(save_food(&conn, edge).is_ok());
    }

    #[test]
    fn deleting_an_own_food_leaves_diary_entries_unchanged() {
        let conn = conn();
        let id = save_food(&conn, input("Skyr", &[("energy_kcal", Some(60.0))])).unwrap();
        let entry = crate::diary::EntryInput {
            id: None,
            date: "2026-03-01".into(),
            meal: crate::diary::Meal::Lunch,
            food_ref: format!("own:{id}"),
            amount_mg: 200_000,
            refresh: false,
        };
        crate::diary::save_entry(&conn, entry).unwrap();
        delete_food(&conn, id).unwrap();
        let day = crate::diary::get_diary(&conn, "2026-03-01".into()).unwrap();
        assert_eq!(day.entries[0].name, "Skyr");
        assert_eq!(day.entries[0].eaten.kcal, Some(120.0));
    }

    fn row(conn: &Connection) -> (i64, String) {
        conn.query_row("SELECT deleted, updated_at FROM favourites", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .unwrap()
    }

    #[test]
    fn a_favourite_is_tombstoned_and_revived_with_a_newer_stamp() {
        let conn = conn();
        let food = || "bls:B101000".to_string();
        set_favourite(&conn, food(), false).unwrap();
        set_favourite(&conn, food(), true).unwrap();
        let (_, first) = row(&conn);
        set_favourite(&conn, food(), true).unwrap();
        assert_eq!(row(&conn), (0, first.clone()));
        assert!(get_food(&conn, food()).unwrap().favourite);
        set_favourite(&conn, food(), false).unwrap();
        let (deleted, second) = row(&conn);
        assert_eq!(deleted, 1);
        assert!(second > first);
        assert!(!get_food(&conn, food()).unwrap().favourite);
        set_favourite(&conn, food(), true).unwrap();
        let (deleted, third) = row(&conn);
        assert_eq!(deleted, 0);
        assert!(third > second);
        assert!(set_favourite(&conn, "bls:nope".into(), true).is_err());
    }

    #[test]
    fn favourites_lead_the_empty_search_and_rank_higher() {
        let conn = conn();
        let plain = refs(&conn, "Apfel");
        let later = plain[5].clone();
        let id = save_food(&conn, input("Zwieback", &[])).unwrap();
        set_favourite(&conn, later.clone(), true).unwrap();
        set_favourite(&conn, format!("own:{id}"), true).unwrap();
        assert_eq!(refs(&conn, "Apfel")[0], later);
        assert_eq!(
            search_foods(&conn, "Apfel".into(), Some(1)).unwrap()[0].food_ref,
            later
        );
        assert_eq!(
            refs(&conn, "Apfel").iter().filter(|r| **r == later).count(),
            1
        );
        let empty = search_foods(&conn, " ".into(), None).unwrap();
        assert_eq!(empty.len(), 2);
        assert!(empty.iter().all(|f| f.favourite));
        assert_eq!(search_foods(&conn, "".into(), Some(1)).unwrap().len(), 1);
        delete_food(&conn, id).unwrap();
        assert_eq!(refs(&conn, ""), [later]);
    }

    #[test]
    fn favourites_survive_a_merge_between_two_devices() {
        use mid_core::sync::{Local, Records};
        use mid_core::{AppState, SyncKind};
        crate::init();
        let SyncKind::Records { tables, .. } = crate::CONFIG.sync else {
            panic!("Midori syncs records");
        };
        let root = std::env::temp_dir().join(format!("midori-{}", mid_core::util::new_id()));
        let first = AppState::open(&root.join("first")).unwrap();
        let second = AppState::open(&root.join("second")).unwrap();
        let sync = |from: &AppState, to: &AppState| {
            let snapshot = Records {
                state: from,
                tables,
            }
            .export()
            .unwrap();
            Records { state: to, tables }.merge(&snapshot).unwrap();
        };
        let favourites = |state: &AppState| {
            let mut found = refs(&state.conn().unwrap(), "");
            found.sort();
            found
        };
        set_favourite(&first.conn().unwrap(), "bls:B101000".into(), true).unwrap();
        set_favourite(&second.conn().unwrap(), "bls:F110100".into(), true).unwrap();
        sync(&first, &second);
        sync(&second, &first);
        assert_eq!(favourites(&first), ["bls:B101000", "bls:F110100"]);
        assert_eq!(favourites(&second), favourites(&first));

        set_favourite(&first.conn().unwrap(), "bls:B101000".into(), false).unwrap();
        sync(&first, &second);
        assert_eq!(favourites(&second), ["bls:F110100"]);
        set_favourite(&second.conn().unwrap(), "bls:B101000".into(), true).unwrap();
        sync(&second, &first);
        assert_eq!(favourites(&first), ["bls:B101000", "bls:F110100"]);
        drop((first, second));
        std::fs::remove_dir_all(root).unwrap();
    }
}
