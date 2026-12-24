use std::collections::HashSet;

use chrono::{Datelike, Days, NaiveDate};
use mid_core::error::AppResult;
use mid_core::util::{date_arg, iso};
use rusqlite::Connection;
use serde::Serialize;

use crate::activity::list_activity;
use crate::body::daily_weights;
use crate::diary::{check_date, diary_days};
use crate::energy::COMPLETE_SHARE;
use crate::goals::get_targets;
use crate::sleep::list_sleep;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Measure {
    Kcal,
    Protein,
    Steps,
    Sleep,
    Workouts,
    Weight,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct WeekChange {
    pub measure: Measure,
    pub value: i64,
    pub before: i64,
}

#[derive(Debug, Serialize)]
pub struct WeekReview {
    pub date: String,
    pub from: String,
    pub to: String,
    pub changes: Vec<WeekChange>,
}

const WEEK: u64 = 7;
const LEAST_DAYS: usize = 4;
const MAX_CHANGES: usize = 3;
const RULES: [(Measure, i64, i64); 6] = [
    (Measure::Kcal, 10, 100),
    (Measure::Protein, 1, 10),
    (Measure::Steps, 100, 1_000),
    (Measure::Sleep, 1, 20),
    (Measure::Workouts, 1, 1),
    (Measure::Weight, 100, 500),
];

fn average(values: &[f64]) -> Option<f64> {
    (values.len() >= LEAST_DAYS).then(|| values.iter().sum::<f64>() / values.len() as f64)
}

fn rounded(value: f64, step: i64) -> i64 {
    (value / step as f64).round() as i64 * step
}

fn week(
    conn: &Connection,
    monday: NaiveDate,
    least_kcal: Option<f64>,
) -> AppResult<[Option<f64>; 6]> {
    let from = iso(monday);
    let to = iso(monday + Days::new(WEEK - 1));
    let diary = diary_days(conn, from.clone(), to.clone())?;
    let full: Vec<_> = diary
        .iter()
        .filter(|day| day.totals.kcal.unknown == 0)
        .filter(|day| {
            day.totals
                .kcal
                .sum
                .zip(least_kcal)
                .is_some_and(|(kcal, least)| kcal >= least)
        })
        .collect();
    let activity = list_activity(conn, from.clone(), to.clone())?;
    let sleep = list_sleep(conn, from.clone(), to.clone())?.days;
    let weights = daily_weights(conn, &from, &to)?;

    let kcal: Vec<f64> = full.iter().filter_map(|day| day.totals.kcal.sum).collect();
    let protein: Vec<f64> = full
        .iter()
        .filter(|day| day.totals.protein.unknown == 0)
        .filter_map(|day| day.totals.protein.sum)
        .collect();
    let steps: Vec<f64> = activity
        .days
        .iter()
        .filter_map(|day| day.steps)
        .map(|steps| steps as f64)
        .collect();
    let slept: Vec<f64> = sleep.iter().map(|day| day.asleep_minutes as f64).collect();
    let weighed: Vec<f64> = weights.values().copied().collect();

    let water: Vec<String> = conn
        .prepare("SELECT DISTINCT date FROM water WHERE deleted = 0 AND date BETWEEN ?1 AND ?2")?
        .query_map([&from, &to], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let recorded: HashSet<&str> = diary
        .iter()
        .map(|day| day.date.as_str())
        .chain(activity.days.iter().map(|day| day.date.as_str()))
        .chain(
            activity
                .workouts
                .iter()
                .map(|workout| workout.date.as_str()),
        )
        .chain(sleep.iter().map(|day| day.date.as_str()))
        .chain(weights.keys().map(String::as_str))
        .chain(water.iter().map(String::as_str))
        .collect();
    let recorded = recorded.len();
    let averages = [&kcal, &protein, &steps, &slept, &Vec::new(), &weighed];
    Ok(std::array::from_fn(|i| match RULES[i] {
        (Measure::Workouts, ..) => {
            (recorded >= LEAST_DAYS).then_some(activity.workouts.len() as f64)
        }
        _ => average(averages[i]),
    }))
}

pub fn week_review(conn: &Connection, date: String) -> AppResult<WeekReview> {
    check_date(&date)?;
    let day = date_arg(&date)?;
    let monday = day - Days::new(u64::from(day.weekday().num_days_from_monday()) + WEEK);
    let sunday = monday + Days::new(WEEK - 1);
    let least_kcal = get_targets(conn, iso(sunday))?
        .resting_kcal
        .map(|kcal| kcal as f64 * COMPLETE_SHARE);
    let last = week(conn, monday, least_kcal)?;
    let before = week(conn, monday - Days::new(WEEK), least_kcal)?;
    let mut changes: Vec<(f64, WeekChange)> = RULES
        .into_iter()
        .zip(last.into_iter().zip(before))
        .filter_map(|((measure, step, noticeable), (value, before))| {
            let (value, before) = (value?, before?);
            let size = (value - before).abs() / noticeable as f64;
            (size >= 1.0).then_some((
                size,
                WeekChange {
                    measure,
                    value: rounded(value, step),
                    before: rounded(before, step),
                },
            ))
        })
        .collect();
    changes.sort_by(|a, b| b.0.total_cmp(&a.0));
    changes.truncate(MAX_CHANGES);
    Ok(WeekReview {
        date,
        from: iso(monday),
        to: iso(sunday),
        changes: changes.into_iter().map(|(_, change)| change).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity::{save_day_activity, save_workout, DayInput, Kind, WorkoutInput};
    use crate::body::{save_measurement, MeasurementInput};
    use crate::diary::{save_entry, EntryInput, Meal};
    use crate::goals::{save_profile, ProfileInput, Sex};
    use crate::sleep::{save_sleep, SleepInput};
    use crate::water::add_water;

    const TODAY: &str = "2026-06-17";
    const BEFORE: u32 = 1;
    const LAST: u32 = 8;

    fn conn() -> Connection {
        crate::init();
        let conn = mid_core::db::open_in_memory().unwrap();
        conn.execute(
            "INSERT INTO foods (id, name, nutrients, updated_at)
             VALUES ('food', 'food', '{\"energy_kcal\": 100, \"protein\": 5}', '2026-01-01T00:00:00.000Z')",
            [],
        )
        .unwrap();
        conn
    }

    fn known_body(conn: &Connection, date: &str) {
        let weight = MeasurementInput {
            date: date.into(),
            weight_g: Some(80_000),
            ..Default::default()
        };
        save_measurement(conn, weight).unwrap();
        let profile = ProfileInput {
            sex: Some(Sex::Male),
            birth_date: Some("1990-06-15".into()),
            height_mm: Some(1800),
            ..Default::default()
        };
        save_profile(conn, profile).unwrap();
    }

    fn day(week: u32, i: u32) -> String {
        format!("2026-06-{:02}", week + i)
    }

    fn eat(conn: &Connection, week: u32, days: u32, kcal: i64) {
        for i in 0..days {
            let input = EntryInput {
                id: None,
                date: day(week, i),
                meal: Meal::Lunch,
                food_ref: "own:food".into(),
                amount_mg: kcal * 1_000,
                refresh: false,
            };
            save_entry(conn, input).unwrap();
        }
    }

    fn walk(conn: &Connection, week: u32, steps: i64) {
        for i in 0..7 {
            let input = DayInput {
                date: day(week, i),
                steps: Some(steps),
                active_kcal: None,
            };
            save_day_activity(conn, input).unwrap();
        }
    }

    fn train(conn: &Connection, week: u32, times: u32) {
        for i in 0..times {
            let input = WorkoutInput {
                id: None,
                date: day(week, i),
                start_time: None,
                minutes: Some(30),
                kind: Kind::Running,
                active_kcal: None,
                note: None,
            };
            save_workout(conn, input).unwrap();
        }
    }

    fn weigh(conn: &Connection, week: u32, days: u32, weight_g: i64) {
        for i in 0..days {
            let input = MeasurementInput {
                date: day(week, i),
                weight_g: Some(weight_g),
                ..Default::default()
            };
            save_measurement(conn, input).unwrap();
        }
    }

    fn rest(conn: &Connection, week: u32, end_time: &str) {
        for i in 0..7 {
            let input = SleepInput {
                id: None,
                date: day(week, i),
                start_time: "23:00".into(),
                end_time: end_time.into(),
            };
            save_sleep(conn, input).unwrap();
        }
    }

    fn changes(conn: &Connection) -> Vec<(Measure, i64, i64)> {
        week_review(conn, TODAY.into())
            .unwrap()
            .changes
            .into_iter()
            .map(|change| (change.measure, change.value, change.before))
            .collect()
    }

    #[test]
    fn it_covers_the_last_full_week_from_monday_to_sunday() {
        let conn = conn();
        for (date, from, to) in [
            ("2026-06-15", "2026-06-08", "2026-06-14"),
            ("2026-06-21", "2026-06-08", "2026-06-14"),
            ("2026-06-22", "2026-06-15", "2026-06-21"),
        ] {
            let review = week_review(&conn, date.into()).unwrap();
            assert_eq!((review.from.as_str(), review.to.as_str()), (from, to));
            assert!(review.changes.is_empty());
        }
        assert!(week_review(&conn, "2026-6-1".into()).is_err());
    }

    #[test]
    fn the_biggest_changes_come_first_and_only_three() {
        let conn = conn();
        known_body(&conn, "2026-05-01");
        eat(&conn, BEFORE, 7, 2_000);
        eat(&conn, LAST, 7, 2_120);
        walk(&conn, BEFORE, 8_000);
        walk(&conn, LAST, 5_000);
        rest(&conn, BEFORE, "07:00");
        rest(&conn, LAST, "07:50");
        train(&conn, BEFORE, 1);
        train(&conn, LAST, 3);
        let expected = [
            (Measure::Steps, 5_000, 8_000),
            (Measure::Sleep, 530, 480),
            (Measure::Workouts, 3, 1),
        ];
        assert_eq!(changes(&conn), expected);
    }

    #[test]
    fn small_changes_are_left_out() {
        let conn = conn();
        known_body(&conn, "2026-05-01");
        eat(&conn, BEFORE, 7, 2_000);
        eat(&conn, LAST, 7, 2_090);
        walk(&conn, BEFORE, 8_000);
        walk(&conn, LAST, 8_900);
        weigh(&conn, BEFORE, 7, 80_000);
        weigh(&conn, LAST, 7, 79_600);
        assert_eq!(changes(&conn), []);
    }

    #[test]
    fn both_weeks_need_four_days() {
        let conn = conn();
        known_body(&conn, "2026-05-01");
        eat(&conn, BEFORE, 3, 2_000);
        eat(&conn, LAST, 7, 2_500);
        train(&conn, LAST, 2);
        weigh(&conn, BEFORE, 3, 81_000);
        weigh(&conn, LAST, 4, 80_000);
        assert_eq!(changes(&conn), []);
        weigh(&conn, BEFORE, 4, 81_000);
        assert_eq!(
            changes(&conn),
            [(Measure::Workouts, 2, 0), (Measure::Weight, 80_000, 81_000)]
        );
    }

    #[test]
    fn half_logged_days_do_not_count_as_eating_less() {
        let conn = conn();
        eat(&conn, BEFORE, 7, 500);
        eat(&conn, LAST, 7, 2_000);
        assert_eq!(changes(&conn), []);
        known_body(&conn, "2026-06-10");
        assert_eq!(changes(&conn), []);
        eat(&conn, BEFORE, 7, 2_000);
        assert_eq!(
            changes(&conn),
            [(Measure::Kcal, 2_000, 2_500), (Measure::Protein, 100, 125)]
        );
    }

    #[test]
    fn rounding_makes_no_change_noticeable() {
        let conn = conn();
        weigh(&conn, BEFORE, 7, 80_050);
        weigh(&conn, LAST, 7, 79_640);
        assert_eq!(changes(&conn), []);
    }

    #[test]
    fn days_with_only_water_count_as_recorded() {
        let conn = conn();
        train(&conn, BEFORE, 4);
        assert_eq!(changes(&conn), []);
        for i in 0..4 {
            add_water(&conn, day(LAST, i), 250).unwrap();
        }
        assert_eq!(changes(&conn), [(Measure::Workouts, 0, 4)]);
    }
}
