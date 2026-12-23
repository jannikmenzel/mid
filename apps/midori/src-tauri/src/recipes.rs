use std::collections::HashSet;

use mid_core::error::{msg, AppError, AppResult};
use mid_core::util::new_id;
use mid_core::{records, tr};
use rusqlite::{params, Connection, OptionalExtension};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::diary::check_amount;
use crate::foods::{check_name, get_food, FoodDetail, Macros, Nutrients};

pub const PREFIX: &str = "recipe:";
const MAX_SERVINGS: i64 = 1000;
const MAX_YIELD_MG: i64 = 100_000_000;
const MAX_INGREDIENTS: usize = 100;

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct IngredientInput {
    pub food_ref: String,
    pub amount_mg: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct RecipeInput {
    pub id: Option<String>,
    pub name: String,
    pub servings: i64,
    pub yield_mg: Option<i64>,
    pub ingredients: Vec<IngredientInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Snapshot {
    food_ref: String,
    name: String,
    amount_mg: i64,
    nutrients: Nutrients,
}

#[derive(Debug, Serialize)]
pub struct Ingredient {
    pub food_ref: String,
    pub name: String,
    pub amount_mg: i64,
    #[serde(flatten)]
    pub per_100g: Macros,
}

#[derive(Debug, Serialize)]
pub struct Recipe {
    pub id: String,
    pub name: String,
    pub servings: i64,
    pub yield_mg: Option<i64>,
    pub weight_mg: i64,
    pub serving_mg: i64,
    pub ingredients: Vec<Ingredient>,
    #[serde(flatten)]
    pub per_100g: Macros,
}

struct Stored {
    id: String,
    name: String,
    servings: i64,
    yield_mg: Option<i64>,
    ingredients: Vec<Snapshot>,
}

impl Stored {
    fn weight_mg(&self) -> i64 {
        self.yield_mg
            .unwrap_or_else(|| {
                self.ingredients
                    .iter()
                    .fold(0, |sum, i| sum.saturating_add(i.amount_mg))
            })
            .max(1)
    }

    fn serving_mg(&self) -> i64 {
        let servings = self.servings.max(1);
        (self.weight_mg().saturating_add(servings / 2) / servings).max(1)
    }

    fn per_100g(&self) -> Nutrients {
        let Some(first) = self.ingredients.first() else {
            return Nutrients::new();
        };
        let weight = self.weight_mg() as f64;
        first
            .nutrients
            .keys()
            .filter_map(|key| {
                let sum = self.ingredients.iter().try_fold(0.0, |sum, i| {
                    Some(sum + i.nutrients.get(key)? * i.amount_mg as f64)
                })?;
                Some((key.clone(), sum / weight))
            })
            .collect()
    }
}

fn stored(conn: &Connection, id: Option<&str>) -> AppResult<Vec<Stored>> {
    let mut statement = conn.prepare(
        "SELECT id, name, servings, yield_mg, ingredients FROM recipes
         WHERE deleted = 0 AND (?1 IS NULL OR id = ?1) ORDER BY name COLLATE NOCASE, id",
    )?;
    let recipes = statement
        .query_map([id], |r| {
            Ok(Stored {
                id: r.get(0)?,
                name: r.get(1)?,
                servings: r.get(2)?,
                yield_mg: r.get(3)?,
                ingredients: parse(&r.get::<_, String>(4)?),
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(recipes)
}

fn parse(json: &str) -> Vec<Snapshot> {
    serde_json::from_str(json).unwrap_or_default()
}

fn detail(recipe: &Stored) -> FoodDetail {
    FoodDetail {
        food_ref: format!("{PREFIX}{}", recipe.id),
        name: recipe.name.clone(),
        brand: None,
        portion_name: Some(tr!("Serving", "Portion")),
        portion_mg: Some(recipe.serving_mg()),
        favourite: false,
        nutrients: recipe.per_100g(),
    }
}

pub fn foods(conn: &Connection) -> AppResult<Vec<FoodDetail>> {
    Ok(stored(conn, None)?.iter().map(detail).collect())
}

pub fn food(conn: &Connection, id: &str) -> AppResult<Option<FoodDetail>> {
    Ok(stored(conn, Some(id))?.first().map(detail))
}

pub fn list_recipes(conn: &Connection) -> AppResult<Vec<Recipe>> {
    Ok(stored(conn, None)?
        .into_iter()
        .map(|recipe| Recipe {
            per_100g: Macros::of(&recipe.per_100g(), 1.0),
            weight_mg: recipe.weight_mg(),
            serving_mg: recipe.serving_mg(),
            ingredients: recipe
                .ingredients
                .iter()
                .map(|i| Ingredient {
                    food_ref: i.food_ref.clone(),
                    name: i.name.clone(),
                    amount_mg: i.amount_mg,
                    per_100g: Macros::of(&i.nutrients, 1.0),
                })
                .collect(),
            id: recipe.id,
            name: recipe.name,
            servings: recipe.servings,
            yield_mg: recipe.yield_mg,
        })
        .collect())
}

fn not_found() -> AppError {
    msg(tr!("Recipe not found", "Rezept nicht gefunden"))
}

fn contains(conn: &Connection, food_ref: &str, id: &str) -> AppResult<bool> {
    let mut open = vec![food_ref.to_string()];
    let mut seen = HashSet::new();
    while let Some(next) = open.pop() {
        let Some(inner) = next.strip_prefix(PREFIX) else {
            continue;
        };
        if inner == id {
            return Ok(true);
        }
        if !seen.insert(inner.to_string()) {
            continue;
        }
        let json: Option<String> = conn
            .query_row(
                "SELECT ingredients FROM recipes WHERE id = ?1",
                [inner],
                |r| r.get(0),
            )
            .optional()?;
        open.extend(
            parse(&json.unwrap_or_default())
                .into_iter()
                .map(|i| i.food_ref),
        );
    }
    Ok(false)
}

fn snapshot(conn: &Connection, input: IngredientInput, kept: &[Snapshot]) -> AppResult<Snapshot> {
    check_amount(input.amount_mg)?;
    let (name, nutrients) = match get_food(conn, input.food_ref.clone()) {
        Ok(food) => (food.name, food.nutrients),
        Err(unknown) => {
            let old = kept
                .iter()
                .find(|i| i.food_ref == input.food_ref)
                .ok_or(unknown)?;
            (old.name.clone(), old.nutrients.clone())
        }
    };
    Ok(Snapshot {
        food_ref: input.food_ref,
        name,
        amount_mg: input.amount_mg,
        nutrients,
    })
}

pub fn save_recipe(conn: &Connection, input: RecipeInput) -> AppResult<String> {
    let name = check_name(&input.name)?;
    if !(1..=MAX_SERVINGS).contains(&input.servings) {
        return Err(msg(tr!(
            "Servings have to be between 1 and 1000",
            "Die Portionen müssen zwischen 1 und 1000 liegen"
        )));
    }
    if input
        .yield_mg
        .is_some_and(|mg| !(1..=MAX_YIELD_MG).contains(&mg))
    {
        return Err(msg(tr!(
            "The finished weight has to be above 0 and at most 100 kg",
            "Das fertige Gewicht muss über 0 und darf höchstens 100 kg sein"
        )));
    }
    if !(1..=MAX_INGREDIENTS).contains(&input.ingredients.len()) {
        return Err(msg(tr!(
            "A recipe needs 1 to 100 ingredients",
            "Ein Rezept braucht 1 bis 100 Zutaten"
        )));
    }
    let (id, kept, stamp) = match input.id {
        Some(id) => {
            let (ingredients, previous): (String, String) = conn
                .query_row(
                    "SELECT ingredients, updated_at FROM recipes WHERE id = ?1 AND deleted = 0",
                    [&id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?
                .ok_or_else(not_found)?;
            (id, parse(&ingredients), records::stamp(Some(&previous)))
        }
        None => (new_id(), Vec::new(), records::stamp(None)),
    };
    let mut ingredients = Vec::new();
    for ingredient in input.ingredients {
        if contains(conn, &ingredient.food_ref, &id)? {
            return Err(msg(tr!(
                "A recipe cannot contain itself",
                "Ein Rezept kann sich nicht selbst enthalten"
            )));
        }
        ingredients.push(snapshot(conn, ingredient, &kept)?);
    }
    let ingredients = serde_json::to_string(&ingredients).map_err(|e| msg(e.to_string()))?;
    conn.execute(
        "INSERT INTO recipes (id, name, servings, yield_mg, ingredients, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (id) DO UPDATE SET name = ?2, servings = ?3, yield_mg = ?4,
         ingredients = ?5, updated_at = ?6",
        params![id, name, input.servings, input.yield_mg, ingredients, stamp],
    )?;
    Ok(id)
}

pub fn delete_recipe(conn: &Connection, id: String) -> AppResult<()> {
    if records::tombstone(conn, "recipes", &id, &[])? {
        Ok(())
    } else {
        Err(not_found())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::diary::{delete_entry, get_diary, save_entry, EntryInput, Meal};
    use crate::foods::{delete_food, get_food, save_food, search_foods, FoodInput};

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn food(conn: &Connection, name: &str, nutrients: &[(&str, f64)]) -> String {
        let input = FoodInput {
            id: None,
            name: name.into(),
            brand: None,
            barcode: None,
            portion_name: None,
            portion_mg: None,
            nutrients: nutrients
                .iter()
                .map(|(k, v)| (k.to_string(), Some(*v)))
                .collect(),
        };
        format!("own:{}", save_food(conn, input).unwrap())
    }

    fn part(food_ref: &str, amount_mg: i64) -> IngredientInput {
        IngredientInput {
            food_ref: food_ref.into(),
            amount_mg,
        }
    }

    fn recipe(name: &str, ingredients: Vec<IngredientInput>) -> RecipeInput {
        RecipeInput {
            id: None,
            name: name.into(),
            servings: 4,
            yield_mg: None,
            ingredients,
        }
    }

    fn value(conn: &Connection, id: &str, key: &str) -> Option<f64> {
        get_food(conn, format!("recipe:{id}"))
            .unwrap()
            .nutrients
            .get(key)
            .copied()
    }

    #[test]
    fn values_are_per_100_g_of_the_finished_dish() {
        let conn = conn();
        let a = food(&conn, "Flour", &[("energy_kcal", 300.0), ("protein", 10.0)]);
        let b = food(&conn, "Water", &[("energy_kcal", 0.0), ("protein", 0.0)]);
        let id = save_recipe(
            &conn,
            recipe("Dough", vec![part(&a, 200_000), part(&b, 100_000)]),
        )
        .unwrap();
        assert_eq!(value(&conn, &id, "energy_kcal"), Some(200.0));
        let dish = get_food(&conn, format!("recipe:{id}")).unwrap();
        assert_eq!(dish.portion_mg, Some(75_000));

        let baked = RecipeInput {
            id: Some(id.clone()),
            yield_mg: Some(240_000),
            ..recipe("Dough", vec![part(&a, 200_000), part(&b, 100_000)])
        };
        save_recipe(&conn, baked).unwrap();
        assert_eq!(value(&conn, &id, "energy_kcal"), Some(250.0));
        assert_eq!(value(&conn, &id, "protein"), Some(20.0 / 2.4));
        assert_eq!(value(&conn, &id, "energy_kj"), Some(600.0 * 4.184 / 2.4));
        let listed = list_recipes(&conn).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].weight_mg, 240_000);
        assert_eq!(listed[0].serving_mg, 60_000);
        assert_eq!(listed[0].ingredients[0].name, "Flour");
    }

    #[test]
    fn a_value_one_ingredient_lacks_is_unknown_for_the_recipe() {
        let conn = conn();
        let a = food(&conn, "A", &[("energy_kcal", 100.0), ("protein", 10.0)]);
        let b = food(&conn, "B", &[("energy_kcal", 100.0), ("fat", 0.0)]);
        let id = save_recipe(&conn, recipe("Mix", vec![part(&a, 1000), part(&b, 1000)])).unwrap();
        assert_eq!(value(&conn, &id, "energy_kcal"), Some(100.0));
        assert_eq!(value(&conn, &id, "protein"), None);
        assert_eq!(value(&conn, &id, "fat"), None);
        assert_eq!(list_recipes(&conn).unwrap()[0].per_100g.protein, None);

        let entry = EntryInput {
            id: None,
            date: "2026-03-01".into(),
            meal: Meal::Lunch,
            food_ref: format!("recipe:{id}"),
            amount_mg: 500,
            refresh: false,
        };
        save_entry(&conn, entry).unwrap();
        let day = get_diary(&conn, "2026-03-01".into()).unwrap();
        assert_eq!(day.totals.protein.unknown, 1);
        assert_eq!(day.totals.protein.sum, None);
    }

    #[test]
    fn a_recipe_cannot_contain_itself() {
        let conn = conn();
        let a = food(&conn, "A", &[("energy_kcal", 100.0)]);
        let first = save_recipe(&conn, recipe("First", vec![part(&a, 1000)])).unwrap();
        let second = save_recipe(
            &conn,
            recipe("Second", vec![part(&format!("recipe:{first}"), 1000)]),
        )
        .unwrap();
        let third = save_recipe(
            &conn,
            recipe("Third", vec![part(&format!("recipe:{second}"), 1000)]),
        )
        .unwrap();
        for inner in [&first, &second, &third] {
            let cycle = RecipeInput {
                id: Some(first.clone()),
                ..recipe("First", vec![part(&format!("recipe:{inner}"), 1000)])
            };
            assert!(save_recipe(&conn, cycle).is_err(), "{inner}");
        }
        assert_eq!(value(&conn, &third, "energy_kcal"), Some(100.0));
    }

    #[test]
    fn a_cycle_from_a_merge_does_not_hang() {
        let conn = conn();
        for (id, other) in [("x", "y"), ("y", "x")] {
            conn.execute(
                "INSERT INTO recipes (id, name, ingredients, updated_at) VALUES (?1, ?1, ?2, '2026-01-01T00:00:00.000Z')",
                [
                    id,
                    &format!(r#"[{{"food_ref":"recipe:{other}","name":"{other}","amount_mg":1000,"nutrients":{{}}}}]"#),
                ],
            )
            .unwrap();
        }
        assert_eq!(list_recipes(&conn).unwrap().len(), 2);
        let top = save_recipe(&conn, recipe("Top", vec![part("recipe:x", 1000)])).unwrap();
        assert!(get_food(&conn, format!("recipe:{top}")).is_ok());
        let again = RecipeInput {
            id: Some("x".into()),
            ..recipe("x", vec![part("recipe:y", 1000)])
        };
        assert!(save_recipe(&conn, again).is_err());
    }

    #[test]
    fn a_saved_recipe_takes_fresh_values_and_keeps_those_of_deleted_foods() {
        let conn = conn();
        let a = food(&conn, "A", &[("energy_kcal", 100.0)]);
        let id = save_recipe(&conn, recipe("R", vec![part(&a, 100_000)])).unwrap();
        let change = FoodInput {
            id: Some(a[4..].to_string()),
            name: "A2".into(),
            brand: None,
            barcode: None,
            portion_name: None,
            portion_mg: None,
            nutrients: [("energy_kcal".to_string(), Some(200.0))].into(),
        };
        save_food(&conn, change).unwrap();
        assert_eq!(value(&conn, &id, "energy_kcal"), Some(100.0));
        let again = || RecipeInput {
            id: Some(id.clone()),
            ..recipe("R", vec![part(&a, 100_000)])
        };
        save_recipe(&conn, again()).unwrap();
        assert_eq!(value(&conn, &id, "energy_kcal"), Some(200.0));
        delete_food(&conn, a[4..].to_string()).unwrap();
        save_recipe(&conn, again()).unwrap();
        assert_eq!(value(&conn, &id, "energy_kcal"), Some(200.0));
        assert!(save_recipe(&conn, recipe("New", vec![part(&a, 1)])).is_err());
    }

    #[test]
    fn recipes_are_searched_logged_and_deleted() {
        let conn = conn();
        let a = food(&conn, "A", &[("energy_kcal", 100.0)]);
        let id = save_recipe(&conn, recipe("Linsensuppe Oma", vec![part(&a, 400_000)])).unwrap();
        let found = search_foods(&conn, "linsensuppe oma".into(), None).unwrap();
        assert_eq!(found[0].food_ref, format!("recipe:{id}"));
        assert_eq!(found[0].per_100g.kcal, Some(100.0));
        let entry = EntryInput {
            id: None,
            date: "2026-03-01".into(),
            meal: Meal::Dinner,
            food_ref: found[0].food_ref.clone(),
            amount_mg: found[0].portion_mg.unwrap(),
            refresh: false,
        };
        let saved = save_entry(&conn, entry).unwrap();
        assert_eq!(saved.eaten.kcal, Some(100.0));
        delete_recipe(&conn, id.clone()).unwrap();
        assert!(list_recipes(&conn).unwrap().is_empty());
        assert!(get_food(&conn, format!("recipe:{id}")).is_err());
        assert!(delete_recipe(&conn, id).is_err());
        assert_eq!(
            get_diary(&conn, "2026-03-01".into()).unwrap().entries[0].name,
            "Linsensuppe Oma"
        );
        delete_entry(&conn, saved.id).unwrap();
    }

    #[test]
    fn recipe_input_is_validated() {
        let conn = conn();
        let ok = || recipe("R", vec![part("bls:B101000", 1000)]);
        let bad = [
            RecipeInput {
                name: "  ".into(),
                ..ok()
            },
            RecipeInput {
                name: "x".repeat(201),
                ..ok()
            },
            RecipeInput {
                servings: 0,
                ..ok()
            },
            RecipeInput {
                servings: 1001,
                ..ok()
            },
            RecipeInput {
                yield_mg: Some(0),
                ..ok()
            },
            RecipeInput {
                yield_mg: Some(100_000_001),
                ..ok()
            },
            RecipeInput {
                ingredients: Vec::new(),
                ..ok()
            },
            RecipeInput {
                ingredients: (0..101).map(|_| part("bls:B101000", 1)).collect(),
                ..ok()
            },
            RecipeInput {
                ingredients: vec![part("bls:B101000", 0)],
                ..ok()
            },
            RecipeInput {
                ingredients: vec![part("bls:B101000", 10_000_001)],
                ..ok()
            },
            RecipeInput {
                ingredients: vec![part("bls:nope", 1)],
                ..ok()
            },
            RecipeInput {
                id: Some("missing".into()),
                ..ok()
            },
        ];
        for (i, input) in bad.into_iter().enumerate() {
            assert!(save_recipe(&conn, input).is_err(), "{i}");
        }
        assert!(save_recipe(&conn, ok()).is_ok());
    }
}
