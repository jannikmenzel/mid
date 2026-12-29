use mid_core::settings::{CoreSettings, McpAccess};

use crate::activity::{Activity, DayInput, WorkoutInput};
use crate::body::{Measurement, MeasurementInput, TrendPoint};
use crate::diary::{Day, DayTotals, Entry, EntryInput, FoodAmount, Meal, UsualFood};
use crate::energy::EnergyNeed;
use crate::foods::{FoodDetail, FoodInput, FoodSummary, OwnFood};
use crate::goals::{ProfileInput, Targets};
use crate::nutrients::{NutrientDetail, NutrientRow};
use crate::products::{BarcodeMatch, ProductDatabase};
use crate::recipes::{Recipe, RecipeInput};
use crate::score::HealthScore;
use crate::sleep::{Sleep, SleepInput};
use crate::today::Today;
use crate::water::Water;
use crate::week::WeekReview;
use crate::weight_goal::WeightGoal;

mid_core::commands! {
    read settings::get_settings() -> CoreSettings, "Returns the app settings: language, update checks and whether onboarding is done.";
    app settings::save_settings(settings: CoreSettings) -> CoreSettings, "Saves the app settings.";
    app settings::get_mcp_access() -> McpAccess, "Returns the MCP access settings.";
    app settings::save_mcp_access(access: McpAccess) -> McpAccess, "Saves the MCP access settings.";

    read foods::search_foods(query: String, limit: Option<usize>) -> Vec<FoodSummary>, "Searches foods of the BLS database, own foods and own recipes by German or English name or brand, favourites and then best matches first. An empty query returns the favourites only. kcal, protein, carbs and fat are per 100 g (for a recipe: of the finished dish), null means unknown. food_ref is what save_entry takes. limit defaults to 20, at most 100.";
    read foods::get_food(food_ref: String) -> FoodDetail, "Returns one food (bls:, own: or recipe: reference) with all known nutrients per 100 g, keyed by nutrient such as energy_kcal, protein, carbs, fat or iron. Energy is kcal or kJ, protein, carbs, fat and fibre are grams, vitamins and minerals mg or µg as is usual for EU labels. A missing key means unknown, not zero. portion_mg is one portion, for a recipe one serving.";
    read foods::list_foods() -> Vec<OwnFood>, "Lists the own foods with their known nutrients per 100 g. A missing key means unknown.";
    write foods::save_food(input: FoodInput) -> String, "Creates an own food (without id) or replaces one (with id) and returns the id. Its food_ref is own:<id>. nutrients are per 100 g, keyed like in get_food: leave out or send null for unknown, never 0. energy_kj is calculated from energy_kcal and ignored. portion_name and portion_mg are optional, a name needs a weight. barcode is an optional EAN or UPC number. diet is the strictest diet the food fits: vegan, vegetarian, pescetarian or omnivore, null if unknown. To change a food, send all fields. Logged diary entries keep their values.";
    #[state] read products::find_barcode(barcode: String) -> BarcodeMatch, "Looks up an EAN or UPC barcode, first in the own foods, then in the product database if it was downloaded in the app. barcode is null if the number is not valid. food is an own food and can be logged. product comes from Open Food Facts, entered by volunteers: save it with save_food, barcode included, to log it. diet_check compares it with the diet of the profile, null without a diet: suits is yes, no, maybe or null if the data does not say. It relies on the listed ingredients and is no allergy check. labels, null without a product, has the strictest certain diet (omnivore means not vegetarian), allergens, traces and free_from (gluten, lactose) of the product. An empty list means unknown, never free of it. database says whether the product database is on this device.";
    delete foods::delete_food(id: String) -> (), "Deletes an own food by its id. Diary entries and recipes keep their copied values.";
    write foods::set_favourite(food_ref: String, on: bool) -> (), "Marks a food or recipe as favourite (on true) or removes the mark (on false).";
    read recipes::list_recipes() -> Vec<Recipe>, "Lists the own recipes with servings, finished weight, serving_mg and ingredients. kcal, protein, carbs and fat are per 100 g of the finished dish for the recipe, per 100 g of the food for an ingredient. A recipe value is null as soon as one ingredient lacks it.";
    write recipes::save_recipe(input: RecipeInput) -> String, "Creates a recipe (without id) or replaces one (with id) and returns the id. Its food_ref is recipe:<id>. Each ingredient is a food_ref (bls:, own: or recipe:) and amount_mg. The values of the ingredients are copied on every save, a deleted ingredient keeps its old copy. yield_mg is the weight of the finished dish, null means the sum of the ingredients. One serving is that weight divided by servings. A recipe cannot contain itself. To change a recipe, send all fields.";
    delete recipes::delete_recipe(id: String) -> (), "Deletes a recipe by its id. Diary entries keep their values.";
    read diary::get_diary(date: String) -> Day, "Returns the food diary of one day (YYYY-MM-DD): entries with meal, amount_mg and the kcal, protein, carbs and fat eaten, and day totals. Each total has the sum of the known values and how many entries lack the value. sum is null if no entry has it.";
    read diary::diary_days(from: String, to: String) -> Vec<DayTotals>, "Returns the diary totals of every day with entries between from and to (YYYY-MM-DD, both included): kcal, protein, carbs and fat as in get_diary and the number of entries. Days without entries are left out.";
    write diary::save_entry(input: EntryInput) -> Entry, "Logs a food or recipe (without id) or changes a diary entry (with id) and returns it. amount_mg is above 0 and at most 10000000 (10 kg). Name and nutrients are copied from the food when logged and stay as they are when amount, meal or date change. A new food_ref copies them anew, and so does refresh: true for the same food. To change an entry, send id, date, meal, food_ref and amount_mg.";
    add diary::add_entries(date: String, meal: Meal, foods: Vec<FoodAmount>) -> Vec<Entry>, "Logs 1 to 100 foods or recipes for one meal of one day (YYYY-MM-DD) and returns the new entries. Each food is a food_ref and amount_mg as in save_entry. If one of them is not valid, none is logged.";
    read diary::usual_foods(date: String, meal: Meal) -> Vec<UsualFood>, "Returns up to 8 foods or recipes often logged for this meal in the 60 days up to date (YYYY-MM-DD), the frequent and recent ones first, without those that do not fit the diet of the profile. amount_mg is the amount logged last, kcal, protein, carbs and fat are per 100 g.";
    delete diary::delete_entry(id: String) -> (), "Deletes a diary entry.";
    read water::list_water(date: String) -> Vec<Water>, "Lists the water entries of one day (YYYY-MM-DD), oldest first, with their amount in millilitres (ml). The day total is their sum.";
    add water::add_water(date: String, ml: i64) -> String, "Logs water drunk on one day (YYYY-MM-DD) and returns the id. ml is millilitres, 1 to 5000. Every call adds another entry, the daily total is the sum.";
    delete water::delete_water(id: String) -> (), "Deletes a water entry by its id.";
    read body::list_measurements(from: String, to: String) -> Vec<Measurement>, "Lists the body measurements between from and to (YYYY-MM-DD, both included), oldest first. time is HH:MM or null. weight_g is grams, body_fat_permille is tenths of a percent (18.5 % = 185). null means not measured. source is manual or health_connect, imported is true for a measurement from Health Connect, its source turns to manual once it was edited.";
    write body::save_measurement(input: MeasurementInput) -> String, "Creates a body measurement (without id) or replaces one (with id) and returns the id. At least one value is needed: weight_g (1000 to 500000), body_fat_permille (10 to 750). time is HH:MM or null. To change a measurement, send all fields, null removes a value. An edited imported measurement keeps its id and later imports leave it alone.";
    delete body::delete_measurement(id: String) -> (), "Deletes a body measurement by its id. A deleted imported measurement is not imported again.";
    read body::weight_trend(from: String, to: String) -> Vec<TrendPoint>, "Returns the weight trend in grams for the days from from to to (YYYY-MM-DD). The value of a day is the average of the last 7 calendar days including it. Several weights on one day count as their daily average first, days without a weight are skipped. Days without any weight in their window are left out. fat_mass_g is that weight times the average body fat of the same 7 days, null without a body fat value in them.";
    read goals::get_profile() -> Option<ProfileInput>, "Returns the profile behind the daily targets, or null if none was saved. sex is female or male and only picks the variant of the Mifflin-St Jeor formula. height_mm is millimetres. activity_factor_percent is the everyday activity without sport (140 mostly sitting, 160 some movement, 180 much on the feet, 200 physical work). target_weight_g is the weight the user wants to reach, in grams. adjust_kcal is the user's own change to the calorie target and sets the pace, 275 kcal a day are about 0.25 kg a week. protein_g, carbs_g, fat_g, water_ml and steps are optional daily targets, null means not set. diet is vegan, vegetarian, pescetarian or null for no restriction.";
    write goals::save_profile(input: ProfileInput) -> (), "Creates or replaces the one profile. Send every field, null removes it. birth_date is YYYY-MM-DD from 1900-01-01 up to today. height_mm 1000 to 2500, activity_factor_percent 100 to 250, target_weight_g 20000 to 300000 but not below a BMI of 18.5 and only with height_mm and a birth_date of an adult, adjust_kcal -1000 to 1000, protein_g 0 to 1000, carbs_g 0 to 2000, fat_g 0 to 1000, water_ml 0 to 20000, steps 0 to 200000. diet is vegan, vegetarian, pescetarian or null. Only set targets the user asked for. The current weight is not part of the profile, it comes from the measurements.";
    read goals::get_targets(date: String) -> Targets, "Returns the targets of one day (YYYY-MM-DD) and how the calorie target is made up: kcal = everyday_kcal (resting_kcal by Mifflin-St Jeor times factor_percent, or measured_kcal if the user uses the measured need) + workout_kcal (active calories of that day's workouts) + adjust_kcal. Steps and daily active calories do not count. workouts_without_kcal workouts add nothing. weight_g is the latest weight up to the date. kcal is null with a reason: no_profile, no_birth_date, underage (no calorie target below 18), no_formula, no_height, no_weight, no_factor or no_positive_target (the values give a result of zero or less). protein_g, carbs_g, fat_g, water_ml and steps are only set if the user set them.";
    read energy::energy_need(date: String) -> EnergyNeed, "Estimates the real calorie need from the diary and the weight of the 21 to 42 days before date (YYYY-MM-DD): eaten_kcal per day minus the weight change times 7700 kcal per kg. everyday_kcal is the need without workouts, workout_kcal the average of the workouts per day, both together the whole need. range_kcal is the uncertainty in both directions from the weight, forgotten foods are not in it and make the result too low. formula_kcal is what the profile formula gives instead of everyday_kcal. logged_days counts days with all calories known and at least half of the resting energy. reason says why there is no estimate: no_resting (see get_targets), few_days, few_weights, uneven_weights, uncertain or implausible.";
    write energy::apply_energy_need(on: bool) -> (), "Uses the current estimate of energy_need for the calorie target (on true) instead of the formula, or goes back to the formula (on false). The value stays fixed until it is applied again. Fails if there is no estimate. Only do this if the user asked for it.";
    read weight_goal::weight_goal(date: String) -> WeightGoal, "Compares the weight with target_weight_g of the profile on one day (YYYY-MM-DD). weight_g is the 7 day average. change_g_per_week is the trend of the last 28 days, null with fewer than 8 days with a weight or less than 14 days between them. reach_date is when the target is reached if the trend goes on, a rough estimate, null if the trend does not clearly lead there within two years. reached is true if the 7 day average got to the target in the last 28 days and is still within 1 kg of it or past it in the direction of adjust_kcal.";
    read nutrients::nutrient_report(from: String, to: String) -> Vec<NutrientRow>, "Returns every nutrient eaten between from and to (YYYY-MM-DD, both included) from the diary. sum adds the known values, average is sum per day that has diary entries. unknown of entries entries have no value, so a sum with unknown above 0 is a lower bound and null means no entry has a value. reference is the EU daily reference intake for adults or, where the EU has none, a guide value (fibre, omega_3, omega_6, monounsaturated_fat, polyunsaturated_fat, cholesterol, alcohol, water), not the user's own target from get_targets. water is the water in food, not what add_water logs. maximum is true for sugar, saturated_fat, cholesterol, salt and alcohol, where the reference is an upper limit and not a goal.";
    read nutrients::nutrient_detail(key: String, from: String, to: String) -> NutrientDetail, "Shows where one nutrient (key as in nutrient_report) comes from and what has more of it, for the days from from to to (YYYY-MM-DD, both included). sources are the up to 5 foods with the largest share of the known sum, from 1 % on, average is per day that has diary entries, share is 0 to 1. ideas are up to 6 foods with at least a tenth of the reference in amount_mg, one usual portion, which gives value: first up to 3 foods from the diary of the last 90 days (eaten_before true), then everyday foods, never one of the listed sources and none that does not fit the diet of the profile. ideas is empty for upper limits and for chloride, which mostly comes from salt. Ideas are no medical advice.";
    read activity::list_activity(from: String, to: String) -> Activity, "Returns the activity between from and to (YYYY-MM-DD). days has steps and active_kcal per day with their source (manual or health_connect). A manual value replaces the one from Health Connect, they are never added up. Without a manual value, active_kcal is at least the sum of the workouts of the day, its source is null when that sum is used. manual holds the values entered by hand. Days without any value are left out. Health Connect values of a past day with fewer than 500 steps and no workout with calories are ignored, the watch or ring was most likely not worn. workouts has manual and imported workouts with minutes, start_time (HH:MM), active_kcal, kind, note and source. imported is true for a workout from Health Connect, its source turns to manual once it was edited.";
    write activity::save_day_activity(input: DayInput) -> (), "Sets the manual steps (0 to 200000) and active_kcal (0 to 20000) of one day. Both fields are replaced: send both, null removes the manual value so that Health Connect counts again. Values from Health Connect stay untouched.";
    write activity::save_workout(input: WorkoutInput) -> String, "Creates a workout (without id) or replaces one (with id) and returns the id. kind is walking, running, cycling, hiking, swimming, strength, yoga, team_sport or other. minutes (1 to 1440), start_time (HH:MM), active_kcal and note are optional. To change a workout, send all fields. An edited imported workout keeps its id and later imports leave it alone.";
    delete activity::delete_workout(id: String) -> (), "Deletes a workout by its id. A deleted imported workout is not imported again.";
    read sleep::list_sleep(from: String, to: String) -> Sleep, "Returns the sleep between from and to (YYYY-MM-DD, both included). date is always the day of waking up. sessions has every sleep with start_time and end_time (HH:MM), minutes from start to end, asleep_minutes without the time awake, and deep, light, rem and awake minutes, null where unknown. source is manual or health_connect, imported is true for sleep from Health Connect, its source turns to manual once it was edited. days adds up the sessions of a day, naps included. Days without sleep are left out.";
    write sleep::save_sleep(input: SleepInput) -> String, "Creates a sleep (without id) or replaces one (with id) and returns the id. date is the day of waking up (YYYY-MM-DD), start_time is when the user fell asleep and end_time when they woke up (HH:MM). A start_time later than end_time means the evening before. Sleep that overlaps with other sleep is rejected. New times remove the sleep phases. An edited imported sleep keeps its id and later imports leave it alone.";
    delete sleep::delete_sleep(id: String) -> (), "Deletes a sleep by its id. A deleted imported sleep is not imported again.";
    read score::health_score(from: String, to: String) -> Vec<HealthScore>, "Returns a daily overall value from 0 to 100 between from and to (YYYY-MM-DD, both included). It is the mean of the parts known for the day: steps and water as the share of their target, sleep with 100 for 7 to 9 hours, calories with 100 within 10 % of the target of the day and 0 from 60 % off. A part is null without a record or a target, calories also if an entry lacks them. Days with fewer than two parts are left out. The current day is still incomplete. This is a rating of habits, not a medical value.";
    read today::get_today(date: String) -> Today, "Returns the overview of one day (YYYY-MM-DD). eaten has kcal, protein, carbs and fat of the diary as in get_diary, entries is the number of diary entries. targets is the same as get_targets, its weight_g and weight_date are the latest weight up to the date. water_ml is the water drunk in millilitres, 0 without entries, the water target is targets.water_ml. steps and active_kcal are the values that count with their source, as in list_activity. workouts are the workouts of the day. weight_trend_g is the 7 day average weight in grams or null without a weight in the last 7 days. Otherwise null means unknown or not set.";
    read week::week_review(date: String) -> WeekReview, "Compares the last full week (Monday to Sunday, from to to) before the week of date (YYYY-MM-DD) with the week before it. changes are the up to 3 biggest noticeable changes, biggest first, value is the last week, before the week before. measure is kcal (per day), protein (g per day), steps (per day), sleep (minutes per night), workouts (number in the week) or weight (average in grams). Averages need at least 4 days with data in both weeks, days with less than half of the resting energy or with unknown calories do not count for kcal and protein, and both are left out if the resting energy is unknown. The workout count needs at least 4 days with any record in both weeks. Noticeable is from 100 kcal, 10 g protein, 1000 steps, 20 minutes, 1 workout and 500 g on. Empty if nothing changed or data is missing. It says nothing about causes.";

    #[state] app products::product_database() -> Option<ProductDatabase>, "Returns date and size of the downloaded product database.";
    #[state] app products::load_products() -> ProductDatabase, "Downloads the product database or a newer version of it.";
    #[state] app products::delete_products() -> (), "Deletes the downloaded product database.";

    @extra {
        crate::health::health_status,
        crate::health::health_connect,
        crate::health::health_open_settings,
        crate::health::health_import,
        crate::scan::scan_barcode,
    }
}

