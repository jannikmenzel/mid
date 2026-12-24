use chrono::{Days, NaiveDate};
use mid_core::error::AppResult;
use mid_core::util::{date_arg, iso};
use rusqlite::Connection;
use serde::Serialize;

use crate::body::{daily_weights, weight_trend};
use crate::energy::{slope, Slope, DEVIATIONS, WEIGHTS};
use crate::goals::get_profile;

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct WeightGoal {
    pub date: String,
    pub target_weight_g: Option<i64>,
    pub weight_g: Option<i64>,
    pub change_g_per_week: Option<i64>,
    pub reach_date: Option<String>,
    pub reached: bool,
}

const WINDOW: u64 = 28;
const SHORTEST: i64 = 14;
const NEAR: i64 = 1_000;
const FURTHEST: f64 = 730.0;

fn reached(trend: &[i64], target: i64, adjust_kcal: i64) -> bool {
    trend.last().is_some_and(|weight| {
        let left = target - weight;
        let past = left.signum() * adjust_kcal.signum() < 0;
        (past || left.abs() <= NEAR) && crossed(trend, target, adjust_kcal)
    })
}

fn crossed(trend: &[i64], target: i64, adjust_kcal: i64) -> bool {
    let Some(first) = trend.iter().position(|weight| {
        let towards = (target - weight).signum();
        towards != 0 && (adjust_kcal == 0 || towards == adjust_kcal.signum())
    }) else {
        return false;
    };
    let towards = (target - trend[first]).signum();
    trend[first..]
        .iter()
        .any(|weight| (target - weight).signum() != towards)
}

fn change(conn: &Connection, from: NaiveDate, to: NaiveDate) -> AppResult<Option<Slope>> {
    let points: Vec<(f64, f64)> = daily_weights(conn, &iso(from), &iso(to))?
        .into_iter()
        .map(|(date, weight)| Ok(((date_arg(&date)? - from).num_days() as f64, weight)))
        .collect::<AppResult<_>>()?;
    let span = points
        .first()
        .zip(points.last())
        .map_or(0.0, |(first, last)| last.0 - first.0);
    Ok(slope(&points).filter(|_| points.len() >= WEIGHTS && span >= SHORTEST as f64))
}

fn reach_date(day: NaiveDate, left_g: i64, change: &Slope) -> Option<String> {
    let clear = change.per_day.abs() > change.error * DEVIATIONS;
    let days = left_g as f64 / change.per_day;
    (clear && days > 0.0 && days <= FURTHEST)
        .then(|| day.checked_add_days(Days::new(days.ceil() as u64)))
        .flatten()
        .map(iso)
}

