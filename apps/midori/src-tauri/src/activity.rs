use std::collections::BTreeMap;

use mid_core::error::{msg, AppError, AppResult};
use mid_core::util::{new_id, today_iso, trimmed};
use mid_core::{records, tr};
use rusqlite::{params, Connection, OptionalExtension, Row};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::diary::{check_date, check_time, is_time};
use crate::health::{HealthDay, HealthWorkout};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Manual,
    HealthConnect,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Walking,
    Running,
    Cycling,
    Hiking,
    Swimming,
    Strength,
    Yoga,
    TeamSport,
    Other,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct DayValues {
    pub steps: Option<i64>,
    pub active_kcal: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct DayInput {
    pub date: String,
    pub steps: Option<i64>,
    pub active_kcal: Option<i64>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct DayActivity {
    pub date: String,
    pub steps: Option<i64>,
    pub steps_source: Option<Source>,
    pub active_kcal: Option<i64>,
    pub active_kcal_source: Option<Source>,
    pub manual: DayValues,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct WorkoutInput {
    pub id: Option<String>,
    pub date: String,
    pub start_time: Option<String>,
    pub minutes: Option<i64>,
    pub kind: Kind,
    pub active_kcal: Option<i64>,
    pub note: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Workout {
    pub id: String,
    pub date: String,
    pub start_time: Option<String>,
    pub minutes: Option<i64>,
    pub kind: Kind,
    pub active_kcal: Option<i64>,
    pub source: Source,
    pub imported: bool,
    pub note: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Activity {
    pub from: String,
    pub to: String,
    pub days: Vec<DayActivity>,
    pub workouts: Vec<Workout>,
}

pub fn kind_of_exercise(exercise_type: i64) -> Kind {
    match exercise_type {
        79 => Kind::Walking,
        56 | 57 => Kind::Running,
        8 | 9 => Kind::Cycling,
        37 => Kind::Hiking,
        73 | 74 => Kind::Swimming,
        13 | 70 | 81 => Kind::Strength,
        83 => Kind::Yoga,
        4 | 5 | 14 | 28 | 29 | 35 | 38 | 52 | 55 | 64 | 65 | 78 | 80 => Kind::TeamSport,
        _ => Kind::Other,
    }
}

impl Source {
    pub(crate) fn key(self) -> &'static str {
        match self {
            Source::Manual => "manual",
            Source::HealthConnect => "health_connect",
        }
    }

    pub(crate) fn of(key: Option<&str>) -> Self {
        match key {
            Some("health_connect") => Source::HealthConnect,
            _ => Source::Manual,
        }
    }
}

impl Kind {
    fn key(self) -> &'static str {
        match self {
            Kind::Walking => "walking",
            Kind::Running => "running",
            Kind::Cycling => "cycling",
            Kind::Hiking => "hiking",
            Kind::Swimming => "swimming",
            Kind::Strength => "strength",
            Kind::Yoga => "yoga",
            Kind::TeamSport => "team_sport",
            Kind::Other => "other",
        }
    }

    fn of(key: &str) -> Self {
        [
            Kind::Walking,
            Kind::Running,
            Kind::Cycling,
            Kind::Hiking,
            Kind::Swimming,
            Kind::Strength,
            Kind::Yoga,
            Kind::TeamSport,
        ]
        .into_iter()
        .find(|kind| kind.key() == key)
        .unwrap_or(Kind::Other)
    }
}

const LEAST_WORN_STEPS: i64 = 500;
const MAX_STEPS: i64 = 200_000;
const MAX_KCAL: i64 = 20_000;
const MAX_MINUTES: i64 = 1_440;
const MAX_NOTE: usize = 500;
pub(crate) const HEALTH_ID: &str = "hc:";
const KEPT_WHEN_DELETED: [&str; 4] = ["date", "start_time", "minutes", "source"];

fn resolve(manual: Option<i64>, health: Option<i64>) -> (Option<i64>, Option<Source>) {
    match (manual, health) {
        (Some(value), _) => (Some(value), Some(Source::Manual)),
        (None, Some(value)) => (Some(value), Some(Source::HealthConnect)),
        (None, None) => (None, None),
    }
}

fn days(conn: &Connection, from: &str, to: &str) -> AppResult<Vec<DayActivity>> {
    let mut found: BTreeMap<String, [DayValues; 2]> = BTreeMap::new();
    let mut statement = conn.prepare(
        "SELECT date, source, steps, active_kcal FROM activity_days
         WHERE deleted = 0 AND date BETWEEN ?1 AND ?2",
    )?;
    let mut rows = statement.query([from, to])?;
    while let Some(row) = rows.next()? {
        let [manual, health] = found.entry(row.get(0)?).or_default();
        let target = match Source::of(Some(&row.get::<_, String>(1)?)) {
            Source::Manual => manual,
            Source::HealthConnect => health,
        };
        *target = DayValues {
            steps: row.get(2)?,
            active_kcal: row.get(3)?,
        };
    }
    let trained: BTreeMap<String, i64> = conn
        .prepare(
            "SELECT date, SUM(active_kcal) FROM workouts
             WHERE deleted = 0 AND active_kcal > 0 AND date BETWEEN ?1 AND ?2 GROUP BY date",
        )?
        .query_map([from, to], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for date in trained.keys() {
        found.entry(date.clone()).or_default();
    }
    let today = today_iso();
    Ok(found
        .into_iter()
        .filter_map(|(date, [manual, mut health])| {
            let few = health.steps.is_some_and(|steps| steps < LEAST_WORN_STEPS);
            if few && date < today && !trained.contains_key(&date) {
                health = DayValues::default();
            }
            let (steps, steps_source) = resolve(manual.steps, health.steps);
            let (active_kcal, active_kcal_source) =
                match (manual.active_kcal, trained.get(&date).copied()) {
                    (None, Some(sum)) if health.active_kcal.is_none_or(|v| v < sum) => {
                        (Some(sum), None)
                    }
                    _ => resolve(manual.active_kcal, health.active_kcal),
                };
            (steps.is_some() || active_kcal.is_some()).then_some(DayActivity {
                date,
                steps,
                steps_source,
                active_kcal,
                active_kcal_source,
                manual,
            })
        })
        .collect())
}

const WORKOUT: &str = "id, date, start_time, minutes, kind, active_kcal, source, note";

fn read(r: &Row) -> rusqlite::Result<Workout> {
    let id: String = r.get(0)?;
    Ok(Workout {
        imported: id.starts_with(HEALTH_ID),
        id,
        date: r.get(1)?,
        start_time: r.get(2)?,
        minutes: r.get(3)?,
        kind: Kind::of(&r.get::<_, String>(4)?),
        active_kcal: r.get(5)?,
        source: Source::of(r.get::<_, Option<String>>(6)?.as_deref()),
        note: r.get(7)?,
    })
}

pub fn list_activity(conn: &Connection, from: String, to: String) -> AppResult<Activity> {
    check_date(&from)?;
    check_date(&to)?;
    let days = days(conn, &from, &to)?;
    let workouts = conn
        .prepare(&format!(
            "SELECT {WORKOUT} FROM workouts
             WHERE deleted = 0 AND date BETWEEN ?1 AND ?2 ORDER BY date, start_time, rowid"
        ))?
        .query_map([&from, &to], read)?
        .collect::<Result<_, _>>()?;
    Ok(Activity {
        from,
        to,
        days,
        workouts,
    })
}

pub(crate) fn in_range(value: Option<i64>, min: i64, max: i64) -> AppResult<()> {
    if value.is_none_or(|v| (min..=max).contains(&v)) {
        return Ok(());
    }
    Err(msg(tr!(
        "A value is out of range",
        "Ein Wert liegt außerhalb des Bereichs"
    )))
}

fn write_day(
    conn: &Connection,
    date: &str,
    source: Source,
    merge: impl FnOnce(&DayValues) -> DayValues,
) -> AppResult<bool> {
    let id = format!("{date}:{}", source.key());
    let existing: Option<(DayValues, bool, String)> = conn
        .query_row(
            "SELECT steps, active_kcal, deleted, updated_at FROM activity_days WHERE id = ?1",
            [&id],
            |r| {
                let values = DayValues {
                    steps: r.get(0)?,
                    active_kcal: r.get(1)?,
                };
                Ok((values, r.get(2)?, r.get(3)?))
            },
        )
        .optional()?;
    let (old, previous) = match existing {
        Some((old, false, previous)) => (old, Some(previous)),
        Some((_, true, previous)) => (DayValues::default(), Some(previous)),
        None => (DayValues::default(), None),
    };
    let new = merge(&old);
    if new == old {
        return Ok(false);
    }
    let stamp = match source {
        Source::Manual => records::stamp(previous.as_deref()),
        Source::HealthConnect => imported_stamp(conn, date, previous.as_deref())?,
    };
    conn.execute(
        "INSERT OR REPLACE INTO activity_days (id, date, source, steps, active_kcal, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, date, source.key(), new.steps, new.active_kcal, stamp],
    )?;
    Ok(true)
}

pub fn save_day_activity(conn: &Connection, input: DayInput) -> AppResult<()> {
    check_date(&input.date)?;
    in_range(input.steps, 0, MAX_STEPS)?;
    in_range(input.active_kcal, 0, MAX_KCAL)?;
    write_day(conn, &input.date, Source::Manual, |_| DayValues {
        steps: input.steps,
        active_kcal: input.active_kcal,
    })?;
    Ok(())
}

fn workout_not_found() -> AppError {
    msg(tr!("Workout not found", "Training nicht gefunden"))
}

fn note(text: Option<&str>) -> Option<String> {
    text.and_then(trimmed)
}

pub fn save_workout(conn: &Connection, input: WorkoutInput) -> AppResult<String> {
    check_date(&input.date)?;
    if let Some(time) = &input.start_time {
        check_time(time)?;
    }
    in_range(input.minutes, 1, MAX_MINUTES)?;
    in_range(input.active_kcal, 0, MAX_KCAL)?;
    let text = note(input.note.as_deref());
    if text.as_ref().is_some_and(|t| t.chars().count() > MAX_NOTE) {
        return Err(msg(tr!("The note is too long", "Die Notiz ist zu lang")));
    }
    let (id, stamp) = match &input.id {
        Some(id) => {
            let (old, previous) = conn
                .query_row(
                    &format!(
                        "SELECT {WORKOUT}, updated_at FROM workouts WHERE id = ?1 AND deleted = 0"
                    ),
                    [id],
                    |r| Ok((read(r)?, r.get::<_, String>(8)?)),
                )
                .optional()?
                .ok_or_else(workout_not_found)?;
            let unchanged = old.date == input.date
                && old.start_time == input.start_time
                && old.minutes == input.minutes
                && old.kind == input.kind
                && old.active_kcal == input.active_kcal
                && old.note == text;
            if unchanged {
                return Ok(old.id);
            }
            (old.id, records::stamp(Some(&previous)))
        }
        None => (new_id(), records::stamp(None)),
    };
    conn.execute(
        &format!(
            "INSERT OR REPLACE INTO workouts ({WORKOUT}, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)"
        ),
        params![
            id,
            input.date,
            input.start_time,
            input.minutes,
            input.kind.key(),
            input.active_kcal,
            Source::Manual.key(),
            text,
            stamp
        ],
    )?;
    Ok(id)
}

pub fn delete_workout(conn: &Connection, id: String) -> AppResult<()> {
    if records::tombstone(conn, "workouts", &id, &KEPT_WHEN_DELETED)? {
        Ok(())
    } else {
        Err(workout_not_found())
    }
}

pub(crate) fn kcal(value: Option<f64>) -> Option<i64> {
    value
        .filter(|v| (0.0..=MAX_KCAL as f64).contains(v))
        .map(|v| v.round() as i64)
}

pub fn import_day(conn: &Connection, day: &HealthDay) -> AppResult<bool> {
    check_date(&day.date)?;
    let steps = day.steps.filter(|v| (0..=MAX_STEPS).contains(v));
    let active_kcal = kcal(day.active_kcal);
    write_day(conn, &day.date, Source::HealthConnect, |old| DayValues {
        steps: steps.or(old.steps),
        active_kcal: active_kcal.or(old.active_kcal),
    })
}

fn after(conn: &Connection, previous: &str) -> AppResult<String> {
    Ok(conn.query_row(
        "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', ?1, '+0.001 seconds')",
        [previous],
        |r| r.get(0),
    )?)
}

pub(crate) fn imported_stamp(
    conn: &Connection,
    date: &str,
    previous: Option<&str>,
) -> AppResult<String> {
    match previous {
        Some(previous) => after(conn, previous),
        None => Ok(format!("{date}T00:00:00.000Z").min(records::stamp(None))),
    }
}

pub fn set_imported_kcal(conn: &Connection, id: &str, active_kcal: i64) -> AppResult<()> {
    let previous: String =
        conn.query_row("SELECT updated_at FROM workouts WHERE id = ?1", [id], |r| {
            r.get(0)
        })?;
    conn.execute(
        "UPDATE workouts SET active_kcal = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, active_kcal, after(conn, &previous)?],
    )?;
    Ok(())
}

pub fn import_workout(conn: &Connection, workout: &HealthWorkout) -> AppResult<bool> {
    check_date(&workout.date)?;
    if workout.id.is_empty() {
        return Err(workout_not_found());
    }
    let id = format!("{HEALTH_ID}{}", workout.id);
    let existing: Option<(Workout, bool, String)> = conn
        .query_row(
            &format!("SELECT {WORKOUT}, deleted, updated_at FROM workouts WHERE id = ?1"),
            [&id],
            |r| Ok((read(r)?, r.get(8)?, r.get(9)?)),
        )
        .optional()?;
    let old = match &existing {
        Some((old, deleted, _)) if *deleted || old.source != Source::HealthConnect => {
            return Ok(false)
        }
        Some((old, _, _)) => Some(old),
        None => None,
    };
    let new = Workout {
        id,
        date: workout.date.clone(),
        start_time: Some(workout.start_time.clone())
            .filter(|t| is_time(t))
            .or_else(|| old.and_then(|o| o.start_time.clone())),
        minutes: Some(workout.minutes)
            .filter(|m| (1..=MAX_MINUTES).contains(m))
            .or_else(|| old.and_then(|o| o.minutes)),
        kind: kind_of_exercise(workout.exercise_type),
        active_kcal: kcal(workout.active_kcal).or_else(|| old.and_then(|o| o.active_kcal)),
        source: Source::HealthConnect,
        imported: true,
        note: note(workout.title.as_deref())
            .map(|t| t.chars().take(MAX_NOTE).collect())
            .or_else(|| old.and_then(|o| o.note.clone())),
    };
    if old == Some(&new) {
        return Ok(false);
    }
    let previous = existing.as_ref().map(|(_, _, previous)| previous.as_str());
    let stamp = imported_stamp(conn, &new.date, previous)?;
    conn.execute(
        &format!(
            "INSERT OR REPLACE INTO workouts ({WORKOUT}, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)"
        ),
        params![
            new.id,
            new.date,
            new.start_time,
            new.minutes,
            new.kind.key(),
            new.active_kcal,
            new.source.key(),
            new.note,
            stamp
        ],
    )?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mid_core::sync::{fingerprint, Local, Records};
    use mid_core::{AppState, SyncKind};

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn health_day(steps: Option<i64>, active_kcal: Option<f64>) -> HealthDay {
        HealthDay {
            date: "2026-03-01".into(),
            steps,
            active_kcal,
        }
    }

    fn manual(steps: Option<i64>, active_kcal: Option<i64>) -> DayInput {
        DayInput {
            date: "2026-03-01".into(),
            steps,
            active_kcal,
        }
    }

    fn run() -> HealthWorkout {
        HealthWorkout {
            id: "a1".into(),
            date: "2026-03-01".into(),
            start_time: "18:05".into(),
            minutes: 42,
            exercise_type: 56,
            title: Some("Evening run".into()),
            active_kcal: Some(312.4),
        }
    }

    fn list(conn: &Connection) -> Activity {
        list_activity(conn, "2026-03-01".into(), "2026-03-31".into()).unwrap()
    }

    fn day(conn: &Connection) -> DayActivity {
        list(conn).days.remove(0)
    }

    #[test]
    fn active_calories_are_at_least_those_of_the_workouts() {
        let conn = conn();
        for active_kcal in [322, 148] {
            let input = WorkoutInput {
                id: None,
                date: "2026-03-01".into(),
                start_time: None,
                minutes: None,
                kind: Kind::Walking,
                active_kcal: Some(active_kcal),
                note: None,
            };
            save_workout(&conn, input).unwrap();
        }
        let active = |conn: &Connection| (day(conn).active_kcal, day(conn).active_kcal_source);
        assert_eq!(active(&conn), (Some(470), None));
        import_day(&conn, &health_day(Some(8_363), None)).unwrap();
        assert_eq!(active(&conn), (Some(470), None));
        import_day(&conn, &health_day(None, Some(120.0))).unwrap();
        assert_eq!(active(&conn), (Some(470), None));
        import_day(&conn, &health_day(None, Some(600.0))).unwrap();
        assert_eq!(active(&conn), (Some(600), Some(Source::HealthConnect)));
        save_day_activity(&conn, manual(None, Some(200))).unwrap();
        assert_eq!(active(&conn), (Some(200), Some(Source::Manual)));
    }

    fn edit(workout: &Workout) -> WorkoutInput {
        WorkoutInput {
            id: Some(workout.id.clone()),
            date: workout.date.clone(),
            start_time: workout.start_time.clone(),
            minutes: workout.minutes,
            kind: workout.kind,
            active_kcal: workout.active_kcal,
            note: workout.note.clone(),
        }
    }

    #[test]
    fn a_manual_value_wins_and_is_not_added() {
        let conn = conn();
        import_day(&conn, &health_day(Some(8_000), Some(300.6))).unwrap();
        save_day_activity(&conn, manual(Some(5_000), None)).unwrap();
        let day = day(&conn);
        assert_eq!(
            (day.steps, day.steps_source),
            (Some(5_000), Some(Source::Manual))
        );
        assert_eq!(
            (day.active_kcal, day.active_kcal_source),
            (Some(301), Some(Source::HealthConnect))
        );
        assert_eq!(
            day.manual,
            DayValues {
                steps: Some(5_000),
                active_kcal: None
            }
        );
        assert_eq!(list(&conn).days.len(), 1);
    }

    #[test]
    fn a_day_without_the_tracker_is_left_out() {
        let conn = conn();
        for steps in [0, 499] {
            import_day(&conn, &health_day(Some(steps), Some(20.0))).unwrap();
            assert!(list(&conn).days.is_empty(), "{steps}");
        }
        save_day_activity(&conn, manual(Some(300), None)).unwrap();
        assert_eq!(
            (day(&conn).steps, day(&conn).active_kcal),
            (Some(300), None)
        );
        save_day_activity(&conn, manual(None, None)).unwrap();
        import_workout(&conn, &run()).unwrap();
        assert_eq!(day(&conn).steps, Some(499));
        delete_workout(&conn, "hc:a1".into()).unwrap();
        import_day(&conn, &health_day(Some(500), None)).unwrap();
        assert_eq!(day(&conn).steps, Some(500));

        let now = HealthDay {
            date: today_iso(),
            ..health_day(Some(11), None)
        };
        import_day(&conn, &now).unwrap();
        let days = list_activity(&conn, today_iso(), today_iso()).unwrap().days;
        assert_eq!(days[0].steps, Some(11));
    }

    #[test]
    fn clearing_a_manual_value_falls_back_to_health_connect() {
        let conn = conn();
        import_day(&conn, &health_day(Some(8_000), None)).unwrap();
        save_day_activity(&conn, manual(Some(0), Some(100))).unwrap();
        assert_eq!(day(&conn).steps, Some(0));
        save_day_activity(&conn, manual(None, None)).unwrap();
        let day = day(&conn);
        assert_eq!(
            (day.steps, day.steps_source),
            (Some(8_000), Some(Source::HealthConnect))
        );
        assert_eq!((day.active_kcal, day.active_kcal_source), (None, None));
    }

    #[test]
    fn a_day_without_values_is_left_out() {
        let conn = conn();
        save_day_activity(&conn, manual(None, None)).unwrap();
        assert!(!import_day(&conn, &health_day(None, None)).unwrap());
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM activity_days", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        save_day_activity(&conn, manual(Some(1), None)).unwrap();
        save_day_activity(&conn, manual(None, None)).unwrap();
        assert!(list(&conn).days.is_empty());
    }

    #[test]
    fn a_missing_health_value_keeps_the_old_one() {
        let conn = conn();
        assert!(import_day(&conn, &health_day(Some(8_000), Some(300.0))).unwrap());
        assert!(!import_day(&conn, &health_day(None, None)).unwrap());
        assert!(import_day(&conn, &health_day(Some(9_000), None)).unwrap());
        let day = day(&conn);
        assert_eq!((day.steps, day.active_kcal), (Some(9_000), Some(300)));

        import_workout(&conn, &run()).unwrap();
        let bare = HealthWorkout {
            title: None,
            active_kcal: None,
            ..run()
        };
        assert!(!import_workout(&conn, &bare).unwrap());
    }

    #[test]
    fn importing_twice_keeps_the_fingerprint() {
        let conn = conn();
        assert!(import_day(&conn, &health_day(Some(8_000), Some(300.4))).unwrap());
        assert!(import_workout(&conn, &run()).unwrap());
        save_day_activity(&conn, manual(Some(5_000), None)).unwrap();
        let before = fingerprint(&conn).unwrap();
        assert!(!import_day(&conn, &health_day(Some(8_000), Some(299.6))).unwrap());
        assert!(!import_workout(&conn, &run()).unwrap());
        save_day_activity(&conn, manual(Some(5_000), None)).unwrap();
        let workout = list(&conn).workouts.remove(0);
        save_workout(&conn, edit(&workout)).unwrap();
        assert_eq!(fingerprint(&conn).unwrap(), before);
        assert_eq!(list(&conn).workouts[0].source, Source::HealthConnect);
    }

    #[test]
    fn an_import_updates_an_untouched_workout() {
        let conn = conn();
        import_workout(&conn, &run()).unwrap();
        let longer = HealthWorkout {
            minutes: 50,
            ..run()
        };
        assert!(import_workout(&conn, &longer).unwrap());
        let workout = list(&conn).workouts.remove(0);
        assert_eq!(
            workout,
            Workout {
                id: "hc:a1".into(),
                date: "2026-03-01".into(),
                start_time: Some("18:05".into()),
                minutes: Some(50),
                kind: Kind::Running,
                active_kcal: Some(312),
                source: Source::HealthConnect,
                imported: true,
                note: Some("Evening run".into()),
            }
        );
    }

    #[test]
    fn a_deleted_imported_workout_stays_deleted() {
        let conn = conn();
        import_workout(&conn, &run()).unwrap();
        delete_workout(&conn, "hc:a1".into()).unwrap();
        let changed = HealthWorkout {
            minutes: 60,
            ..run()
        };
        assert!(!import_workout(&conn, &changed).unwrap());
        assert!(list(&conn).workouts.is_empty());
        assert!(delete_workout(&conn, "hc:a1".into()).is_err());
    }

    #[test]
    fn an_edited_imported_workout_is_not_overwritten() {
        let conn = conn();
        import_workout(&conn, &run()).unwrap();
        let workout = list(&conn).workouts.remove(0);
        let input = WorkoutInput {
            minutes: Some(30),
            ..edit(&workout)
        };
        assert_eq!(save_workout(&conn, input).unwrap(), "hc:a1");
        let changed = HealthWorkout {
            minutes: 60,
            ..run()
        };
        assert!(!import_workout(&conn, &changed).unwrap());
        let workouts = list(&conn).workouts;
        assert_eq!(workouts.len(), 1);
        assert_eq!(workouts[0].minutes, Some(30));
        assert_eq!(workouts[0].source, Source::Manual);
        assert!(workouts[0].imported);
    }

    #[test]
    fn manual_and_imported_workouts_are_listed_together() {
        let conn = conn();
        import_workout(&conn, &run()).unwrap();
        let own = WorkoutInput {
            id: None,
            date: "2026-03-01".into(),
            start_time: Some("07:00".into()),
            minutes: None,
            kind: Kind::Yoga,
            active_kcal: None,
            note: Some("  ".into()),
        };
        let id = save_workout(&conn, own).unwrap();
        let workouts = list(&conn).workouts;
        assert_eq!(workouts.len(), 2);
        assert_eq!(workouts[0].id, id);
        assert_eq!(workouts[0].source, Source::Manual);
        assert!(!workouts[0].imported);
        assert_eq!(workouts[0].note, None);
    }

    #[test]
    fn a_later_import_on_the_phone_does_not_beat_an_edit_or_delete_elsewhere() {
        crate::init();
        let SyncKind::Records { tables, .. } = crate::CONFIG.sync else {
            panic!("Midori syncs records");
        };
        let root = std::env::temp_dir().join(format!("midori-{}", mid_core::util::new_id()));
        let phone = AppState::open(&root.join("phone")).unwrap();
        let desk = AppState::open(&root.join("desk")).unwrap();
        let local = |state| Records { state, tables };
        let other = HealthWorkout {
            id: "a2".into(),
            ..run()
        };
        import_workout(&phone.conn().unwrap(), &run()).unwrap();
        import_workout(&phone.conn().unwrap(), &other).unwrap();
        local(&desk)
            .merge(&local(&phone).export().unwrap())
            .unwrap();

        let workout = list(&desk.conn().unwrap())
            .workouts
            .into_iter()
            .find(|w| w.id == "hc:a1")
            .unwrap();
        let input = WorkoutInput {
            minutes: Some(30),
            ..edit(&workout)
        };
        save_workout(&desk.conn().unwrap(), input).unwrap();
        delete_workout(&desk.conn().unwrap(), "hc:a2".into()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        for workout in [run(), other] {
            let changed = HealthWorkout {
                minutes: 60,
                ..workout
            };
            assert!(import_workout(&phone.conn().unwrap(), &changed).unwrap());
        }

        local(&phone)
            .merge(&local(&desk).export().unwrap())
            .unwrap();
        let workouts = list(&phone.conn().unwrap()).workouts;
        assert_eq!(workouts.len(), 1);
        assert_eq!(workouts[0].minutes, Some(30));
        drop((phone, desk));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn exercise_types_map_to_kinds() {
        for (exercise_type, kind) in [
            (79, Kind::Walking),
            (56, Kind::Running),
            (57, Kind::Running),
            (8, Kind::Cycling),
            (9, Kind::Cycling),
            (37, Kind::Hiking),
            (73, Kind::Swimming),
            (74, Kind::Swimming),
            (70, Kind::Strength),
            (81, Kind::Strength),
            (13, Kind::Strength),
            (83, Kind::Yoga),
            (64, Kind::TeamSport),
            (5, Kind::TeamSport),
            (78, Kind::TeamSport),
            (0, Kind::Other),
            (76, Kind::Other),
            (-1, Kind::Other),
            (9999, Kind::Other),
        ] {
            assert_eq!(kind_of_exercise(exercise_type), kind, "{exercise_type}");
        }
    }

    #[test]
    fn activity_is_validated() {
        let conn = conn();
        for (steps, kcal) in [
            (Some(-1), None),
            (Some(200_001), None),
            (None, Some(-1)),
            (None, Some(20_001)),
        ] {
            assert!(save_day_activity(&conn, manual(steps, kcal)).is_err());
        }
        let ok = WorkoutInput {
            id: None,
            date: "2026-03-01".into(),
            start_time: None,
            minutes: None,
            kind: Kind::Other,
            active_kcal: None,
            note: None,
        };
        for bad in [
            WorkoutInput {
                date: "1.3.2026".into(),
                ..ok.clone()
            },
            WorkoutInput {
                start_time: Some("25:00".into()),
                ..ok.clone()
            },
            WorkoutInput {
                minutes: Some(0),
                ..ok.clone()
            },
            WorkoutInput {
                minutes: Some(1_441),
                ..ok.clone()
            },
            WorkoutInput {
                active_kcal: Some(-1),
                ..ok.clone()
            },
            WorkoutInput {
                note: Some("x".repeat(501)),
                ..ok.clone()
            },
            WorkoutInput {
                id: Some("missing".into()),
                ..ok.clone()
            },
        ] {
            assert!(save_workout(&conn, bad.clone()).is_err(), "{bad:?}");
        }
        assert!(save_workout(&conn, ok).is_ok());
        assert!(list_activity(&conn, "x".into(), "2026-01-01".into()).is_err());
    }

    #[test]
    fn odd_health_values_are_skipped() {
        let conn = conn();
        assert!(!import_day(&conn, &health_day(Some(-5), Some(f64::NAN))).unwrap());
        let odd = HealthWorkout {
            minutes: 0,
            start_time: String::new(),
            title: Some("ü".repeat(600)),
            active_kcal: Some(-1.0),
            ..run()
        };
        assert!(import_workout(&conn, &odd).unwrap());
        let workout = list(&conn).workouts.remove(0);
        assert_eq!((workout.minutes, workout.active_kcal), (None, None));
        assert_eq!(workout.start_time, None);
        assert_eq!(workout.note.unwrap().chars().count(), 500);
        let empty = HealthWorkout {
            id: String::new(),
            ..run()
        };
        assert!(import_workout(&conn, &empty).is_err());
    }

    #[test]
    fn a_reinstalled_phone_does_not_beat_an_edit_or_delete_elsewhere() {
        crate::init();
        let SyncKind::Records { tables, .. } = crate::CONFIG.sync else {
            panic!("Midori syncs records");
        };
        let root = std::env::temp_dir().join(format!("midori-{}", mid_core::util::new_id()));
        let phone = AppState::open(&root.join("phone")).unwrap();
        let desk = AppState::open(&root.join("desk")).unwrap();
        let local = |state| Records { state, tables };
        let other = HealthWorkout {
            id: "a2".into(),
            ..run()
        };
        let read = |state: &AppState| {
            let conn = state.conn().unwrap();
            import_workout(&conn, &run()).unwrap();
            import_workout(&conn, &other).unwrap();
            import_day(&conn, &health_day(Some(8_000), None)).unwrap();
        };
        read(&phone);
        local(&desk)
            .merge(&local(&phone).export().unwrap())
            .unwrap();

        let workout = list(&desk.conn().unwrap())
            .workouts
            .into_iter()
            .find(|w| w.id == "hc:a1")
            .unwrap();
        let input = WorkoutInput {
            minutes: Some(30),
            ..edit(&workout)
        };
        save_workout(&desk.conn().unwrap(), input).unwrap();
        delete_workout(&desk.conn().unwrap(), "hc:a2".into()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));

        let fresh = AppState::open(&root.join("fresh")).unwrap();
        read(&fresh);
        local(&fresh)
            .merge(&local(&desk).export().unwrap())
            .unwrap();
        local(&desk)
            .merge(&local(&fresh).export().unwrap())
            .unwrap();
        for state in [&fresh, &desk] {
            let workouts = list(&state.conn().unwrap()).workouts;
            assert_eq!(workouts.len(), 1, "{workouts:?}");
            assert_eq!(workouts[0].id, "hc:a1");
            assert_eq!(workouts[0].minutes, Some(30));
        }
        drop((phone, desk, fresh));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn imported_rows_start_at_their_date_and_count_up() {
        let conn = conn();
        let stamp = |table: &str| -> String {
            conn.query_row(&format!("SELECT updated_at FROM {table}"), [], |r| r.get(0))
                .unwrap()
        };
        import_workout(&conn, &run()).unwrap();
        import_day(&conn, &health_day(Some(1), None)).unwrap();
        assert_eq!(stamp("workouts"), "2026-03-01T00:00:00.000Z");
        assert_eq!(stamp("activity_days"), "2026-03-01T00:00:00.000Z");
        import_workout(
            &conn,
            &HealthWorkout {
                minutes: 50,
                ..run()
            },
        )
        .unwrap();
        import_day(&conn, &health_day(Some(2), None)).unwrap();
        assert_eq!(stamp("workouts"), "2026-03-01T00:00:00.001Z");
        assert_eq!(stamp("activity_days"), "2026-03-01T00:00:00.001Z");
    }

    #[test]
    fn a_deleted_workout_keeps_only_what_keeps_twins_away() {
        let conn = conn();
        import_workout(&conn, &run()).unwrap();
        delete_workout(&conn, "hc:a1".into()).unwrap();
        let row: String = conn
            .query_row(
                "SELECT date || '|' || start_time || '|' || minutes || '|' || source || '|'
                 || quote(kind) || quote(active_kcal) || quote(note) FROM workouts",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(row, "2026-03-01|18:05|42|health_connect|''NULLNULL");
    }
}