#[cfg(test)]
mod tests {
    use mid_core::AppState;
    use serde_json::{json, Value};

    fn state() -> AppState {
        crate::init();
        AppState::new(
            mid_core::db::open_in_memory().unwrap(),
            std::env::temp_dir(),
        )
    }

    fn rpc(state: &AppState, method: &str, params: Value) -> Value {
        let request = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
        mid_core::mcp::handle(state, &request).unwrap()["result"].clone()
    }

    #[test]
    fn the_mcp_server_offers_every_record() {
        let s = state();
        let init = rpc(&s, "initialize", json!({}));
        assert_eq!(init["serverInfo"]["name"], "midori");
        let names: Vec<String> = rpc(&s, "tools/list", json!({}))["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(
            names,
            [
                "get_settings",
                "search_foods",
                "get_food",
                "list_foods",
                "save_food",
                "find_barcode",
                "delete_food",
                "set_favourite",
                "list_recipes",
                "save_recipe",
                "delete_recipe",
                "get_diary",
                "diary_days",
                "save_entry",
                "add_entries",
                "usual_foods",
                "delete_entry",
                "list_water",
                "add_water",
                "delete_water",
                "list_measurements",
                "save_measurement",
                "delete_measurement",
                "weight_trend",
                "get_profile",
                "save_profile",
                "get_targets",
                "energy_need",
                "apply_energy_need",
                "weight_goal",
                "nutrient_report",
                "nutrient_detail",
                "list_activity",
                "save_day_activity",
                "save_workout",
                "delete_workout",
                "list_sleep",
                "save_sleep",
                "delete_sleep",
                "health_score",
                "get_today",
                "week_review"
            ]
        );
    }

