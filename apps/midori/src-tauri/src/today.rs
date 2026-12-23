use mid_core::error::AppResult;
use rusqlite::Connection;
use serde::Serialize;

use crate::activity::{list_activity, Kind, Source};
use crate::body::weight_trend;
use crate::diary::{get_diary, Totals};
use crate::goals::{get_targets, Targets};
use crate::water::list_water;

#[derive(Debug, PartialEq, Serialize)]
pub struct TodayWorkout {
    pub id: String,
    pub kind: Kind,
    pub start_time: Option<String>,
    pub minutes: Option<i64>,
    pub active_kcal: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct Today {
    pub date: String,
    pub entries: usize,
    pub eaten: Totals,
    pub targets: Targets,
    pub water_ml: i64,
    pub last_water_id: Option<String>,
    pub steps: Option<i64>,
    pub steps_source: Option<Source>,
    pub active_kcal: Option<i64>,
    pub active_kcal_source: Option<Source>,
    pub workouts: Vec<TodayWorkout>,
    pub weight_trend_g: Option<i64>,
}

pub fn get_today(conn: &Connection, date: String) -> AppResult<Today> {
    let diary = get_diary(conn, date.clone())?;
    let targets = get_targets(conn, date.clone())?;
    let water = list_water(conn, date.clone())?;
    let activity = list_activity(conn, date.clone(), date.clone())?;
    let trend = weight_trend(conn, date.clone(), date.clone())?;
    let day = activity.days.into_iter().next();
    Ok(Today {
        date,
        entries: diary.entries.len(),
        eaten: diary.totals,
        targets,
        water_ml: water.iter().map(|w| w.ml).sum(),
        last_water_id: water.last().map(|w| w.id.clone()),
        steps: day.as_ref().and_then(|d| d.steps),
        steps_source: day.as_ref().and_then(|d| d.steps_source),
        active_kcal: day.as_ref().and_then(|d| d.active_kcal),
        active_kcal_source: day.as_ref().and_then(|d| d.active_kcal_source),
        workouts: activity
            .workouts
            .into_iter()
            .map(|w| TodayWorkout {
                id: w.id,
                kind: w.kind,
                start_time: w.start_time,
                minutes: w.minutes,
                active_kcal: w.active_kcal,
            })
            .collect(),
        weight_trend_g: trend.first().map(|p| p.weight_g),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity::{save_day_activity, save_workout, DayInput, WorkoutInput};
    use crate::body::{save_measurement, MeasurementInput};
    use crate::diary::{save_entry, EntryInput, Meal};
    use crate::goals::{save_profile, ProfileInput, Reason, Sex};
    use crate::water::{add_water, delete_water};

    const DATE: &str = "2026-06-15";

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn today(conn: &Connection) -> Today {
        get_today(conn, DATE.into()).unwrap()
    }

    fn weigh(conn: &Connection, date: &str, weight_g: i64) {
        let input = MeasurementInput {
            date: date.into(),
            weight_g: Some(weight_g),
            ..Default::default()
        };
        save_measurement(conn, input).unwrap();
    }

    #[test]
    fn an_empty_day_has_no_invented_values() {
        let conn = conn();
        let day = today(&conn);
        assert_eq!(day.date, DATE);
        assert_eq!(day.entries, 0);
        for total in [
            &day.eaten.kcal,
            &day.eaten.protein,
            &day.eaten.carbs,
            &day.eaten.fat,
        ] {
            assert_eq!((total.sum, total.unknown), (None, 0));
        }
        let t = &day.targets;
        assert_eq!((t.kcal, t.reason), (None, Some(Reason::NoProfile)));
        assert_eq!(
            (t.protein_g, t.carbs_g, t.fat_g, t.water_ml, t.steps),
            (None, None, None, None, None)
        );
        assert_eq!((day.water_ml, day.last_water_id), (0, None));
        assert_eq!((day.steps, day.steps_source), (None, None));
        assert_eq!((day.active_kcal, day.active_kcal_source), (None, None));
        assert!(day.workouts.is_empty());
        assert_eq!((t.weight_g, &t.weight_date), (None, &None));
        assert_eq!(day.weight_trend_g, None);
        assert!(get_today(&conn, "today".into()).is_err());
    }

    #[test]
    fn the_numbers_equal_those_of_the_single_functions() {
        let conn = conn();
        weigh(&conn, "2026-06-10", 81_000);
        weigh(&conn, "2026-06-14", 80_000);
        weigh(&conn, "2026-06-16", 60_000);
        let profile = ProfileInput {
            sex: Some(Sex::Male),
            birth_date: Some("1990-06-15".into()),
            height_mm: Some(1800),
            activity_factor_percent: Some(140),
            protein_g: Some(120),
            water_ml: Some(2000),
            steps: Some(8000),
            ..Default::default()
        };
        save_profile(&conn, profile).unwrap();
        for amount_mg in [150_000, 80_000] {
            let entry = EntryInput {
                id: None,
                date: DATE.into(),
                meal: Meal::Lunch,
                food_ref: "bls:B101000".into(),
                amount_mg,
                refresh: false,
            };
            save_entry(&conn, entry).unwrap();
        }
        add_water(&conn, DATE.into(), 200).unwrap();
        let last = add_water(&conn, DATE.into(), 500).unwrap();
        add_water(&conn, "2026-06-14".into(), 900).unwrap();
        let activity = DayInput {
            date: DATE.into(),
            steps: Some(5_000),
            active_kcal: Some(250),
        };
        save_day_activity(&conn, activity).unwrap();
        let workout = WorkoutInput {
            id: None,
            date: DATE.into(),
            start_time: Some("18:00".into()),
            minutes: Some(30),
            kind: Kind::Running,
            active_kcal: Some(300),
            note: None,
        };
        let workout = save_workout(&conn, workout).unwrap();

        let day = today(&conn);
        let diary = get_diary(&conn, DATE.into()).unwrap();
        assert_eq!(day.entries, 2);
        assert_eq!(day.eaten.kcal, diary.totals.kcal);
        assert_eq!(day.eaten.protein, diary.totals.protein);
        assert_eq!(day.eaten.carbs, diary.totals.carbs);
        assert_eq!(day.eaten.fat, diary.totals.fat);
        assert_eq!(day.targets, get_targets(&conn, DATE.into()).unwrap());
        assert_eq!((day.water_ml, day.last_water_id), (700, Some(last.clone())));
        let activity = list_activity(&conn, DATE.into(), DATE.into()).unwrap();
        assert_eq!(day.steps, activity.days[0].steps);
        assert_eq!(day.steps_source, activity.days[0].steps_source);
        assert_eq!(day.active_kcal, activity.days[0].active_kcal);
        assert_eq!(day.active_kcal_source, activity.days[0].active_kcal_source);
        assert_eq!(
            day.workouts,
            [TodayWorkout {
                id: workout,
                kind: Kind::Running,
                start_time: Some("18:00".into()),
                minutes: Some(30),
                active_kcal: Some(300),
            }]
        );
        assert_eq!(
            (day.targets.weight_g, day.targets.weight_date.as_deref()),
            (Some(80_000), Some("2026-06-14"))
        );
        let trend = weight_trend(&conn, DATE.into(), DATE.into()).unwrap();
        assert_eq!(day.weight_trend_g, Some(trend[0].weight_g));
        assert_eq!(day.weight_trend_g, Some(80_500));

        delete_water(&conn, last).unwrap();
        assert_eq!(today(&conn).water_ml, 200);
    }

    #[test]
    fn an_old_weight_stays_but_has_no_trend() {
        let conn = conn();
        weigh(&conn, "2026-05-01", 80_000);
        let day = today(&conn);
        assert_eq!(day.targets.weight_g, Some(80_000));
        assert_eq!(day.weight_trend_g, None);
    }
}
