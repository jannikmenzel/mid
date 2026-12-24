use mid_core::error::{msg, AppResult};
use mid_core::tr;
use mid_core::util::{date_arg, iso, today_iso};
use rusqlite::Connection;
use serde::Serialize;

use crate::activity::list_activity;
use crate::body::daily_weights;
use crate::diary::{check_date, diary_days};
use crate::goals::{get_targets, set_measured, Measured};

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum NeedReason {
    NoResting,
    FewDays,
    FewWeights,
    UnevenWeights,
    Uncertain,
    Implausible,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct EnergyNeed {
    pub date: String,
    pub reason: Option<NeedReason>,
    pub days: usize,
    pub logged_days: usize,
    pub needed_days: usize,
    pub weigh_days: usize,
    pub needed_weights: usize,
    pub eaten_kcal: Option<i64>,
    pub weight_change_g_per_week: Option<i64>,
    pub workout_kcal: Option<i64>,
    pub everyday_kcal: Option<i64>,
    pub range_kcal: Option<i64>,
    pub formula_kcal: Option<i64>,
}

pub(crate) struct Slope {
    pub per_day: f64,
    pub error: f64,
}

struct DayData {
    eaten: Option<f64>,
    weight: Option<f64>,
    workouts: i64,
}

const LONGEST: usize = 42;
const SHORTEST: usize = 21;
const LOGGED_SHARE: f64 = 0.8;
pub(crate) const COMPLETE_SHARE: f64 = 0.5;
pub(crate) const WEIGHTS: usize = 8;
const WEIGHT_SPAN: f64 = 0.7;
const KCAL_PER_G: f64 = 7.7;
pub(crate) const DEVIATIONS: f64 = 2.0;
const WIDEST_RANGE: f64 = 400.0;
const PLAUSIBLE: std::ops::RangeInclusive<f64> = 0.9..=2.5;

pub(crate) fn slope(points: &[(f64, f64)]) -> Option<Slope> {
    let n = points.len() as f64;
    if points.len() < 3 {
        return None;
    }
    let mean_x = points.iter().map(|(x, _)| x).sum::<f64>() / n;
    let mean_y = points.iter().map(|(_, y)| y).sum::<f64>() / n;
    let spread: f64 = points.iter().map(|(x, _)| (x - mean_x).powi(2)).sum();
    if spread == 0.0 {
        return None;
    }
    let shared: f64 = points
        .iter()
        .map(|(x, y)| (x - mean_x) * (y - mean_y))
        .sum();
    let per_day = shared / spread;
    let rest: f64 = points
        .iter()
        .map(|(x, y)| (y - mean_y - per_day * (x - mean_x)).powi(2))
        .sum();
    Some(Slope {
        per_day,
        error: (rest / (n - 2.0) / spread).sqrt(),
    })
}

fn tens(value: f64) -> i64 {
    (value / 10.0).round() as i64 * 10
}

fn estimate(window: &[DayData], resting: f64) -> EnergyNeed {
    let eaten: Vec<f64> = window.iter().filter_map(|day| day.eaten).collect();
    let weights: Vec<(f64, f64)> = window
        .iter()
        .enumerate()
        .filter_map(|(i, day)| day.weight.map(|weight| (i as f64, weight)))
        .collect();
    let days = window.len() as f64;
    let need = EnergyNeed {
        days: window.len(),
        logged_days: eaten.len(),
        needed_days: (days * LOGGED_SHARE).ceil() as usize,
        weigh_days: weights.len(),
        needed_weights: WEIGHTS,
        ..Default::default()
    };
    let without = |reason| EnergyNeed {
        reason: Some(reason),
        ..need.clone()
    };
    if need.logged_days < need.needed_days {
        return without(NeedReason::FewDays);
    }
    if need.weigh_days < WEIGHTS {
        return without(NeedReason::FewWeights);
    }
    let span = weights[weights.len() - 1].0 - weights[0].0;
    let Some(slope) = slope(&weights).filter(|_| span >= days * WEIGHT_SPAN) else {
        return without(NeedReason::UnevenWeights);
    };
    let range = slope.error * DEVIATIONS * KCAL_PER_G;
    if range > WIDEST_RANGE {
        return without(NeedReason::Uncertain);
    }
    let mean_eaten = eaten.iter().sum::<f64>() / eaten.len() as f64;
    let workouts = window.iter().map(|day| day.workouts).sum::<i64>() as f64 / days;
    let everyday = mean_eaten - slope.per_day * KCAL_PER_G - workouts;
    if !PLAUSIBLE.contains(&(everyday / resting)) {
        return without(NeedReason::Implausible);
    }
    EnergyNeed {
        eaten_kcal: Some(mean_eaten.round() as i64),
        weight_change_g_per_week: Some((slope.per_day * 7.0).round() as i64),
        workout_kcal: Some(workouts.round() as i64),
        everyday_kcal: Some(tens(everyday)),
        range_kcal: Some(tens(range)),
        ..need
    }
}

fn load(conn: &Connection, date: &str, resting: f64) -> AppResult<Vec<DayData>> {
    let mut dates: Vec<String> =
        std::iter::successors(date_arg(date)?.pred_opt(), |d| d.pred_opt())
            .take(LONGEST)
            .map(iso)
            .collect();
    dates.reverse();
    let (Some(from), Some(to)) = (dates.first().cloned(), dates.last().cloned()) else {
        return Ok(Vec::new());
    };
    let weights = daily_weights(conn, &from, &to)?;
    let workouts = list_activity(conn, from.clone(), to.clone())?.workouts;
    let diary = diary_days(conn, from, to)?;
    Ok(dates
        .into_iter()
        .map(|date| DayData {
            eaten: diary
                .iter()
                .find(|day| day.date == date && day.totals.kcal.unknown == 0)
                .and_then(|day| day.totals.kcal.sum)
                .filter(|kcal| *kcal >= resting * COMPLETE_SHARE),
            weight: weights.get(&date).copied(),
            workouts: workouts
                .iter()
                .filter(|workout| workout.date == date)
                .filter_map(|workout| workout.active_kcal)
                .sum(),
        })
        .collect())
}

pub fn energy_need(conn: &Connection, date: String) -> AppResult<EnergyNeed> {
    check_date(&date)?;
    let targets = get_targets(conn, date.clone())?;
    let Some(resting) = targets.resting_kcal.map(|kcal| kcal as f64) else {
        return Ok(EnergyNeed {
            date,
            reason: Some(NeedReason::NoResting),
            ..Default::default()
        });
    };
    let days = load(conn, &date, resting)?;
    let recent = |length: usize| estimate(&days[days.len().saturating_sub(length)..], resting);
    let settled = |need: &EnergyNeed| matches!(need.reason, None | Some(NeedReason::Implausible));
    let mut need = (SHORTEST..=LONGEST)
        .rev()
        .map(recent)
        .find(settled)
        .unwrap_or_else(|| recent(SHORTEST));
    if need.reason == Some(NeedReason::Implausible) {
        need = Some(recent(SHORTEST)).filter(settled).unwrap_or(need);
    }
    need.date = date;
    need.formula_kcal = targets.formula_kcal;
    Ok(need)
}

pub fn apply_energy_need(conn: &Connection, on: bool) -> AppResult<()> {
    apply(conn, today_iso(), on)
}

fn apply(conn: &Connection, date: String, on: bool) -> AppResult<()> {
    if !on {
        return set_measured(conn, None);
    }
    let Some(kcal) = energy_need(conn, date.clone())?.everyday_kcal else {
        return Err(msg(tr!(
            "Not enough data for an estimate",
            "Zu wenig Daten für eine Schätzung"
        )));
    };
    set_measured(conn, Some(Measured { kcal, date }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity::{save_workout, Kind, WorkoutInput};
    use crate::body::{save_measurement, MeasurementInput};
    use crate::diary::{save_entry, EntryInput, Meal};
    use crate::goals::{save_profile, ProfileInput, Sex};

    const DATE: &str = "2026-06-15";

    fn conn() -> Connection {
        crate::init();
        let conn = mid_core::db::open_in_memory().unwrap();
        for (id, nutrients) in [("food", r#"{"energy_kcal": 100}"#), ("unknown", "{}")] {
            conn.execute(
                "INSERT INTO foods (id, name, nutrients, updated_at)
                 VALUES (?1, ?1, ?2, '2026-01-01T00:00:00.000Z')",
                [id, nutrients],
            )
            .unwrap();
        }
        let man = ProfileInput {
            sex: Some(Sex::Male),
            birth_date: Some("1990-06-15".into()),
            height_mm: Some(1800),
            activity_factor_percent: Some(140),
            ..Default::default()
        };
        save_profile(&conn, man).unwrap();
        conn
    }

    fn before(days: usize) -> String {
        let date = date_arg(DATE).unwrap();
        iso(std::iter::successors(Some(date), |d| d.pred_opt())
            .nth(days)
            .unwrap())
    }

    fn eat(conn: &Connection, days: usize, food: &str, kcal: i64) {
        let entry = EntryInput {
            id: None,
            date: before(days),
            meal: Meal::Lunch,
            food_ref: format!("own:{food}"),
            amount_mg: kcal * 1000,
            refresh: false,
        };
        save_entry(conn, entry).unwrap();
    }

    fn weigh(conn: &Connection, days: usize, weight_g: i64) {
        let input = MeasurementInput {
            date: before(days),
            weight_g: Some(weight_g),
            ..Default::default()
        };
        save_measurement(conn, input).unwrap();
    }

    fn train(conn: &Connection, days: usize, active_kcal: i64) {
        let workout = WorkoutInput {
            id: None,
            date: before(days),
            start_time: None,
            minutes: Some(30),
            kind: Kind::Running,
            active_kcal: Some(active_kcal),
            note: None,
        };
        save_workout(conn, workout).unwrap();
    }

    fn need(conn: &Connection) -> EnergyNeed {
        energy_need(conn, DATE.into()).unwrap()
    }

    fn losing(conn: &Connection, days: usize) {
        for day in 1..=days {
            eat(conn, day, "food", 2100);
            weigh(conn, day, 80_000 + 50 * day as i64);
        }
    }

    #[test]
    fn the_need_is_what_was_eaten_plus_what_the_body_gave() {
        let conn = conn();
        losing(&conn, 42);
        let need = need(&conn);
        assert_eq!((need.reason, need.days), (None, 42));
        assert_eq!(need.eaten_kcal, Some(2100));
        assert_eq!(need.weight_change_g_per_week, Some(-350));
        assert_eq!((need.everyday_kcal, need.range_kcal), (Some(2490), Some(0)));
        assert_eq!(need.formula_kcal, Some(2451));
    }

    #[test]
    fn workouts_are_taken_out_because_the_target_adds_them_again() {
        let conn = conn();
        losing(&conn, 42);
        for day in (1..=42).step_by(2) {
            train(&conn, day, 400);
        }
        let need = need(&conn);
        assert_eq!(need.workout_kcal, Some(200));
        assert_eq!(need.everyday_kcal, Some(2290));
    }

    #[test]
    fn today_does_not_count() {
        let conn = conn();
        losing(&conn, 42);
        let before = need(&conn);
        eat(&conn, 0, "food", 9000);
        weigh(&conn, 0, 79_000);
        train(&conn, 0, 900);
        let after = need(&conn);
        assert_eq!(after.everyday_kcal, before.everyday_kcal);
        assert_eq!(after.range_kcal, before.range_kcal);
    }

    #[test]
    fn unfinished_days_are_left_out() {
        let conn = conn();
        losing(&conn, 20);
        for day in 21..=25 {
            weigh(&conn, day, 80_000 + 50 * day as i64);
        }
        eat(&conn, 21, "food", 300);
        eat(&conn, 5, "unknown", 100);
        let need = need(&conn);
        assert_eq!(need.reason, None);
        assert_eq!((need.logged_days, need.eaten_kcal), (19, Some(2100)));
        assert_eq!((need.days, need.needed_days), (23, 19));
    }

    #[test]
    fn missing_data_gives_its_reason() {
        let conn = conn();
        assert_eq!(need(&conn).reason, Some(NeedReason::NoResting));
        for day in 1..=7 {
            weigh(&conn, day, 80_000);
        }
        for day in 1..=16 {
            eat(&conn, day, "food", 2100);
        }
        let few = need(&conn);
        assert_eq!(few.reason, Some(NeedReason::FewDays));
        assert_eq!((few.days, few.logged_days, few.needed_days), (21, 16, 17));
        assert_eq!(few.everyday_kcal, None);
        eat(&conn, 17, "food", 2100);
        assert_eq!(need(&conn).reason, Some(NeedReason::FewWeights));
        weigh(&conn, 8, 80_000);
        assert_eq!(need(&conn).reason, Some(NeedReason::UnevenWeights));
        weigh(&conn, 20, 80_000);
        assert_eq!(need(&conn).reason, None);
    }

    #[test]
    fn jumping_weights_and_impossible_results_give_no_number() {
        let conn = conn();
        for day in 1..=21 {
            eat(&conn, day, "food", 2100);
            weigh(&conn, day, if day % 2 == 0 { 78_000 } else { 82_000 });
        }
        assert_eq!(need(&conn).reason, Some(NeedReason::Uncertain));

        let conn = self::conn();
        for day in 1..=42 {
            eat(&conn, day, "food", 1000);
            weigh(&conn, day, 80_000);
        }
        assert_eq!(need(&conn).reason, Some(NeedReason::Implausible));
    }

    #[test]
    fn old_gaps_do_not_block_three_good_weeks() {
        let conn = conn();
        for day in 1..=42 {
            eat(&conn, day, "food", if day <= 21 { 2100 } else { 900 });
            weigh(&conn, day, 80_000);
        }
        let need = need(&conn);
        assert_eq!((need.reason, need.days), (None, 21));
        assert_eq!(need.everyday_kcal, Some(2100));
    }

    #[test]
    fn an_applied_need_stays_until_it_is_taken_back() {
        let conn = conn();
        assert!(apply(&conn, DATE.into(), true).is_err());
        losing(&conn, 42);
        apply(&conn, DATE.into(), true).unwrap();
        let targets = || get_targets(&conn, DATE.into()).unwrap();
        assert_eq!(targets().kcal, Some(2490));
        assert_eq!(targets().measured_on.as_deref(), Some(DATE));
        for day in 1..=42 {
            eat(&conn, day, "food", 500);
        }
        assert_eq!(need(&conn).everyday_kcal, Some(2990));
        assert_eq!(targets().kcal, Some(2490));
        apply(&conn, DATE.into(), false).unwrap();
        assert_eq!(targets().kcal, Some(2451));
        assert!(energy_need(&conn, "x".into()).is_err());
    }
}
