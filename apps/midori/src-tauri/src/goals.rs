use std::collections::HashMap;

use mid_core::error::{msg, AppResult};
use mid_core::util::{iso, parse_date, today};
use mid_core::{records, tr};
use rusqlite::{params, Connection, OptionalExtension};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::activity::{in_range, list_activity, Workout};
use crate::diary::check_date;
use crate::diet::Diet;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Sex {
    Female,
    Male,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct ProfileInput {
    pub sex: Option<Sex>,
    pub birth_date: Option<String>,
    pub height_mm: Option<i64>,
    pub activity_factor_percent: Option<i64>,
    pub target_weight_g: Option<i64>,
    pub adjust_kcal: Option<i64>,
    pub protein_g: Option<i64>,
    pub carbs_g: Option<i64>,
    pub fat_g: Option<i64>,
    pub water_ml: Option<i64>,
    pub steps: Option<i64>,
    pub diet: Option<Diet>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    NoProfile,
    NoBirthDate,
    Underage,
    NoFormula,
    NoHeight,
    NoWeight,
    NoFactor,
    NoPositiveTarget,
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Targets {
    pub date: String,
    pub kcal: Option<i64>,
    pub reason: Option<Reason>,
    pub weight_g: Option<i64>,
    pub weight_date: Option<String>,
    pub age: Option<i64>,
    pub resting_kcal: Option<i64>,
    pub factor_percent: Option<i64>,
    pub formula_kcal: Option<i64>,
    pub measured_kcal: Option<i64>,
    pub measured_on: Option<String>,
    pub everyday_kcal: Option<i64>,
    pub workout_kcal: i64,
    pub workouts_without_kcal: usize,
    pub adjust_kcal: i64,
    pub protein_g: Option<i64>,
    pub carbs_g: Option<i64>,
    pub fat_g: Option<i64>,
    pub water_ml: Option<i64>,
    pub steps: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Measured {
    pub kcal: i64,
    pub date: String,
}

struct Stored {
    profile: ProfileInput,
    measured: Option<Measured>,
    deleted: bool,
    updated_at: String,
}

const ID: &str = "profile";
const ADULT: i64 = 18;
const FIRST_BIRTH_DATE: &str = "1900-01-01";
const LOWEST_BMI: f64 = 18.5;
const UNSET_STAMP: &str = "2000-01-01T00:00:00.000Z";
const COLUMNS: &str = "sex, birth_date, height_mm, activity_factor_percent, target_weight_g, adjust_kcal, protein_g, carbs_g, fat_g, water_ml, steps, diet";

impl Sex {
    fn key(self) -> &'static str {
        match self {
            Sex::Female => "female",
            Sex::Male => "male",
        }
    }

    fn of(key: &str) -> Option<Self> {
        [Sex::Female, Sex::Male]
            .into_iter()
            .find(|sex| sex.key() == key)
    }

    fn offset(self) -> f64 {
        match self {
            Sex::Female => -161.0,
            Sex::Male => 5.0,
        }
    }
}

impl ProfileInput {
    fn has_targets(&self) -> bool {
        let targets = [
            self.target_weight_g,
            self.protein_g,
            self.carbs_g,
            self.fat_g,
            self.water_ml,
            self.steps,
        ];
        self.adjust_kcal.unwrap_or(0) != 0 || targets.iter().any(Option::is_some)
    }

    fn has_more_than_diet(&self) -> bool {
        let without = Self {
            diet: None,
            ..self.clone()
        };
        without != Self::default()
    }

    fn check(&self) -> AppResult<()> {
        if let Some(birth_date) = &self.birth_date {
            check_date(birth_date)?;
            let latest = iso(today());
            if birth_date.as_str() < FIRST_BIRTH_DATE || *birth_date > latest {
                return Err(msg(tr!(
                    "The birth date is out of range",
                    "Das Geburtsdatum liegt außerhalb des Bereichs"
                )));
            }
        }
        let limits = [
            (self.height_mm, 1_000, 2_500),
            (self.activity_factor_percent, 100, 250),
            (self.target_weight_g, 20_000, 300_000),
            (self.adjust_kcal, -1_000, 1_000),
            (self.protein_g, 0, 1_000),
            (self.carbs_g, 0, 2_000),
            (self.fat_g, 0, 1_000),
            (self.water_ml, 0, 20_000),
            (self.steps, 0, 200_000),
        ];
        for (value, min, max) in limits {
            in_range(value, min, max)?;
        }
        self.check_target_weight()
    }

    fn check_target_weight(&self) -> AppResult<()> {
        let Some(target) = self.target_weight_g else {
            return Ok(());
        };
        let age = self
            .birth_date
            .as_deref()
            .and_then(|birth_date| age_on(birth_date, &iso(today())));
        let Some(age) = age else {
            return Err(msg(tr!(
                "A target weight needs your birth date",
                "Für ein Zielgewicht fehlt dein Geburtsdatum"
            )));
        };
        if age < ADULT {
            return Err(msg(tr!(
                "A target weight is only possible from the age of 18",
                "Ein Zielgewicht ist erst ab 18 Jahren möglich"
            )));
        }
        let Some(height_mm) = self.height_mm else {
            return Err(msg(tr!(
                "A target weight needs your height",
                "Für ein Zielgewicht fehlt deine Größe"
            )));
        };
        let metres = height_mm as f64 / 1000.0;
        let lowest_kg = (LOWEST_BMI * metres * metres * 10.0).ceil() / 10.0;
        if (target as f64) < lowest_kg * 1000.0 {
            let en = format!("{lowest_kg:.1}");
            let de = en.replace('.', ",");
            return Err(msg(tr!(
                "For your height the target weight has to be at least {en} kg",
                "Bei deiner Größe sind mindestens {de} kg als Zielgewicht möglich"
            )));
        }
        Ok(())
    }
}

fn stored(conn: &Connection) -> AppResult<Option<Stored>> {
    Ok(conn
        .query_row(
            &format!("SELECT {COLUMNS}, deleted, updated_at, measured_kcal, measured_on FROM profile WHERE id = ?1"),
            [ID],
            |r| {
                let profile = ProfileInput {
                    sex: r.get::<_, Option<String>>(0)?.as_deref().and_then(Sex::of),
                    birth_date: r.get(1)?,
                    height_mm: r.get(2)?,
                    activity_factor_percent: r.get(3)?,
                    target_weight_g: r.get(4)?,
                    adjust_kcal: r.get(5)?,
                    protein_g: r.get(6)?,
                    carbs_g: r.get(7)?,
                    fat_g: r.get(8)?,
                    water_ml: r.get(9)?,
                    steps: r.get(10)?,
                    diet: r.get::<_, Option<String>>(11)?.as_deref().and_then(Diet::of),
                };
                let measured: (Option<i64>, Option<String>) = (r.get(14)?, r.get(15)?);
                Ok(Stored {
                    profile,
                    measured: measured
                        .0
                        .zip(measured.1)
                        .map(|(kcal, date)| Measured { kcal, date }),
                    deleted: r.get(12)?,
                    updated_at: r.get(13)?,
                })
            },
        )
        .optional()?)
}

pub fn get_profile(conn: &Connection) -> AppResult<Option<ProfileInput>> {
    Ok(current(conn)?.map(|stored| stored.profile))
}

pub(crate) fn chosen_diet(conn: &Connection) -> AppResult<Diet> {
    Ok(get_profile(conn)?
        .and_then(|profile| profile.diet)
        .unwrap_or(Diet::Omnivore))
}

fn current(conn: &Connection) -> AppResult<Option<Stored>> {
    Ok(stored(conn)?.filter(|stored| !stored.deleted))
}

pub(crate) fn set_measured(conn: &Connection, measured: Option<Measured>) -> AppResult<()> {
    let Some(stored) = current(conn)? else {
        return Err(msg(tr!("No profile yet", "Noch kein Profil")));
    };
    if stored.measured == measured {
        return Ok(());
    }
    let (kcal, date) = measured.map(|m| (m.kcal, m.date)).unzip();
    conn.execute(
        "UPDATE profile SET measured_kcal = ?2, measured_on = ?3, updated_at = ?4 WHERE id = ?1",
        params![ID, kcal, date, records::stamp(Some(&stored.updated_at))],
    )?;
    Ok(())
}

pub fn save_profile(conn: &Connection, mut input: ProfileInput) -> AppResult<()> {
    input.check()?;
    input.diet = input.diet.filter(|diet| *diet != Diet::Omnivore);
    let existing = stored(conn)?;
    if matches!(&existing, Some(old) if !old.deleted && old.profile == input) {
        return Ok(());
    }
    let stamp = match &existing {
        None if !input.has_targets() => UNSET_STAMP.to_string(),
        _ => records::stamp(existing.as_ref().map(|old| old.updated_at.as_str())),
    };
    let measured = existing.and_then(|old| old.measured);
    conn.execute(
        &format!(
            "INSERT OR REPLACE INTO profile (id, {COLUMNS}, updated_at, measured_kcal, measured_on)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)"
        ),
        params![
            ID,
            input.sex.map(Sex::key),
            input.birth_date,
            input.height_mm,
            input.activity_factor_percent,
            input.target_weight_g,
            input.adjust_kcal,
            input.protein_g,
            input.carbs_g,
            input.fat_g,
            input.water_ml,
            input.steps,
            input.diet.map(Diet::key),
            stamp,
            measured.as_ref().map(|m| m.kcal),
            measured.as_ref().map(|m| &m.date)
        ],
    )?;
    Ok(())
}

fn age_on(birth_date: &str, date: &str) -> Option<i64> {
    let year = |d: &str| parse_date(d).and(d.get(..4)?.parse::<i64>().ok());
    let before_birthday = date.get(5..)? < birth_date.get(5..)?;
    Some(year(date)? - year(birth_date)? - i64::from(before_birthday))
}

const WEIGHT: &str = "SELECT weight_g, date FROM measurements
     WHERE deleted = 0 AND weight_g IS NOT NULL AND date <= ?1
     ORDER BY date DESC, time DESC, updated_at DESC, id DESC";

fn latest_weight(conn: &Connection, date: &str) -> AppResult<Option<(i64, String)>> {
    Ok(conn
        .query_row(&format!("{WEIGHT} LIMIT 1"), [date], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?)
}

pub fn get_targets(conn: &Connection, date: String) -> AppResult<Targets> {
    check_date(&date)?;
    let workouts = list_activity(conn, date.clone(), date.clone())?.workouts;
    let weight = latest_weight(conn, &date)?;
    let workouts: Vec<&Workout> = workouts.iter().collect();
    Ok(targets_on(current(conn)?.as_ref(), weight, &workouts, date))
}

pub(crate) struct CalorieTargets<'a> {
    stored: Option<Stored>,
    weights: Vec<(i64, String)>,
    workouts: HashMap<&'a str, Vec<&'a Workout>>,
}

impl<'a> CalorieTargets<'a> {
    pub(crate) fn load(conn: &Connection, workouts: &'a [Workout], to: &str) -> AppResult<Self> {
        let mut by_day: HashMap<&str, Vec<&Workout>> = HashMap::new();
        for workout in workouts {
            by_day
                .entry(workout.date.as_str())
                .or_default()
                .push(workout);
        }
        Ok(Self {
            stored: current(conn)?,
            weights: conn
                .prepare(WEIGHT)?
                .query_map([to], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<_, _>>()?,
            workouts: by_day,
        })
    }

    pub(crate) fn on(&self, date: &str) -> Option<i64> {
        let newest = self.weights.partition_point(|(_, d)| d.as_str() > date);
        let workouts = self.workouts.get(date).map_or(&[][..], Vec::as_slice);
        targets_on(
            self.stored.as_ref(),
            self.weights.get(newest).cloned(),
            workouts,
            date.to_string(),
        )
        .kcal
    }
}

fn targets_on(
    stored: Option<&Stored>,
    weight: Option<(i64, String)>,
    workouts: &[&Workout],
    date: String,
) -> Targets {
    let mut targets = Targets {
        workout_kcal: workouts.iter().filter_map(|w| w.active_kcal).sum(),
        workouts_without_kcal: workouts.iter().filter(|w| w.active_kcal.is_none()).count(),
        ..Default::default()
    };
    if let Some((weight_g, weight_date)) = weight {
        targets.weight_g = Some(weight_g);
        targets.weight_date = Some(weight_date);
    }
    let Some(Stored {
        profile, measured, ..
    }) = stored.filter(|stored| stored.profile.has_more_than_diet())
    else {
        targets.reason = Some(Reason::NoProfile);
        targets.date = date;
        return targets;
    };
    targets.age = profile
        .birth_date
        .as_deref()
        .and_then(|birth_date| age_on(birth_date, &date));
    targets.factor_percent = profile.activity_factor_percent;
    targets.adjust_kcal = profile.adjust_kcal.unwrap_or(0);
    targets.protein_g = profile.protein_g;
    targets.carbs_g = profile.carbs_g;
    targets.fat_g = profile.fat_g;
    targets.water_ml = profile.water_ml;
    targets.steps = profile.steps;
    targets.date = date;
    match resting(profile, targets.age, targets.weight_g) {
        Err(reason) => targets.reason = Some(reason),
        Ok(resting) if resting <= 0.0 => targets.reason = Some(Reason::NoPositiveTarget),
        Ok(resting) => {
            targets.resting_kcal = Some(resting.round() as i64);
            targets.formula_kcal = profile
                .activity_factor_percent
                .map(|percent| (resting * percent as f64 / 100.0).round() as i64);
            let (kcal, date) = measured.as_ref().map(|m| (m.kcal, m.date.clone())).unzip();
            targets.measured_kcal = kcal;
            targets.measured_on = date;
            match targets.measured_kcal.or(targets.formula_kcal) {
                None => targets.reason = Some(Reason::NoFactor),
                Some(everyday) => {
                    targets.everyday_kcal = Some(everyday);
                    let kcal = everyday + targets.workout_kcal + targets.adjust_kcal;
                    if kcal > 0 {
                        targets.kcal = Some(kcal);
                    } else {
                        targets.reason = Some(Reason::NoPositiveTarget);
                    }
                }
            }
        }
    }
    targets
}

fn resting(profile: &ProfileInput, age: Option<i64>, weight_g: Option<i64>) -> Result<f64, Reason> {
    let age = age.ok_or(Reason::NoBirthDate)?;
    if age < ADULT {
        return Err(Reason::Underage);
    }
    let sex = profile.sex.ok_or(Reason::NoFormula)?;
    let height_mm = profile.height_mm.ok_or(Reason::NoHeight)?;
    let weight_g = weight_g.ok_or(Reason::NoWeight)?;
    Ok(
        10.0 * weight_g as f64 / 1000.0 + 6.25 * height_mm as f64 / 10.0 - 5.0 * age as f64
            + sex.offset(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity::{save_day_activity, save_workout, DayInput, Kind, WorkoutInput};
    use crate::body::{save_measurement, MeasurementInput};
    use mid_core::sync::{Local, Records};
    use mid_core::{AppState, SyncKind};

    const DATE: &str = "2026-06-15";

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn man() -> ProfileInput {
        ProfileInput {
            sex: Some(Sex::Male),
            birth_date: Some("1990-06-15".into()),
            height_mm: Some(1800),
            activity_factor_percent: Some(140),
            ..Default::default()
        }
    }

    #[test]
    fn the_diet_is_kept_and_is_no_target() {
        let conn = conn();
        assert_eq!(chosen_diet(&conn).unwrap(), Diet::Omnivore);
        let only_diet = |diet| ProfileInput {
            diet: Some(diet),
            ..Default::default()
        };
        save_profile(&conn, only_diet(Diet::Vegan)).unwrap();
        assert_eq!(chosen_diet(&conn).unwrap(), Diet::Vegan);
        assert_eq!(stored(&conn).unwrap().unwrap().updated_at, UNSET_STAMP);
        let targets = get_targets(&conn, DATE.into()).unwrap();
        assert_eq!(targets.reason, Some(Reason::NoProfile));

        save_profile(&conn, only_diet(Diet::Omnivore)).unwrap();
        assert_eq!(get_profile(&conn).unwrap().unwrap().diet, None);
    }

    fn weigh(conn: &Connection, date: &str, weight_g: i64) {
        save_measurement(
            conn,
            MeasurementInput {
                date: date.into(),
                weight_g: Some(weight_g),
                ..Default::default()
            },
        )
        .unwrap();
    }

    fn setup(profile: ProfileInput) -> Connection {
        let conn = conn();
        weigh(&conn, "2026-06-01", 80_000);
        save_profile(&conn, profile).unwrap();
        conn
    }

    fn targets(conn: &Connection, date: &str) -> Targets {
        get_targets(conn, date.into()).unwrap()
    }

    fn workout(conn: &Connection, date: &str, active_kcal: Option<i64>) {
        save_workout(
            conn,
            WorkoutInput {
                id: None,
                date: date.into(),
                start_time: None,
                minutes: Some(30),
                kind: Kind::Running,
                active_kcal,
                note: None,
            },
        )
        .unwrap();
    }

    #[test]
    fn the_male_formula_matches_the_hand_computed_numbers() {
        let conn = setup(man());
        let t = targets(&conn, DATE);
        assert_eq!(t.age, Some(36));
        assert_eq!(t.resting_kcal, Some(1750));
        assert_eq!(t.everyday_kcal, Some(2450));
        assert_eq!(t.kcal, Some(2450));
        assert_eq!(t.reason, None);
        assert_eq!(t.weight_g, Some(80_000));
        assert_eq!(t.weight_date.as_deref(), Some("2026-06-01"));
    }

    #[test]
    fn the_female_formula_matches_the_hand_computed_numbers() {
        let conn = conn();
        weigh(&conn, "2026-06-01", 65_000);
        let woman = ProfileInput {
            sex: Some(Sex::Female),
            height_mm: Some(1680),
            activity_factor_percent: Some(160),
            adjust_kcal: Some(-200),
            ..man()
        };
        save_profile(&conn, woman).unwrap();
        let t = targets(&conn, DATE);
        assert_eq!(t.resting_kcal, Some(1359));
        assert_eq!(t.everyday_kcal, Some(2174));
        assert_eq!(t.adjust_kcal, -200);
        assert_eq!(t.kcal, Some(1974));
    }

    #[test]
    fn the_age_changes_on_the_birthday() {
        let conn = setup(man());
        let before = targets(&conn, "2026-06-14");
        assert_eq!((before.age, before.resting_kcal), (Some(35), Some(1755)));
        assert_eq!(targets(&conn, DATE).age, Some(36));
    }

    #[test]
    fn the_latest_weight_up_to_the_date_counts() {
        let conn = setup(man());
        weigh(&conn, "2026-06-10", 90_000);
        weigh(&conn, "2026-06-20", 70_000);
        assert_eq!(targets(&conn, "2026-06-09").weight_g, Some(80_000));
        assert_eq!(targets(&conn, "2026-06-10").weight_g, Some(90_000));
        assert_eq!(targets(&conn, DATE).weight_g, Some(90_000));
        assert_eq!(targets(&conn, "2026-05-31").reason, Some(Reason::NoWeight));
    }

    #[test]
    fn steps_and_daily_calories_never_change_the_target() {
        let conn = setup(man());
        let before = targets(&conn, DATE);
        save_day_activity(
            &conn,
            DayInput {
                date: DATE.into(),
                steps: Some(30_000),
                active_kcal: Some(1_200),
            },
        )
        .unwrap();
        assert_eq!(targets(&conn, DATE), before);
    }

    #[test]
    fn workouts_of_the_day_raise_the_target() {
        let conn = setup(man());
        workout(&conn, DATE, Some(300));
        workout(&conn, DATE, Some(150));
        workout(&conn, DATE, None);
        workout(&conn, "2026-06-14", Some(999));
        let t = targets(&conn, DATE);
        assert_eq!(t.workout_kcal, 450);
        assert_eq!(t.workouts_without_kcal, 1);
        assert_eq!(t.kcal, Some(2900));
    }

    #[test]
    fn a_measured_need_replaces_the_formula_and_survives_a_new_profile() {
        let conn = conn();
        let measured = Measured {
            kcal: 2300,
            date: "2026-06-14".into(),
        };
        assert!(set_measured(&conn, Some(measured.clone())).is_err());
        weigh(&conn, "2026-06-01", 80_000);
        save_profile(&conn, man()).unwrap();
        set_measured(&conn, Some(measured)).unwrap();
        workout(&conn, DATE, Some(300));
        let changed = ProfileInput {
            adjust_kcal: Some(-200),
            activity_factor_percent: None,
            ..man()
        };
        save_profile(&conn, changed).unwrap();
        let t = targets(&conn, DATE);
        assert_eq!((t.formula_kcal, t.measured_kcal), (None, Some(2300)));
        assert_eq!(t.measured_on.as_deref(), Some("2026-06-14"));
        assert_eq!((t.everyday_kcal, t.kcal), (Some(2300), Some(2400)));

        save_profile(&conn, man()).unwrap();
        set_measured(&conn, None).unwrap();
        let t = targets(&conn, DATE);
        assert_eq!((t.formula_kcal, t.measured_kcal), (Some(2450), None));
        assert_eq!((t.everyday_kcal, t.kcal), (Some(2450), Some(2750)));
    }

    #[test]
    fn a_target_weight_is_kept_and_never_unhealthy() {
        let conn = setup(man());
        let aim = |target_weight_g| ProfileInput {
            target_weight_g: Some(target_weight_g),
            ..man()
        };
        save_profile(&conn, aim(60_000)).unwrap();
        let measured = Measured {
            kcal: 2300,
            date: "2026-06-14".into(),
        };
        set_measured(&conn, Some(measured)).unwrap();
        assert_eq!(get_profile(&conn).unwrap(), Some(aim(60_000)));

        let young = ProfileInput {
            birth_date: Some(iso(today())),
            ..aim(75_000)
        };
        let no_height = ProfileInput {
            height_mm: None,
            ..aim(75_000)
        };
        let no_age = ProfileInput {
            birth_date: None,
            ..aim(75_000)
        };
        for profile in [aim(59_900), aim(300_001), young, no_height, no_age] {
            assert!(save_profile(&conn, profile.clone()).is_err(), "{profile:?}");
        }
        assert_eq!(get_profile(&conn).unwrap(), Some(aim(60_000)));
    }

    #[test]
    fn each_missing_input_gives_its_reason() {
        let conn = conn();
        let none = targets(&conn, DATE);
        assert_eq!((none.kcal, none.reason), (None, Some(Reason::NoProfile)));
        assert_eq!(get_profile(&conn).unwrap(), None);
        let cases = [
            (
                ProfileInput {
                    birth_date: None,
                    ..man()
                },
                Reason::NoBirthDate,
            ),
            (ProfileInput { sex: None, ..man() }, Reason::NoFormula),
            (
                ProfileInput {
                    height_mm: None,
                    ..man()
                },
                Reason::NoHeight,
            ),
            (man(), Reason::NoWeight),
        ];
        for (profile, reason) in cases {
            save_profile(&conn, profile).unwrap();
            let t = targets(&conn, DATE);
            assert_eq!((t.kcal, t.reason), (None, Some(reason)));
        }
        weigh(&conn, DATE, 80_000);
        save_profile(
            &conn,
            ProfileInput {
                activity_factor_percent: None,
                ..man()
            },
        )
        .unwrap();
        assert_eq!(targets(&conn, DATE).reason, Some(Reason::NoFactor));
    }

    #[test]
    fn under_18_there_is_no_calorie_target() {
        let conn = setup(ProfileInput {
            birth_date: Some("2009-03-02".into()),
            protein_g: Some(100),
            ..man()
        });
        let t = targets(&conn, "2027-03-01");
        assert_eq!(
            (t.age, t.kcal, t.resting_kcal, t.everyday_kcal),
            (Some(17), None, None, None)
        );
        assert_eq!(t.reason, Some(Reason::Underage));
        assert_eq!(t.protein_g, Some(100));
        assert!(targets(&conn, "2027-03-02").kcal.is_some());
    }

    #[test]
    fn other_targets_are_only_the_ones_set() {
        let conn = setup(man());
        let t = targets(&conn, DATE);
        assert_eq!(
            (t.protein_g, t.carbs_g, t.fat_g, t.water_ml, t.steps),
            (None, None, None, None, None)
        );
        save_profile(
            &conn,
            ProfileInput {
                carbs_g: Some(250),
                water_ml: Some(2000),
                steps: Some(8000),
                ..man()
            },
        )
        .unwrap();
        let t = targets(&conn, DATE);
        assert_eq!(
            (t.protein_g, t.carbs_g, t.water_ml, t.steps),
            (None, Some(250), Some(2000), Some(8000))
        );
    }

    #[test]
    fn a_profile_is_validated() {
        let conn = conn();
        let bad = [
            ProfileInput {
                birth_date: Some("1990-02-30".into()),
                ..man()
            },
            ProfileInput {
                birth_date: Some("2999-01-01".into()),
                ..man()
            },
            ProfileInput {
                birth_date: Some("1899-12-31".into()),
                ..man()
            },
            ProfileInput {
                height_mm: Some(999),
                ..man()
            },
            ProfileInput {
                activity_factor_percent: Some(99),
                ..man()
            },
            ProfileInput {
                adjust_kcal: Some(1001),
                ..man()
            },
            ProfileInput {
                adjust_kcal: Some(-1001),
                ..man()
            },
            ProfileInput {
                protein_g: Some(-1),
                ..man()
            },
            ProfileInput {
                water_ml: Some(20_001),
                ..man()
            },
            ProfileInput {
                steps: Some(200_001),
                ..man()
            },
        ];
        for profile in bad {
            assert!(save_profile(&conn, profile.clone()).is_err(), "{profile:?}");
        }
        assert_eq!(get_profile(&conn).unwrap(), None);
        assert!(get_targets(&conn, "tomorrow".into()).is_err());
    }

    #[test]
    fn saving_keeps_one_row_and_stamps_only_changes() {
        let conn = setup(man());
        let row = || -> (i64, String, String) {
            conn.query_row(
                "SELECT COUNT(*), MIN(id), MIN(updated_at) FROM profile",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
        };
        let first = row();
        assert_eq!((first.0, first.1.as_str()), (1, "profile"));
        save_profile(&conn, man()).unwrap();
        assert_eq!(row(), first);
        let changed = ProfileInput {
            height_mm: Some(1810),
            ..man()
        };
        save_profile(&conn, changed.clone()).unwrap();
        assert!(row().2 > first.2);
        assert_eq!(get_profile(&conn).unwrap(), Some(changed));
    }

    #[test]
    fn two_devices_keep_one_profile_after_a_merge() {
        crate::init();
        let SyncKind::Records { tables, .. } = crate::CONFIG.sync else {
            panic!("Midori syncs records");
        };
        let root = std::env::temp_dir().join(format!("midori-{}", mid_core::util::new_id()));
        let first = AppState::open(&root.join("first")).unwrap();
        let second = AppState::open(&root.join("second")).unwrap();
        let local = |state| Records { state, tables };
        save_profile(&first.conn().unwrap(), man()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        let newer = ProfileInput {
            height_mm: Some(1700),
            water_ml: Some(2000),
            ..man()
        };
        save_profile(&second.conn().unwrap(), newer.clone()).unwrap();

        let snapshot = local(&first).export().unwrap();
        local(&second).merge(&snapshot).unwrap();
        let back = local(&second).export().unwrap();
        assert!(local(&first).merge(&back).unwrap());
        for state in [&first, &second] {
            let conn = state.conn().unwrap();
            let count: i64 = conn
                .query_row("SELECT COUNT(*) FROM profile", [], |r| r.get(0))
                .unwrap();
            assert_eq!(count, 1);
            assert_eq!(get_profile(&conn).unwrap(), Some(newer.clone()));
        }
        drop((first, second));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_target_of_zero_or_less_is_no_target() {
        let conn = conn();
        weigh(&conn, DATE, 1_000);
        let small = ProfileInput {
            sex: Some(Sex::Female),
            birth_date: Some("1900-01-01".into()),
            height_mm: Some(1000),
            activity_factor_percent: Some(100),
            protein_g: Some(50),
            ..Default::default()
        };
        save_profile(&conn, small).unwrap();
        workout(&conn, DATE, Some(2_000));
        let t = targets(&conn, DATE);
        assert_eq!((t.kcal, t.reason), (None, Some(Reason::NoPositiveTarget)));
        assert_eq!((t.resting_kcal, t.everyday_kcal), (None, None));
        assert_eq!(t.protein_g, Some(50));

        weigh(&conn, "2026-06-16", 40_000);
        let lowered = ProfileInput {
            birth_date: Some("1926-01-01".into()),
            height_mm: Some(1400),
            activity_factor_percent: Some(100),
            adjust_kcal: Some(-1000),
            ..man()
        };
        save_profile(&conn, lowered.clone()).unwrap();
        let t = targets(&conn, "2026-06-16");
        assert_eq!((t.resting_kcal, t.adjust_kcal), (Some(780), -1000));
        assert_eq!((t.kcal, t.reason), (None, Some(Reason::NoPositiveTarget)));

        save_profile(
            &conn,
            ProfileInput {
                adjust_kcal: Some(-780),
                ..lowered.clone()
            },
        )
        .unwrap();
        assert_eq!(targets(&conn, "2026-06-16").kcal, None);
        save_profile(
            &conn,
            ProfileInput {
                adjust_kcal: Some(-779),
                ..lowered
            },
        )
        .unwrap();
        assert_eq!(targets(&conn, "2026-06-16").kcal, Some(1));
    }

    #[test]
    fn onboarding_on_a_second_device_does_not_beat_a_synced_profile() {
        crate::init();
        let SyncKind::Records { tables, .. } = crate::CONFIG.sync else {
            panic!("Midori syncs records");
        };
        let root = std::env::temp_dir().join(format!("midori-{}", mid_core::util::new_id()));
        let first = AppState::open(&root.join("first")).unwrap();
        let second = AppState::open(&root.join("second")).unwrap();
        let local = |state| Records { state, tables };
        let kept = ProfileInput {
            height_mm: Some(1700),
            protein_g: Some(120),
            ..man()
        };
        save_profile(&first.conn().unwrap(), man()).unwrap();
        save_profile(&first.conn().unwrap(), kept.clone()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        let onboarding = ProfileInput {
            adjust_kcal: Some(0),
            ..man()
        };
        save_profile(&second.conn().unwrap(), onboarding).unwrap();
        local(&second)
            .merge(&local(&first).export().unwrap())
            .unwrap();
        assert_eq!(get_profile(&second.conn().unwrap()).unwrap(), Some(kept));
        drop((first, second));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_a_first_profile_without_targets_gets_the_early_stamp() {
        let stamped = |profile: ProfileInput| -> String {
            let conn = conn();
            save_profile(&conn, profile).unwrap();
            conn.query_row("SELECT updated_at FROM profile", [], |r| r.get(0))
                .unwrap()
        };
        let early = "2000-01-01T00:00:00.000Z";
        assert_eq!(stamped(man()), early);
        for profile in [
            ProfileInput {
                target_weight_g: Some(75_000),
                ..man()
            },
            ProfileInput {
                adjust_kcal: Some(-1),
                ..man()
            },
            ProfileInput {
                protein_g: Some(0),
                ..man()
            },
            ProfileInput {
                carbs_g: Some(1),
                ..man()
            },
            ProfileInput {
                fat_g: Some(1),
                ..man()
            },
            ProfileInput {
                water_ml: Some(1),
                ..man()
            },
            ProfileInput {
                steps: Some(1),
                ..man()
            },
        ] {
            assert!(stamped(profile.clone()).as_str() > early, "{profile:?}");
        }
    }
}