    fn call(state: &AppState, name: &str, arguments: Value) -> (bool, String) {
        let result = rpc(
            state,
            "tools/call",
            json!({ "name": name, "arguments": arguments }),
        );
        (
            result["isError"].as_bool().unwrap_or(false),
            result["content"][0]["text"].as_str().unwrap().to_string(),
        )
    }

    #[test]
    fn the_mcp_server_rejects_an_update_with_missing_fields() {
        let s = state();
        let entry = json!({ "date": "2026-03-01", "meal": "lunch", "food_ref": "bls:B101000", "amount_mg": 50000 });
        let (failed, text) = call(&s, "save_entry", json!({ "input": entry }));
        assert!(!failed, "{text}");
        let id = serde_json::from_str::<Value>(&text).unwrap()["id"].clone();
        let partial =
            json!({ "id": id, "date": "2026-03-01", "food_ref": "bls:B101000", "amount_mg": 1 });
        let (failed, text) = call(&s, "save_entry", json!({ "input": partial }));
        assert!(failed);
        assert!(text.contains("missing fields: meal"), "{text}");
        let (_, day) = call(&s, "get_diary", json!({ "date": "2026-03-01" }));
        assert_eq!(
            serde_json::from_str::<Value>(&day).unwrap()["entries"][0]["amount_mg"],
            50000
        );
        let full = json!({ "id": id, "date": "2026-03-01", "meal": "lunch", "food_ref": "bls:B101000", "amount_mg": 1 });
        let (failed, text) = call(&s, "save_entry", json!({ "input": full }));
        assert!(!failed, "{text}");
    }

