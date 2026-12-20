use chrono::{Months, NaiveDate};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::error::{msg, AppResult};
use crate::i18n::tr;
use crate::networth::history_at;
use crate::util::{clean, date_arg, iso, new_id, now_ts, parse_date, required, today};

const MIN_DAYS: i64 = 90;
const DAYS_PER_MONTH: f64 = 30.4375;

#[derive(Debug, Serialize, PartialEq)]
pub struct SavingsGoal {
    pub id: String,
    pub name: String,
    pub target_cents: i64,
    pub target_date: Option<String>,
    pub remaining_cents: i64,
    pub progress: f64,
    pub reached: bool,
    pub eta: Option<String>,
    pub needed_monthly_cents: Option<i64>,
    pub on_track: Option<bool>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct SavingsGoals {
    pub net_worth_cents: i64,
    pub monthly_change_cents: Option<i64>,
    pub goals: Vec<SavingsGoal>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct SavingsGoalInput {
    pub id: Option<String>,
    pub name: String,
    pub target_cents: i64,
    pub target_date: Option<String>,
}

fn months_until(now: NaiveDate, date: NaiveDate) -> i64 {
    (((date - now).num_days() as f64) / DAYS_PER_MONTH)
        .ceil()
        .max(1.0) as i64
}

fn div_ceil(a: i64, b: i64) -> i64 {
    (a + b - 1) / b
}

pub fn pace(points: &[(NaiveDate, i64)]) -> Option<i64> {
    let (first, last) = (points.first()?, points.last()?);
    let days = (last.0 - first.0).num_days();
    (days >= MIN_DAYS)
        .then(|| ((last.1 - first.1) as f64 / (days as f64 / DAYS_PER_MONTH)).round() as i64)
}

pub fn plan(
    id: String,
    name: String,
    target_cents: i64,
    target_date: Option<String>,
    current: i64,
    pace: Option<i64>,
    now: NaiveDate,
) -> SavingsGoal {
    let remaining = (target_cents - current).max(0);
    let reached = remaining == 0;
    let eta = match pace {
        Some(p) if p > 0 && !reached => {
            now.checked_add_months(Months::new(div_ceil(remaining, p).min(1200) as u32))
        }
        _ => None,
    };
    let due = target_date.as_deref().and_then(parse_date);
    let needed = due
        .filter(|_| !reached)
        .map(|d| div_ceil(remaining, months_until(now, d)));
    let on_track = due.map(|d| reached || eta.is_some_and(|e| e <= d));
    SavingsGoal {
        id,
        name,
        target_cents,
        target_date,
        remaining_cents: remaining,
        progress: (current as f64 / target_cents as f64).clamp(0.0, 1.0),
        reached,
        eta: eta.map(iso),
        needed_monthly_cents: needed,
        on_track,
    }
}

pub fn goals_at(conn: &Connection, now: NaiveDate) -> AppResult<SavingsGoals> {
    let points: Vec<(NaiveDate, i64)> = history_at(conn, "1y", now)?
        .into_iter()
        .filter_map(|p| Some((parse_date(&p.date)?, p.total_cents)))
        .collect();
    let current = points.last().map_or(0, |p| p.1);
    let monthly = pace(&points);
    let goals = conn
        .prepare("SELECT id, name, target_cents, target_date FROM savings_goals ORDER BY created_at, rowid")?
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, Option<String>>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .map(|(id, name, target, date)| plan(id, name, target, date, current, monthly, now))
        .collect();
    Ok(SavingsGoals {
        net_worth_cents: current,
        monthly_change_cents: monthly,
        goals,
    })
}

pub fn savings_goals(conn: &Connection) -> AppResult<SavingsGoals> {
    goals_at(conn, today())
}

pub fn save_savings_goal(conn: &Connection, input: SavingsGoalInput) -> AppResult<String> {
    let name = required(&input.name, &tr!("Name", "Name"))?;
    if input.target_cents <= 0 {
        return Err(msg(tr!(
            "Enter a target amount above zero",
            "Gib einen Zielbetrag über null ein"
        )));
    }
    let date = match clean(input.target_date) {
        Some(s) => Some(iso(date_arg(&s)?)),
        None => None,
    };
    let now = now_ts();
    match input.id {
        Some(id) => {
            let changed = conn.execute(
                "UPDATE savings_goals SET name = ?2, target_cents = ?3, target_date = ?4, updated_at = ?5 WHERE id = ?1",
                params![id, name, input.target_cents, date, now],
            )?;
            if changed == 0 {
                return Err(msg(tr!(
                    "This savings goal no longer exists",
                    "Dieses Sparziel gibt es nicht mehr"
                )));
            }
            Ok(id)
        }
        None => {
            let id = new_id();
            conn.execute(
                "INSERT INTO savings_goals (id, name, target_cents, target_date, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
                params![id, name, input.target_cents, date, now],
            )?;
            Ok(id)
        }
    }
}

pub fn delete_savings_goal(conn: &Connection, id: String) -> AppResult<()> {
    conn.execute("DELETE FROM savings_goals WHERE id = ?1", params![id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn day(s: &str) -> NaiveDate {
        parse_date(s).unwrap()
    }

    fn goal(target: i64, date: Option<&str>, current: i64, pace: Option<i64>) -> SavingsGoal {
        plan(
            "g".into(),
            "Urlaub".into(),
            target,
            date.map(Into::into),
            current,
            pace,
            day("2026-01-15"),
        )
    }

    fn input(name: &str, target: i64, date: Option<&str>) -> SavingsGoalInput {
        SavingsGoalInput {
            id: None,
            name: name.into(),
            target_cents: target,
            target_date: date.map(Into::into),
        }
    }

    #[test]
    fn pace_needs_three_months() {
        let start = day("2026-01-01");
        assert_eq!(pace(&[(start, 0), (day("2026-03-01"), 50_000)]), None);
        assert_eq!(
            pace(&[(start, 100_000), (day("2027-01-01"), 220_000)]),
            Some(10_007)
        );
        assert_eq!(pace(&[]), None);
    }

    #[test]
    fn plan_projects_the_date_at_the_current_pace() {
        let g = goal(1_000_000, None, 400_000, Some(100_000));
        assert_eq!(g.remaining_cents, 600_000);
        assert!((g.progress - 0.4).abs() < 1e-9);
        assert_eq!(g.eta.as_deref(), Some("2026-07-15"));
        assert_eq!(g.needed_monthly_cents, None);
        assert_eq!(g.on_track, None);
    }

    #[test]
    fn plan_without_growth_has_no_date() {
        assert_eq!(goal(1_000_000, None, 400_000, Some(-5_000)).eta, None);
        assert_eq!(goal(1_000_000, None, 400_000, None).eta, None);
    }

    #[test]
    fn plan_with_a_deadline_shows_the_needed_rate() {
        let late = goal(1_000_000, Some("2026-04-15"), 400_000, Some(100_000));
        assert_eq!(late.needed_monthly_cents, Some(200_000));
        assert_eq!(late.on_track, Some(false));
        let fine = goal(1_000_000, Some("2026-12-31"), 400_000, Some(100_000));
        assert_eq!(fine.on_track, Some(true));
        let past = goal(1_000_000, Some("2025-12-01"), 400_000, Some(100_000));
        assert_eq!(past.needed_monthly_cents, Some(600_000));
    }

    #[test]
    fn plan_marks_reached_goals() {
        let g = goal(500_000, Some("2026-02-01"), 700_000, Some(-1));
        assert!(g.reached);
        assert_eq!(g.remaining_cents, 0);
        assert!((g.progress - 1.0).abs() < 1e-9);
        assert_eq!(g.needed_monthly_cents, None);
        assert_eq!(g.on_track, Some(true));
    }

    #[test]
    fn saves_lists_and_deletes_goals() {
        let conn = open_in_memory();
        conn.execute(
            "INSERT INTO accounts (id, name, kind, opening_balance_cents, created_at) VALUES ('giro', 'Giro', 'checking', 250000, '')",
            [],
        )
        .unwrap();
        let id = save_savings_goal(&conn, input("Urlaub", 500_000, Some("2027-06-30"))).unwrap();
        save_savings_goal(&conn, input("Auto", 2_000_000, None)).unwrap();
        let all = goals_at(&conn, day("2026-01-15")).unwrap();
        assert_eq!(all.net_worth_cents, 250_000);
        assert_eq!(all.goals.len(), 2);
        assert_eq!(all.goals[0].name, "Urlaub");
        assert_eq!(all.goals[0].remaining_cents, 250_000);
        save_savings_goal(
            &conn,
            SavingsGoalInput {
                id: Some(id.clone()),
                ..input("Reise", 300_000, None)
            },
        )
        .unwrap();
        let all = goals_at(&conn, day("2026-01-15")).unwrap();
        let renamed = all.goals.iter().find(|g| g.id == id).unwrap();
        assert_eq!(
            (
                renamed.name.as_str(),
                renamed.target_cents,
                renamed.target_date.as_deref()
            ),
            ("Reise", 300_000, None)
        );
        delete_savings_goal(&conn, id).unwrap();
        assert_eq!(goals_at(&conn, day("2026-01-15")).unwrap().goals.len(), 1);
    }

    #[test]
    fn rejects_goals_without_name_or_amount() {
        let conn = open_in_memory();
        assert!(save_savings_goal(&conn, input(" ", 100, None)).is_err());
        assert!(save_savings_goal(&conn, input("Urlaub", 0, None)).is_err());
        assert!(save_savings_goal(&conn, input("Urlaub", 100, Some("kein Datum"))).is_err());
        let unknown = SavingsGoalInput {
            id: Some("weg".into()),
            ..input("Urlaub", 100, None)
        };
        assert!(save_savings_goal(&conn, unknown).is_err());
    }
}
