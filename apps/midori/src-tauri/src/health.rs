use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};

use mid_core::error::AppResult;
use mid_core::AppState;
use rusqlite::Connection;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize};
use tauri::Manager;

use crate::activity::{import_day, import_workout, kcal, set_imported_kcal, HEALTH_ID};
use crate::body::import_body;
use crate::diary::{check_date, is_time};
use crate::sleep::import_sleep;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Availability {
    Available,
    UpdateRequired,
    Unsupported,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HealthStatus {
    pub availability: Availability,
    pub steps: bool,
    pub active_calories: bool,
    pub exercise: bool,
    pub sleep: bool,
    pub weight: bool,
    pub body_fat: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HealthDay {
    pub date: String,
    pub steps: Option<i64>,
    pub active_kcal: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HealthWorkout {
    pub id: String,
    pub date: String,
    pub start_time: String,
    pub minutes: i64,
    pub exercise_type: i64,
    pub title: Option<String>,
    pub active_kcal: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HealthSleep {
    pub id: String,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
    pub minutes: i64,
    pub deep_minutes: Option<i64>,
    pub light_minutes: Option<i64>,
    pub rem_minutes: Option<i64>,
    pub awake_minutes: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HealthBody {
    pub minute: i64,
    pub date: String,
    pub time: String,
    pub weight_kg: Option<f64>,
    pub body_fat_percent: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HealthData {
    #[serde(deserialize_with = "readable")]
    pub days: Vec<HealthDay>,
    #[serde(deserialize_with = "readable")]
    pub workouts: Vec<HealthWorkout>,
    #[serde(deserialize_with = "readable")]
    pub sleep: Vec<HealthSleep>,
    #[serde(deserialize_with = "readable")]
    pub body: Vec<HealthBody>,
}

fn readable<'de, D: Deserializer<'de>, T: DeserializeOwned>(source: D) -> Result<Vec<T>, D::Error> {
    Ok(Vec::<serde_json::Value>::deserialize(source)?
        .into_iter()
        .filter_map(|value| serde_json::from_value(value).ok())
        .collect())
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct Changes {
    pub days: usize,
    pub workouts: usize,
    pub sleep: usize,
    pub body: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct HealthImport {
    pub status: HealthStatus,
    pub found: bool,
    pub days: usize,
    pub workouts: usize,
    pub sleep: usize,
    pub body: usize,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Span {
    start: i64,
    end: i64,
}

impl Span {
    fn of(
        conn: &Connection,
        date: &str,
        time: Option<&str>,
        minutes: Option<i64>,
    ) -> AppResult<Option<Span>> {
        let (Some(time), Some(minutes)) = (
            time.filter(|t| is_time(t)),
            minutes.filter(|m| (1..=1_440).contains(m)),
        ) else {
            return Ok(None);
        };
        let start: Option<i64> = conn.query_row(
            "SELECT unixepoch(?1 || ' ' || ?2) / 60",
            [date, time],
            |r| r.get(0),
        )?;
        Ok(start.map(|start| Span {
            start,
            end: start + minutes,
        }))
    }

    pub(crate) fn ending(
        conn: &Connection,
        date: &str,
        time: &str,
        minutes: i64,
    ) -> AppResult<Option<Span>> {
        let shifted = Span::of(conn, date, Some(time), Some(minutes))?;
        Ok(shifted.map(|span| Span {
            start: span.start - minutes,
            end: span.start,
        }))
    }

    fn shared(self, other: Span) -> i64 {
        self.end.min(other.end) - self.start.max(other.start)
    }

    pub(crate) fn overlaps(self, other: Span) -> bool {
        self.shared(other) > 0
    }

    pub(crate) fn twin(self, other: Span) -> bool {
        self.shared(other) * 2 > (self.end - self.start).min(other.end - other.start)
    }
}

struct Session<'a> {
    workout: &'a HealthWorkout,
    id: String,
    span: Option<Span>,
    kcal: Option<i64>,
}

struct Stored {
    id: String,
    span: Option<Span>,
    open: bool,
    lacks_kcal: bool,
}

fn sessions<'a>(conn: &Connection, workouts: &'a [HealthWorkout]) -> AppResult<Vec<Session<'a>>> {
    let mut found = Vec::new();
    for workout in workouts {
        if workout.id.is_empty() || check_date(&workout.date).is_err() {
            continue;
        }
        found.push(Session {
            id: format!("{HEALTH_ID}{}", workout.id),
            span: Span::of(
                conn,
                &workout.date,
                Some(&workout.start_time),
                Some(workout.minutes),
            )?,
            kcal: kcal(workout.active_kcal),
            workout,
        });
    }
    found.sort_by_cached_key(|s| {
        (
            s.kcal.is_none(),
            Reverse(s.span.map_or(0, |span| span.end - span.start)),
            s.id.clone(),
            s.workout.date.clone(),
            s.workout.start_time.clone(),
            s.kcal,
            s.workout.exercise_type,
            s.workout.title.clone(),
        )
    });
    let mut seen = HashSet::new();
    found.retain(|s| seen.insert(s.id.clone()));
    Ok(found)
}

fn stored(conn: &Connection) -> AppResult<HashMap<String, Stored>> {
    let rows = conn
        .prepare(
            "SELECT id, date, start_time, minutes, active_kcal, source, deleted FROM workouts
             WHERE deleted = 0 OR instr(id, ?1) = 1",
        )?
        .query_map([HEALTH_ID], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<i64>>(3)?,
                r.get::<_, Option<i64>>(4)?,
                r.get::<_, Option<String>>(5)?,
                r.get::<_, bool>(6)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut found = HashMap::new();
    for (id, date, time, minutes, active_kcal, source, deleted) in rows {
        let row = Stored {
            span: Span::of(conn, &date, time.as_deref(), minutes)?,
            open: !deleted
                && id.starts_with(HEALTH_ID)
                && source.as_deref() == Some("health_connect"),
            lacks_kcal: active_kcal.is_none(),
            id: id.clone(),
        };
        found.insert(id, row);
    }
    Ok(found)
}

fn twin_kcal(fresh: &[&Session], id: &str, span: Option<Span>) -> Option<i64> {
    let span = span?;
    fresh
        .iter()
        .filter(|s| s.id != id && s.span.is_some_and(|other| span.twin(other)))
        .find_map(|s| s.kcal)
}

fn write(conn: &Connection, session: &Session, fresh: &[&Session]) -> AppResult<bool> {
    let active_kcal = session
        .kcal
        .or_else(|| twin_kcal(fresh, &session.id, session.span));
    import_workout(
        conn,
        &HealthWorkout {
            active_kcal: active_kcal.map(|v| v as f64),
            ..session.workout.clone()
        },
    )
}

fn apply_workouts(conn: &Connection, workouts: &[HealthWorkout]) -> AppResult<usize> {
    let sessions = sessions(conn, workouts)?;
    let stored = stored(conn)?;
    let (known, fresh): (Vec<&Session>, Vec<&Session>) =
        sessions.iter().partition(|s| stored.contains_key(&s.id));
    let read: HashMap<&str, Option<Span>> = known.iter().map(|s| (s.id.as_str(), s.span)).collect();
    let mut taken: Vec<Span> = known.iter().filter_map(|s| s.span).collect();
    taken.extend(
        stored
            .values()
            .filter(|row| !(row.open && read.get(row.id.as_str()).is_some_and(Option::is_some)))
            .filter_map(|row| row.span),
    );

    let mut changed = 0;
    for session in &known {
        changed += usize::from(write(conn, session, &fresh)?);
    }
    for row in stored.values() {
        if !row.open || !row.lacks_kcal || read.contains_key(row.id.as_str()) {
            continue;
        }
        if let Some(active_kcal) = twin_kcal(&fresh, &row.id, row.span) {
            set_imported_kcal(conn, &row.id, active_kcal)?;
            changed += 1;
        }
    }
    for session in &fresh {
        if let Some(span) = session.span {
            if taken.iter().any(|other| span.twin(*other)) {
                continue;
            }
            taken.push(span);
        }
        changed += usize::from(write(conn, session, &fresh)?);
    }
    Ok(changed)
}

pub fn apply(conn: &Connection, data: &HealthData) -> AppResult<Changes> {
    let tx = conn.unchecked_transaction()?;
    let mut changes = Changes::default();
    for day in data.days.iter().filter(|d| check_date(&d.date).is_ok()) {
        changes.days += usize::from(import_day(&tx, day)?);
    }
    changes.workouts = apply_workouts(&tx, &data.workouts)?;
    changes.sleep = import_sleep(&tx, &data.sleep)?;
    changes.body = import_body(&tx, &data.body)?;
    tx.commit()?;
    Ok(changes)
}

#[cfg(any(target_os = "android", test))]
fn read_error(code: Option<&str>, message: String) -> mid_core::error::AppError {
    use mid_core::error::msg;
    use mid_core::tr;

    match code {
        Some("permission") => msg(tr!(
            "Health Connect access was removed. Connect again.",
            "Der Zugriff auf Health Connect wurde entzogen. Verbinde neu."
        )),
        Some("rate_limit") => msg(tr!(
            "Health Connect was read too often. Try again in a few minutes.",
            "Health Connect wurde zu oft gelesen. Versuch es in ein paar Minuten noch einmal."
        )),
        _ => msg(message),
    }
}

#[cfg(target_os = "android")]
mod android {
    use super::*;
    use mid_core::error::msg;
    use tauri::plugin::mobile::PluginInvokeError;
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{AppHandle, Wry};

    pub struct Health(PluginHandle<Wry>);

    pub fn init() -> TauriPlugin<Wry> {
        Builder::new("health")
            .setup(|app, api| {
                let handle =
                    api.register_android_plugin(crate::CONFIG.identifier, "HealthPlugin")?;
                app.manage(Health(handle));
                Ok(())
            })
            .build()
    }

    pub async fn call<T: DeserializeOwned>(
        app: &AppHandle,
        command: &str,
        payload: impl Serialize,
    ) -> AppResult<T> {
        app.state::<Health>()
            .0
            .run_mobile_plugin_async(command, payload)
            .await
            .map_err(|e| match e {
                PluginInvokeError::InvokeRejected(rejected) => read_error(
                    rejected.code.as_deref(),
                    rejected.message.unwrap_or_default(),
                ),
                other => msg(other.to_string()),
            })
    }
}

#[cfg(target_os = "android")]
pub use android::init;

#[tauri::command]
pub async fn health_status(app: tauri::AppHandle) -> AppResult<HealthStatus> {
    #[cfg(target_os = "android")]
    return android::call(&app, "status", ()).await;
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(HealthStatus {
            availability: Availability::Unsupported,
            steps: false,
            active_calories: false,
            exercise: false,
            sleep: false,
            weight: false,
            body_fat: false,
        })
    }
}

#[tauri::command]
pub async fn health_connect(app: tauri::AppHandle) -> AppResult<HealthStatus> {
    #[cfg(target_os = "android")]
    return android::call(&app, "connect", ()).await;
    #[cfg(not(target_os = "android"))]
    health_status(app).await
}

#[tauri::command]
pub async fn health_open_settings(app: tauri::AppHandle) -> AppResult<()> {
    #[cfg(target_os = "android")]
    android::call::<serde_json::Value>(&app, "openSettings", ()).await?;
    #[cfg(not(target_os = "android"))]
    let _ = app;
    Ok(())
}

async fn read(app: &tauri::AppHandle) -> AppResult<HealthData> {
    #[cfg(target_os = "android")]
    return android::call(app, "read", serde_json::json!({ "days": 30 })).await;
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(HealthData {
            days: Vec::new(),
            workouts: Vec::new(),
            sleep: Vec::new(),
            body: Vec::new(),
        })
    }
}

#[tauri::command]
pub async fn health_import(app: tauri::AppHandle) -> AppResult<HealthImport> {
    let status = health_status(app.clone()).await?;
    let granted = status.steps
        || status.active_calories
        || status.exercise
        || status.sleep
        || status.weight
        || status.body_fat;
    if status.availability != Availability::Available || !granted {
        return Ok(HealthImport {
            status,
            found: false,
            days: 0,
            workouts: 0,
            sleep: 0,
            body: 0,
        });
    }
    let data = read(&app).await?;
    let changes = apply(&*app.state::<AppState>().conn()?, &data)?;
    Ok(HealthImport {
        status,
        found: !data.days.is_empty()
            || !data.workouts.is_empty()
            || !data.sleep.is_empty()
            || !data.body.is_empty(),
        days: changes.days,
        workouts: changes.workouts,
        sleep: changes.sleep,
        body: changes.body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity::{
        delete_workout, list_activity, save_workout, Activity, Kind, Source, Workout, WorkoutInput,
    };
    use mid_core::sync::fingerprint;

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn session(
        id: &str,
        start_time: &str,
        minutes: i64,
        active_kcal: Option<f64>,
    ) -> HealthWorkout {
        HealthWorkout {
            id: id.into(),
            date: "2026-03-01".into(),
            start_time: start_time.into(),
            minutes,
            exercise_type: 56,
            title: None,
            active_kcal,
        }
    }

    fn steps(date: &str, steps: Option<i64>, active_kcal: Option<f64>) -> HealthDay {
        HealthDay {
            date: date.into(),
            steps,
            active_kcal,
        }
    }

    fn data(days: Vec<HealthDay>, workouts: Vec<HealthWorkout>) -> HealthData {
        HealthData {
            days,
            workouts,
            sleep: Vec::new(),
            body: Vec::new(),
        }
    }

    fn sessions(workouts: &[HealthWorkout]) -> HealthData {
        data(Vec::new(), workouts.to_vec())
    }

    fn list(conn: &Connection) -> Activity {
        list_activity(conn, "2026-02-01".into(), "2026-04-30".into()).unwrap()
    }

    fn ids(conn: &Connection) -> Vec<String> {
        let mut ids: Vec<String> = list(conn).workouts.into_iter().map(|w| w.id).collect();
        ids.sort();
        ids
    }

    fn only(conn: &Connection) -> Workout {
        let mut workouts = list(conn).workouts;
        assert_eq!(workouts.len(), 1, "{workouts:?}");
        workouts.remove(0)
    }

    fn own(start_time: &str, minutes: i64) -> WorkoutInput {
        WorkoutInput {
            id: None,
            date: "2026-03-01".into(),
            start_time: Some(start_time.into()),
            minutes: Some(minutes),
            kind: Kind::Running,
            active_kcal: None,
            note: None,
        }
    }

    fn changes(days: usize, workouts: usize) -> Changes {
        Changes {
            days,
            workouts,
            sleep: 0,
            body: 0,
        }
    }

    fn unchanged(conn: &Connection, data: &HealthData) {
        let before = fingerprint(conn).unwrap();
        assert_eq!(apply(conn, data).unwrap(), changes(0, 0));
        assert_eq!(fingerprint(conn).unwrap(), before);
    }

    #[test]
    fn importing_twice_changes_nothing() {
        let conn = conn();
        let read = data(
            vec![
                steps("2026-03-01", Some(8_000), Some(300.4)),
                steps("2026-03-02", Some(12), None),
            ],
            vec![
                session("a", "18:00", 40, Some(300.0)),
                session("b", "18:02", 40, None),
                session("c", "07:00", 20, None),
            ],
        );
        assert_eq!(apply(&conn, &read).unwrap(), changes(2, 2));
        unchanged(&conn, &read);
    }

    #[test]
    fn todays_steps_update_one_row() {
        let conn = conn();
        apply(
            &conn,
            &data(vec![steps("2026-03-01", Some(1_000), None)], vec![]),
        )
        .unwrap();
        let later = data(vec![steps("2026-03-01", Some(2_000), None)], vec![]);
        assert_eq!(apply(&conn, &later).unwrap(), changes(1, 0));
        assert_eq!(list(&conn).days.len(), 1);
        assert_eq!(list(&conn).days[0].steps, Some(2_000));
    }

    #[test]
    fn twins_in_one_read_become_one_workout() {
        for (first, second, kept) in [
            (
                session("a", "18:00", 60, None),
                session("b", "18:05", 40, Some(200.0)),
                "hc:b",
            ),
            (
                session("a", "18:00", 40, Some(1.0)),
                session("b", "18:00", 41, Some(1.0)),
                "hc:b",
            ),
            (
                session("b", "18:00", 40, None),
                session("a", "18:00", 40, None),
                "hc:a",
            ),
        ] {
            let conn = conn();
            apply(&conn, &sessions(&[first, second])).unwrap();
            assert_eq!(only(&conn).id, kept);
        }
    }

    #[test]
    fn only_more_than_half_of_the_shorter_one_is_a_twin() {
        let database = conn();
        apply(
            &database,
            &sessions(&[
                session("a", "18:00", 60, None),
                session("b", "18:50", 20, None),
            ]),
        )
        .unwrap();
        assert_eq!(ids(&database), ["hc:a", "hc:b"]);
        let database = conn();
        apply(
            &database,
            &sessions(&[
                session("a", "18:00", 60, None),
                session("b", "18:49", 20, None),
            ]),
        )
        .unwrap();
        assert_eq!(ids(&database), ["hc:a"]);
    }

    #[test]
    fn back_to_back_sessions_stay_separate() {
        let conn = conn();
        let read = sessions(&[
            session("a", "18:00", 30, None),
            session("b", "18:30", 30, None),
        ]);
        assert_eq!(apply(&conn, &read).unwrap(), changes(0, 2));
        unchanged(&conn, &read);
    }

    #[test]
    fn the_order_of_the_read_does_not_matter() {
        let read = [
            session("a", "18:00", 40, None),
            session("b", "18:20", 40, Some(5.0)),
            session("c", "18:40", 40, None),
            session("d", "18:00", 40, Some(7.0)),
            session("d", "09:00", 40, Some(7.0)),
        ];
        let result = |order: &[HealthWorkout]| {
            let conn = conn();
            apply(&conn, &sessions(order)).unwrap();
            let mut found: Vec<_> = list(&conn)
                .workouts
                .into_iter()
                .map(|w| (w.id, w.start_time, w.active_kcal))
                .collect();
            found.sort();
            unchanged(&conn, &sessions(order));
            found
        };
        let expected = result(&read);
        let mut order = read.to_vec();
        for _ in 0..read.len() {
            order.rotate_left(1);
            assert_eq!(result(&order), expected);
            order.reverse();
            assert_eq!(result(&order), expected);
            order.reverse();
        }
    }

    #[test]
    fn a_twin_of_a_deleted_workout_stays_away() {
        let conn = conn();
        apply(&conn, &sessions(&[session("a", "18:00", 40, None)])).unwrap();
        delete_workout(&conn, "hc:a".into()).unwrap();
        unchanged(&conn, &sessions(&[session("b", "18:01", 40, Some(9.0))]));
        unchanged(
            &conn,
            &sessions(&[
                session("a", "18:00", 40, None),
                session("b", "18:01", 40, Some(9.0)),
            ]),
        );
        assert!(ids(&conn).is_empty());
    }

    #[test]
    fn a_twin_of_a_manual_workout_is_not_added() {
        let conn = conn();
        let id = save_workout(&conn, own("18:00", 45)).unwrap();
        unchanged(&conn, &sessions(&[session("a", "18:05", 40, Some(9.0))]));
        assert_eq!(only(&conn).id, id);
        assert_eq!(only(&conn).active_kcal, None);
    }

    #[test]
    fn a_deleted_manual_workout_does_not_block_an_import() {
        let conn = conn();
        let id = save_workout(&conn, own("18:00", 45)).unwrap();
        delete_workout(&conn, id).unwrap();
        let read = sessions(&[session("a", "18:05", 40, Some(9.0))]);
        assert_eq!(apply(&conn, &read).unwrap(), changes(0, 1));
        assert_eq!(only(&conn).id, "hc:a");
    }

    #[test]
    fn an_edited_workout_keeps_twins_away_at_its_old_time_too() {
        let conn = conn();
        apply(&conn, &sessions(&[session("a", "18:00", 40, None)])).unwrap();
        let input = WorkoutInput {
            id: Some("hc:a".into()),
            ..own("20:00", 40)
        };
        save_workout(&conn, input).unwrap();
        unchanged(
            &conn,
            &sessions(&[
                session("a", "18:00", 40, None),
                session("b", "18:00", 40, Some(9.0)),
                session("c", "20:00", 40, Some(9.0)),
            ]),
        );
        assert_eq!(only(&conn).source, Source::Manual);
    }

    #[test]
    fn calories_are_taken_over_from_the_twin() {
        let conn = conn();
        apply(&conn, &sessions(&[session("a", "18:00", 40, None)])).unwrap();
        let both = sessions(&[
            session("a", "18:00", 40, None),
            session("b", "18:01", 40, Some(210.0)),
        ]);
        assert_eq!(apply(&conn, &both).unwrap(), changes(0, 1));
        assert_eq!(
            (only(&conn).id.as_str(), only(&conn).active_kcal),
            ("hc:a", Some(210))
        );
        unchanged(&conn, &both);
    }

    #[test]
    fn calories_reach_a_workout_that_is_no_longer_read() {
        let conn = conn();
        apply(&conn, &sessions(&[session("a", "18:00", 40, None)])).unwrap();
        let twin = sessions(&[session("b", "18:01", 40, Some(210.0))]);
        assert_eq!(apply(&conn, &twin).unwrap(), changes(0, 1));
        assert_eq!(
            (only(&conn).id.as_str(), only(&conn).active_kcal),
            ("hc:a", Some(210))
        );
        unchanged(&conn, &twin);
    }

    #[test]
    fn calories_that_arrive_later_update_the_same_session() {
        let conn = conn();
        apply(&conn, &sessions(&[session("a", "18:00", 40, None)])).unwrap();
        let later = sessions(&[session("a", "18:00", 40, Some(180.0))]);
        assert_eq!(apply(&conn, &later).unwrap(), changes(0, 1));
        assert_eq!(only(&conn).active_kcal, Some(180));
    }

    #[test]
    fn a_session_that_moved_frees_its_old_time_at_once() {
        let conn = conn();
        apply(&conn, &sessions(&[session("a", "18:00", 40, None)])).unwrap();
        let read = sessions(&[
            session("a", "07:00", 40, None),
            session("b", "18:00", 40, None),
        ]);
        assert_eq!(apply(&conn, &read).unwrap(), changes(0, 2));
        unchanged(&conn, &read);
    }

    #[test]
    fn twins_are_found_across_midnight() {
        let conn = conn();
        let late = session("a", "23:40", 60, None);
        let early = HealthWorkout {
            date: "2026-03-02".into(),
            ..session("b", "00:00", 30, None)
        };
        assert_eq!(
            apply(&conn, &sessions(&[late, early])).unwrap(),
            changes(0, 1)
        );
        assert_eq!(only(&conn).id, "hc:a");
    }

    #[test]
    fn sessions_without_a_usable_time_are_never_twins() {
        let conn = conn();
        let read = sessions(&[
            session("a", "", 40, None),
            session("b", "18:00", 0, None),
            session("c", "18:00", 40, None),
        ]);
        assert_eq!(apply(&conn, &read).unwrap(), changes(0, 3));
        unchanged(&conn, &read);
    }

    #[test]
    fn a_bad_record_does_not_stop_the_rest() {
        let conn = conn();
        let bad_date = HealthWorkout {
            date: "yesterday".into(),
            ..session("a", "18:00", 40, None)
        };
        let read = data(
            vec![
                steps("2026-02-31", Some(1), None),
                steps("2026-03-01", Some(2), Some(f64::INFINITY)),
            ],
            vec![
                bad_date,
                session("", "08:00", 40, None),
                session("b", "18:00", 40, Some(-4.0)),
            ],
        );
        assert_eq!(apply(&conn, &read).unwrap(), changes(1, 1));
        assert_eq!(only(&conn).id, "hc:b");
    }

    #[test]
    fn an_unreadable_record_does_not_stop_the_rest() {
        let data: HealthData = serde_json::from_str(
            r#"{
                "days": [{ "date": 3 }, { "date": "2026-03-01", "steps": 5 }],
                "workouts": [{ "id": "a" }, null],
                "sleep": [{ "id": "a", "minutes": "long" }],
                "body": [{ "minute": 1, "weight_kg": "heavy" }]
            }"#,
        )
        .unwrap();
        assert_eq!(data.days.len(), 1);
        assert!(data.workouts.is_empty());
        assert!(data.sleep.is_empty());
        assert!(data.body.is_empty());
    }

    #[test]
    fn partial_data_keeps_older_values() {
        let conn = conn();
        let full = data(
            vec![steps("2026-03-01", Some(8_000), Some(300.0))],
            vec![session("a", "18:00", 40, Some(250.0))],
        );
        apply(&conn, &full).unwrap();
        unchanged(
            &conn,
            &data(
                vec![steps("2026-03-01", None, None)],
                vec![session("a", "18:00", 40, None)],
            ),
        );
        unchanged(&conn, &data(vec![], vec![]));
    }

    #[test]
    fn a_failed_import_writes_nothing() {
        let conn = conn();
        conn.execute_batch("DROP TABLE workouts").unwrap();
        let read = data(
            vec![steps("2026-03-01", Some(1), None)],
            vec![session("a", "18:00", 40, None)],
        );
        assert!(apply(&conn, &read).is_err());
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM activity_days", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 0);
    }

    #[test]
    fn read_errors_are_told_in_plain_words() {
        let text = |code| read_error(code, "raw".into()).to_string();
        assert!(text(Some("permission")).contains("access"));
        assert!(text(Some("rate_limit")).contains("minutes"));
        assert!(text(None).contains("raw"));
    }

    #[test]
    fn parses_a_health_response() {
        let data: HealthData = serde_json::from_str(
            r#"{
                "days": [
                    { "date": "2026-12-21", "steps": 8421, "active_kcal": 312.5 },
                    { "date": "2026-12-22", "steps": 0 }
                ],
                "workouts": [
                    { "id": "a1", "date": "2026-12-21", "start_time": "18:05", "minutes": 42, "exercise_type": 56 }
                ],
                "sleep": [
                    { "id": "s1", "date": "2026-12-22", "start_time": "23:10", "end_time": "06:40", "minutes": 450, "awake_minutes": 12 }
                ],
                "body": [
                    { "minute": 29867000, "date": "2026-12-22", "time": "07:20", "weight_kg": 82.4 },
                    { "minute": 29867000, "date": "2026-12-22", "time": "07:20", "body_fat_percent": 18.5 }
                ]
            }"#,
        )
        .unwrap();
        assert_eq!(data.days[0].steps, Some(8421));
        assert_eq!(data.days[1].steps, Some(0));
        assert_eq!(data.days[1].active_kcal, None);
        assert_eq!(data.workouts[0].active_kcal, None);
        assert_eq!(data.sleep[0].awake_minutes, Some(12));
        assert_eq!(data.sleep[0].deep_minutes, None);

        let conn = conn();
        let first = apply(&conn, &data).unwrap();
        assert_eq!((first.sleep, first.body), (1, 1));
        assert_eq!(apply(&conn, &data).unwrap(), changes(0, 0));
    }

    #[test]
    fn parses_the_status() {
        let status: HealthStatus = serde_json::from_str(
            r#"{ "availability": "update_required", "steps": true, "active_calories": false, "exercise": false, "sleep": true, "weight": true, "body_fat": false }"#,
        )
        .unwrap();
        assert_eq!(status.availability, Availability::UpdateRequired);
        assert!(status.steps);
        assert!(status.sleep);
        assert!(status.weight);
    }
}