    #[test]
    fn the_mcp_server_saves_foods_and_recipes_and_wants_full_updates() {
        let s = state();
        let food = json!({ "name": "Skyr", "nutrients": { "energy_kcal": 60, "protein": null } });
        let (failed, text) = call(&s, "save_food", json!({ "input": food }));
        assert!(!failed, "{text}");
        let id: String = serde_json::from_str(&text).unwrap();
        let partial = json!({ "id": id, "name": "Skyr", "nutrients": {} });
        let (failed, text) = call(&s, "save_food", json!({ "input": partial }));
        assert!(failed);
        assert!(
            text.contains("brand, diet, portion_mg, portion_name"),
            "{text}"
        );

        let recipe = json!({ "name": "Bowl", "servings": 2, "ingredients": [{ "food_ref": format!("own:{id}"), "amount_mg": 200000 }] });
        let (failed, text) = call(&s, "save_recipe", json!({ "input": recipe }));
        assert!(!failed, "{text}");
        let recipe: String = serde_json::from_str(&text).unwrap();
        let partial = json!({ "id": recipe, "name": "Bowl", "servings": 2, "ingredients": [] });
        let (failed, text) = call(&s, "save_recipe", json!({ "input": partial }));
        assert!(failed);
        assert!(text.contains("yield_mg"), "{text}");

        let (failed, text) = call(
            &s,
            "set_favourite",
            json!({ "food_ref": format!("recipe:{recipe}"), "on": true }),
        );
        assert!(!failed, "{text}");
        let (_, found) = call(&s, "search_foods", json!({ "query": "" }));
        let found: Value = serde_json::from_str(&found).unwrap();
        assert_eq!(found[0]["name"], "Bowl");
        assert_eq!(found[0]["portion_mg"], 100000);
    }