pub fn weight_goal(conn: &Connection, date: String) -> AppResult<WeightGoal> {
    let day = date_arg(&date)?;
    let mut goal = WeightGoal {
        date,
        ..Default::default()
    };
    let Some((target, adjust_kcal)) = get_profile(conn)?
        .and_then(|profile| Some((profile.target_weight_g?, profile.adjust_kcal.unwrap_or(0))))
    else {
        return Ok(goal);
    };
    goal.target_weight_g = Some(target);
    let from = day.checked_sub_days(Days::new(WINDOW - 1)).unwrap_or(day);
    let trend = weight_trend(conn, iso(from), iso(day))?;
    goal.weight_g = trend
        .last()
        .filter(|point| point.date == goal.date)
        .map(|point| point.weight_g);
    let weights: Vec<i64> = trend.iter().map(|point| point.weight_g).collect();
    goal.reached = reached(&weights, target, adjust_kcal);
    let Some(weight_g) = goal.weight_g else {
        return Ok(goal);
    };
    if let Some(change) = change(conn, from, day)? {
        goal.change_g_per_week = Some((change.per_day * 7.0).round() as i64);
        goal.reach_date = reach_date(day, target - weight_g, &change);
    }
    Ok(goal)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::body::{save_measurement, MeasurementInput};
    use crate::goals::{save_profile, ProfileInput};

    const DATE: &str = "2026-06-28";

    fn conn(target_weight_g: Option<i64>, adjust_kcal: i64) -> Connection {
        crate::init();
        let conn = mid_core::db::open_in_memory().unwrap();
        let profile = ProfileInput {
            birth_date: Some("1990-06-15".into()),
            height_mm: Some(1800),
            target_weight_g,
            adjust_kcal: Some(adjust_kcal),
            ..Default::default()
        };
        save_profile(&conn, profile).unwrap();
        conn
    }

    fn weigh(conn: &Connection, days: impl Iterator<Item = u32>, weight: impl Fn(u32) -> i64) {
        for day in days {
            let input = MeasurementInput {
                date: format!("2026-06-{day:02}"),
                weight_g: Some(weight(day)),
                ..Default::default()
            };
            save_measurement(conn, input).unwrap();
        }
    }

    fn goal(conn: &Connection) -> WeightGoal {
        weight_goal(conn, DATE.into()).unwrap()
    }

    #[test]
    fn a_steady_trend_gives_a_date() {
        let conn = conn(Some(75_000), -550);
        weigh(&conn, 1..=28, |day| 82_800 - 100 * i64::from(day));
        let goal = goal(&conn);
        assert_eq!(goal.weight_g, Some(80_300));
        assert_eq!(goal.change_g_per_week, Some(-700));
        assert_eq!(goal.reach_date.as_deref(), Some("2026-08-20"));
        assert!(!goal.reached);
    }

    #[test]
    fn without_a_clear_trend_to_the_target_there_is_no_date() {
        let away = conn(Some(75_000), 0);
        weigh(&away, 1..=28, |day| 80_000 + 100 * i64::from(day));
        assert_eq!(goal(&away).change_g_per_week, Some(700));
        assert_eq!(goal(&away).reach_date, None);

        let noisy = conn(Some(75_000), 0);
        weigh(&noisy, 1..=28, |day| {
            80_000 - 5 * i64::from(day) + if day % 2 == 0 { 700 } else { -700 }
        });
        assert_eq!(goal(&noisy).reach_date, None);

        let slow = conn(Some(75_000), 0);
        weigh(&slow, 1..=28, |day| 80_000 - 5 * i64::from(day));
        assert_eq!(goal(&slow).reach_date, None);
    }

    #[test]
    fn too_few_weights_give_no_trend() {
        let few = conn(Some(75_000), 0);
        weigh(&few, (1..=28).step_by(4), |day| {
            82_000 - 100 * i64::from(day)
        });
        assert_eq!(goal(&few).change_g_per_week, None);

        let short = conn(Some(75_000), 0);
        weigh(&short, 16..=28, |day| 82_000 - 100 * i64::from(day));
        assert_eq!(goal(&short).change_g_per_week, None);
        assert!(goal(&short).weight_g.is_some());

        let old = conn(Some(75_000), 0);
        weigh(&old, 1..=20, |day| 82_000 - 100 * i64::from(day));
        assert_eq!((goal(&old).weight_g, goal(&old).reach_date), (None, None));
    }

    #[test]
    fn without_a_target_weight_there_is_nothing_to_compare() {
        let conn = conn(None, 0);
        weigh(&conn, 1..=28, |_| 80_000);
        let expected = WeightGoal {
            date: DATE.into(),
            ..Default::default()
        };
        assert_eq!(goal(&conn), expected);
        assert!(weight_goal(&conn, "today".into()).is_err());
    }

    #[test]
    fn the_average_has_to_get_to_the_target() {
        let conn = conn(Some(80_000), -275);
        weigh(&conn, 1..=27, |_| 80_300);
        assert!(!goal(&conn).reached);
        weigh(&conn, 28..=28, |_| 79_900);
        assert!(!goal(&conn).reached);
        weigh(&conn, 28..=28, |_| 74_000);
        assert!(goal(&conn).reached);
        assert_eq!(goal(&conn).reach_date, None);
    }

    #[test]
    fn a_pause_does_not_forget_a_reached_target() {
        let conn = conn(Some(80_000), -275);
        weigh(&conn, 1..=18, |day| 80_900 - 100 * i64::from(day));
        assert_eq!((goal(&conn).weight_g, goal(&conn).reached), (None, true));
    }

    #[test]
    fn a_reached_target_has_to_stay_near() {
        let target = 75_000;
        assert!(!reached(&[74_000, 77_000, 80_000], target, 0));
        assert!(!reached(&[76_000, 74_900, 76_100], target, -275));
        assert!(reached(&[76_000, 74_900, 75_400], target, -275));
        assert!(reached(&[76_000, 73_000], target, -275));
        assert!(!reached(&[], target, 0));
    }

    #[test]
    fn only_the_way_the_user_chose_counts() {
        let target = 80_000;
        assert!(crossed(&[80_500, 79_900, 80_100], target, -275));
        assert!(crossed(&[79_000, 80_000], target, 275));
        assert!(crossed(&[79_000, 80_000], target, 0));
        assert!(crossed(&[79_900, 80_200, 80_000], target, -275));
        assert!(!crossed(&[79_000, 80_100], target, -275));
        assert!(!crossed(&[78_000, 79_000], target, -275));
        assert!(!crossed(&[80_000, 80_000], target, 0));
        assert!(!crossed(&[], target, 0));
    }
}
