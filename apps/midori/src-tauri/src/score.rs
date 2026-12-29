use std::collections::BTreeMap;

use mid_core::error::AppResult;
use rusqlite::Connection;
use serde::Serialize;

use crate::activity::list_activity;
use crate::diary::{check_date, diary_days};
use crate::goals::{get_profile, CalorieTargets};
use crate::sleep::list_sleep;

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct HealthScore {
    pub date: String,
    pub score: f64,
    pub steps: Option<f64>,
    pub sleep: Option<f64>,
    pub calories: Option<f64>,
    pub water: Option<f64>,
}

const FULL: f64 = 100.0;
const SLEEP_MIN: f64 = 420.0;
const SLEEP_MAX: f64 = 540.0;
const CALORIES_FREE: f64 = 0.1;
const CALORIES_ZERO: f64 = 0.6;
const LEAST_PARTS: usize = 2;

fn reached(value: i64, target: Option<i64>) -> Option<f64> {
    let target = target.filter(|t| *t > 0)?;
    Some((value as f64 / target as f64).clamp(0.0, 1.0) * FULL)
}

fn slept(minutes: i64) -> f64 {
    let minutes = minutes as f64;
    if minutes > SLEEP_MAX {
        SLEEP_MAX / minutes * FULL
    } else {
        (minutes / SLEEP_MIN).clamp(0.0, 1.0) * FULL
    }
}

fn eaten(kcal: f64, target: i64) -> f64 {
    let off = (kcal / target as f64 - 1.0).abs();
    ((CALORIES_ZERO - off) / (CALORIES_ZERO - CALORIES_FREE)).clamp(0.0, 1.0) * FULL
}

impl HealthScore {
    fn rated(mut self, date: String) -> Option<Self> {
        let parts: Vec<f64> = [self.steps, self.sleep, self.calories, self.water]
            .into_iter()
            .flatten()
            .collect();
        if parts.len() < LEAST_PARTS {
            return None;
        }
        self.date = date;
        self.score = parts.iter().sum::<f64>() / parts.len() as f64;
        Some(self)
    }
}

pub fn health_score(conn: &Connection, from: String, to: String) -> AppResult<Vec<HealthScore>> {
    check_date(&from)?;
    check_date(&to)?;
    let profile = get_profile(conn)?.unwrap_or_default();
    let mut days: BTreeMap<String, HealthScore> = BTreeMap::new();
    let activity = list_activity(conn, from.clone(), to.clone())?;
    let targets = CalorieTargets::load(conn, &activity.workouts, &to)?;
    for day in activity.days {
        if let Some(steps) = day.steps {
            days.entry(day.date).or_default().steps = reached(steps, profile.steps);
        }
    }
    for day in list_sleep(conn, from.clone(), to.clone())?.days {
        days.entry(day.date).or_default().sleep = Some(slept(day.asleep_minutes));
    }
    for day in diary_days(conn, from.clone(), to.clone())? {
        let kcal = day.totals.kcal;
        if let (Some(sum), 0) = (kcal.sum, kcal.unknown) {
            let target = targets.on(&day.date);
            days.entry(day.date).or_default().calories = target.map(|t| eaten(sum, t));
        }
    }
    let water: Vec<(String, i64)> = conn
        .prepare(
            "SELECT date, SUM(ml) FROM water
             WHERE deleted = 0 AND date BETWEEN ?1 AND ?2 GROUP BY date",
        )?
        .query_map([&from, &to], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (date, ml) in water {
        days.entry(date).or_default().water = reached(ml, profile.water_ml);
    }
    Ok(days
        .into_iter()
        .filter_map(|(date, day)| day.rated(date))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity::{save_day_activity, DayInput};
    use crate::goals::{save_profile, ProfileInput};
    use crate::sleep::{save_sleep, SleepInput};
    use crate::water::{add_water, delete_water};

    fn conn() -> Connection {
        crate::init();
        let conn = mid_core::db::open_in_memory().unwrap();
        let profile = ProfileInput {
            water_ml: Some(2000),
            steps: Some(8000),
            ..Default::default()
        };
        save_profile(&conn, profile).unwrap();
        conn
    }

    fn walk(conn: &Connection, date: &str, steps: i64) {
        let input = DayInput {
            date: date.into(),
            steps: Some(steps),
            active_kcal: None,
        };
        save_day_activity(conn, input).unwrap();
    }

    fn scores(conn: &Connection) -> Vec<HealthScore> {
        health_score(conn, "2026-03-01".into(), "2026-03-31".into()).unwrap()
    }

    #[test]
    fn a_day_is_the_mean_of_its_known_parts() {
        let conn = conn();
        walk(&conn, "2026-03-01", 4000);
        add_water(&conn, "2026-03-01".into(), 1500).unwrap();
        add_water(&conn, "2026-03-01".into(), 1500).unwrap();
        walk(&conn, "2026-03-02", 9000);
        let sleep = SleepInput {
            id: None,
            date: "2026-03-02".into(),
            start_time: "23:00".into(),
            end_time: "06:00".into(),
        };
        save_sleep(&conn, sleep).unwrap();
        let days = scores(&conn);
        assert_eq!(days.len(), 2);
        assert_eq!((days[0].steps, days[0].water), (Some(50.0), Some(100.0)));
        assert_eq!((days[0].score, days[0].sleep), (75.0, None));
        assert_eq!((days[1].score, days[1].calories), (100.0, None));
    }

    #[test]
    fn one_part_is_not_enough() {
        let conn = conn();
        walk(&conn, "2026-03-01", 4000);
        let water = add_water(&conn, "2026-03-01".into(), 500).unwrap();
        delete_water(&conn, water).unwrap();
        assert!(scores(&conn).is_empty());
        assert!(health_score(&conn, "x".into(), "2026-03-01".into()).is_err());
    }

    #[test]
    fn too_much_counts_like_too_little() {
        assert_eq!(slept(420), 100.0);
        assert_eq!(slept(540), 100.0);
        assert_eq!(slept(210), 50.0);
        assert_eq!(slept(1080), 50.0);
        assert_eq!(eaten(2150.0, 2000), 100.0);
        assert!((eaten(1300.0, 2000) - 50.0).abs() < 1e-6);
        assert!((eaten(2700.0, 2000) - 50.0).abs() < 1e-6);
        assert_eq!(eaten(0.0, 2000), 0.0);
        assert_eq!(reached(10, None), None);
    }
}