    #[test]
    fn the_mcp_server_wants_full_body_and_activity_updates() {
        let s = state();
        let measurement = json!({ "date": "2026-03-01", "weight_g": 80000 });
        let (failed, text) = call(&s, "save_measurement", json!({ "input": measurement }));
        assert!(!failed, "{text}");
        let id: String = serde_json::from_str(&text).unwrap();
        let partial = json!({ "id": id, "date": "2026-03-01", "weight_g": 81000 });
        let (failed, text) = call(&s, "save_measurement", json!({ "input": partial }));
        assert!(failed);
        assert!(text.contains("body_fat_permille"), "{text}");

        let partial = json!({ "date": "2026-03-01", "steps": 100 });
        let (failed, text) = call(&s, "save_day_activity", json!({ "input": partial }));
        assert!(failed);
        assert!(text.contains("missing fields: active_kcal"), "{text}");
        let full = json!({ "date": "2026-03-01", "steps": 100, "active_kcal": null });
        let (failed, text) = call(&s, "save_day_activity", json!({ "input": full }));
        assert!(!failed, "{text}");

        let workout = json!({ "date": "2026-03-01", "kind": "team_sport" });
        let (failed, text) = call(&s, "save_workout", json!({ "input": workout }));
        assert!(!failed, "{text}");
        let id: String = serde_json::from_str(&text).unwrap();
        let partial = json!({ "id": id, "date": "2026-03-01", "kind": "yoga" });
        let (failed, text) = call(&s, "save_workout", json!({ "input": partial }));
        assert!(failed);
        assert!(text.contains("minutes"), "{text}");
    }

    #[test]
    fn the_mcp_server_saves_and_lists_sleep() {
        let s = state();
        let night = json!({ "date": "2026-03-02", "start_time": "23:00", "end_time": "06:30" });
        let (failed, text) = call(&s, "save_sleep", json!({ "input": night }));
        assert!(!failed, "{text}");
        let id: String = serde_json::from_str(&text).unwrap();
        let partial = json!({ "id": id, "date": "2026-03-02", "start_time": "22:00" });
        let (failed, text) = call(&s, "save_sleep", json!({ "input": partial }));
        assert!(failed);
        assert!(text.contains("end_time"), "{text}");
        let range = json!({ "from": "2026-03-01", "to": "2026-03-02" });
        let (_, text) = call(&s, "list_sleep", range);
        let sleep: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(sleep["days"][0]["asleep_minutes"], 450);
        assert_eq!(sleep["sessions"][0]["deep_minutes"], Value::Null);
    }

    #[test]
    fn the_mcp_server_wants_the_whole_profile() {
        let s = state();
        let partial = json!({ "height_mm": 1800 });
        let (failed, text) = call(&s, "save_profile", json!({ "input": partial }));
        assert!(failed);
        assert!(text.contains("birth_date"), "{text}");
        assert!(text.contains("steps"), "{text}");
        let full = json!({
            "sex": "male", "birth_date": "1990-06-15", "height_mm": 1800,
            "activity_factor_percent": 140, "target_weight_g": null, "adjust_kcal": null, "protein_g": null,
            "carbs_g": null, "fat_g": null, "water_ml": null, "steps": null, "diet": null
        });
        let (failed, text) = call(&s, "save_profile", json!({ "input": full }));
        assert!(!failed, "{text}");
        let (_, targets) = call(&s, "get_targets", json!({ "date": "2026-06-15" }));
        let targets: Value = serde_json::from_str(&targets).unwrap();
        assert_eq!(targets["reason"], "no_weight");
        assert_eq!(targets["kcal"], Value::Null);
    }
}
