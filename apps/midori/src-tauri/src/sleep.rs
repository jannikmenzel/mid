use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap, HashSet};

use mid_core::error::{msg, AppError, AppResult};
use mid_core::util::new_id;
use mid_core::{records, tr};
use rusqlite::{params, Connection, OptionalExtension, Row};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::activity::{imported_stamp, Source, HEALTH_ID};
use crate::diary::{check_date, check_time, is_time};
use crate::health::{HealthSleep, Span};

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct Phases {
    pub deep_minutes: Option<i64>,
    pub light_minutes: Option<i64>,
    pub rem_minutes: Option<i64>,
    pub awake_minutes: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct SleepInput {
    pub id: Option<String>,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SleepSession {
    pub id: String,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
    pub minutes: i64,
    pub asleep_minutes: i64,
    #[serde(flatten)]
    pub phases: Phases,
    pub source: Source,
    pub imported: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct SleepDay {
    pub date: String,
    pub asleep_minutes: i64,
    #[serde(flatten)]
    pub phases: Phases,
}

#[derive(Debug, Serialize)]
pub struct Sleep {
    pub from: String,
    pub to: String,
    pub days: Vec<SleepDay>,
    pub sessions: Vec<SleepSession>,
}

const DAY: i64 = 1_440;
const COLUMNS: &str = "id, date, start_time, end_time, minutes, deep_minutes, light_minutes, rem_minutes, awake_minutes, source";
const KEPT_WHEN_DELETED: [&str; 5] = ["date", "start_time", "end_time", "minutes", "source"];

impl Phases {
    fn values(self) -> [Option<i64>; 4] {
        [
            self.deep_minutes,
            self.light_minutes,
            self.rem_minutes,
            self.awake_minutes,
        ]
    }

    fn within(self, minutes: i64) -> Self {
        let known = self.values().into_iter().flatten();
        if known.clone().all(|v| (0..=minutes).contains(&v)) && known.sum::<i64>() <= minutes {
            self
        } else {
            Phases::default()
        }
    }

    fn plus(self, other: Phases) -> Self {
        let add = |a: Option<i64>, b: Option<i64>| match (a, b) {
            (None, None) => None,
            _ => Some(a.unwrap_or(0) + b.unwrap_or(0)),
        };
        Phases {
            deep_minutes: add(self.deep_minutes, other.deep_minutes),
            light_minutes: add(self.light_minutes, other.light_minutes),
            rem_minutes: add(self.rem_minutes, other.rem_minutes),
            awake_minutes: add(self.awake_minutes, other.awake_minutes),
        }
    }
}

fn asleep(minutes: i64, phases: Phases) -> i64 {
    minutes - phases.awake_minutes.unwrap_or(0)
}

fn read(r: &Row) -> rusqlite::Result<SleepSession> {
    let id: String = r.get(0)?;
    let minutes = r.get(4)?;
    let phases = Phases {
        deep_minutes: r.get(5)?,
        light_minutes: r.get(6)?,
        rem_minutes: r.get(7)?,
        awake_minutes: r.get(8)?,
    };
    Ok(SleepSession {
        imported: id.starts_with(HEALTH_ID),
        id,
        date: r.get(1)?,
        start_time: r.get(2)?,
        end_time: r.get(3)?,
        minutes,
        asleep_minutes: asleep(minutes, phases),
        phases,
        source: Source::of(r.get::<_, Option<String>>(9)?.as_deref()),
    })
}

fn write(conn: &Connection, session: &SleepSession, stamp: &str) -> AppResult<()> {
    let [deep, light, rem, awake] = session.phases.values();
    conn.execute(
        &format!(
            "INSERT OR REPLACE INTO sleep ({COLUMNS}, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)"
        ),
        params![
            session.id,
            session.date,
            session.start_time,
            session.end_time,
            session.minutes,
            deep,
            light,
            rem,
            awake,
            session.source.key(),
            stamp
        ],
    )?;
    Ok(())
}

pub fn list_sleep(conn: &Connection, from: String, to: String) -> AppResult<Sleep> {
    check_date(&from)?;
    check_date(&to)?;
    let sessions: Vec<SleepSession> = conn
        .prepare(&format!(
            "SELECT {COLUMNS} FROM sleep
             WHERE deleted = 0 AND date BETWEEN ?1 AND ?2 ORDER BY date, end_time, id"
        ))?
        .query_map([&from, &to], read)?
        .collect::<Result<_, _>>()?;
    let mut days: BTreeMap<&str, (i64, Phases)> = BTreeMap::new();
    for session in &sessions {
        let day = days.entry(&session.date).or_default();
        *day = (day.0 + session.asleep_minutes, day.1.plus(session.phases));
    }
    let days = days
        .into_iter()
        .map(|(date, (asleep_minutes, phases))| SleepDay {
            date: date.to_string(),
            asleep_minutes,
            phases,
        })
        .collect();
    Ok(Sleep {
        from,
        to,
        days,
        sessions,
    })
}

fn not_found() -> AppError {
    msg(tr!("Sleep not found", "Schlaf nicht gefunden"))
}

fn minute(time: &str) -> i64 {
    let part = |range| time.get(range).and_then(|t: &str| t.parse().ok());
    part(0..2).unwrap_or(0) * 60 + part(3..5).unwrap_or(0)
}

fn span(conn: &Connection, session: &SleepSession) -> AppResult<Option<Span>> {
    Span::ending(conn, &session.date, &session.end_time, session.minutes)
}

pub fn save_sleep(conn: &Connection, input: SleepInput) -> AppResult<String> {
    check_date(&input.date)?;
    check_time(&input.start_time)?;
    check_time(&input.end_time)?;
    let minutes = (minute(&input.end_time) - minute(&input.start_time)).rem_euclid(DAY);
    if minutes == 0 {
        return Err(msg(tr!(
            "Start and end are the same",
            "Beginn und Ende sind gleich"
        )));
    }
    let old = input
        .id
        .as_ref()
        .map(|id| {
            conn.query_row(
                &format!("SELECT {COLUMNS}, updated_at FROM sleep WHERE id = ?1 AND deleted = 0"),
                [id],
                |r| Ok((read(r)?, r.get::<_, String>(10)?)),
            )
            .optional()?
            .ok_or_else(not_found)
        })
        .transpose()?;
    let kept = old
        .as_ref()
        .map(|(old, _)| old)
        .filter(|old| old.start_time == input.start_time && old.end_time == input.end_time);
    if let Some(old) = kept.filter(|old| old.date == input.date) {
        return Ok(old.id.clone());
    }
    let minutes = kept.map_or(minutes, |old| old.minutes);
    let phases = kept.map(|old| old.phases).unwrap_or_default();
    let id = old.as_ref().map_or_else(new_id, |(old, _)| old.id.clone());
    let session = SleepSession {
        imported: id.starts_with(HEALTH_ID),
        id,
        date: input.date,
        start_time: input.start_time,
        end_time: input.end_time,
        minutes,
        asleep_minutes: asleep(minutes, phases),
        phases,
        source: Source::Manual,
    };
    let own = span(conn, &session)?;
    let others: Vec<SleepSession> = conn
        .prepare(&format!(
            "SELECT {COLUMNS} FROM sleep WHERE deleted = 0 AND id <> ?1
             AND date BETWEEN date(?2, '-1 day') AND date(?2, '+1 day')"
        ))?
        .query_map([&session.id, &session.date], read)?
        .collect::<Result<_, _>>()?;
    for other in &others {
        if let (Some(own), Some(other)) = (own, span(conn, other)?) {
            if own.overlaps(other) {
                return Err(msg(tr!(
                    "There is already sleep at this time",
                    "Für diese Zeit ist schon Schlaf eingetragen"
                )));
            }
        }
    }
    let previous = old.as_ref().map(|(_, previous)| previous.as_str());
    write(conn, &session, &records::stamp(previous))?;
    Ok(session.id)
}

pub fn delete_sleep(conn: &Connection, id: String) -> AppResult<()> {
    if records::tombstone(conn, "sleep", &id, &KEPT_WHEN_DELETED)? {
        Ok(())
    } else {
        Err(not_found())
    }
}

struct Stored {
    session: SleepSession,
    span: Option<Span>,
    open: bool,
    updated_at: String,
}

fn stored(conn: &Connection) -> AppResult<HashMap<String, Stored>> {
    let rows = conn
        .prepare(&format!(
            "SELECT {COLUMNS}, deleted, updated_at FROM sleep
             WHERE deleted = 0 OR instr(id, ?1) = 1"
        ))?
        .query_map([HEALTH_ID], |r| {
            Ok((read(r)?, r.get::<_, bool>(10)?, r.get::<_, String>(11)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut found = HashMap::new();
    for (session, deleted, updated_at) in rows {
        let row = Stored {
            span: span(conn, &session)?,
            open: !deleted && session.imported && session.source == Source::HealthConnect,
            session,
            updated_at,
        };
        found.insert(row.session.id.clone(), row);
    }
    Ok(found)
}

fn sessions(conn: &Connection, sleep: &[HealthSleep]) -> AppResult<Vec<(SleepSession, Span)>> {
    let mut found = Vec::new();
    for read in sleep {
        let usable = !read.id.is_empty()
            && check_date(&read.date).is_ok()
            && is_time(&read.start_time)
            && is_time(&read.end_time)
            && (1..=DAY).contains(&read.minutes);
        if !usable {
            continue;
        }
        let phases = Phases {
            deep_minutes: read.deep_minutes,
            light_minutes: read.light_minutes,
            rem_minutes: read.rem_minutes,
            awake_minutes: read.awake_minutes,
        }
        .within(read.minutes);
        let session = SleepSession {
            id: format!("{HEALTH_ID}{}", read.id),
            date: read.date.clone(),
            start_time: read.start_time.clone(),
            end_time: read.end_time.clone(),
            minutes: read.minutes,
            asleep_minutes: asleep(read.minutes, phases),
            phases,
            source: Source::HealthConnect,
            imported: true,
        };
        if let Some(span) = span(conn, &session)? {
            found.push((session, span));
        }
    }
    found.sort_by_cached_key(|(s, _)| {
        (
            s.phases == Phases::default(),
            Reverse(s.minutes),
            s.id.clone(),
            s.date.clone(),
            s.end_time.clone(),
        )
    });
    let mut seen = HashSet::new();
    found.retain(|(s, _)| seen.insert(s.id.clone()));
    Ok(found)
}

pub fn import_sleep(conn: &Connection, sleep: &[HealthSleep]) -> AppResult<usize> {
    let sessions = sessions(conn, sleep)?;
    let stored = stored(conn)?;
    let read: HashSet<&str> = sessions.iter().map(|(s, _)| s.id.as_str()).collect();
    let (known, fresh): (Vec<_>, Vec<_>) = sessions
        .iter()
        .partition(|(s, _)| stored.contains_key(&s.id));
    let (mut stale, kept): (Vec<&Stored>, Vec<&Stored>) = stored
        .values()
        .partition(|row| row.open && !read.contains(row.session.id.as_str()));
    let mut taken: Vec<Span> = known.iter().map(|(_, span)| *span).collect();
    taken.extend(
        kept.iter()
            .filter(|row| !row.open)
            .filter_map(|row| row.span),
    );

    let mut changed = 0;
    let mut accepted = Vec::new();
    for (session, span) in known {
        let row = &stored[&session.id];
        if !row.open {
            continue;
        }
        let mut session = session.clone();
        if session.phases == Phases::default() && session.minutes == row.session.minutes {
            session.phases = row.session.phases;
            session.asleep_minutes = row.session.asleep_minutes;
        }
        accepted.push(*span);
        if session != row.session {
            let stamp = imported_stamp(conn, &session.date, Some(&row.updated_at))?;
            write(conn, &session, &stamp)?;
            changed += 1;
        }
    }
    for (session, span) in fresh {
        if taken.iter().any(|other| span.twin(*other)) {
            continue;
        }
        taken.push(*span);
        accepted.push(*span);
        write(conn, session, &imported_stamp(conn, &session.date, None)?)?;
        changed += 1;
    }
    stale.retain(|row| {
        row.span
            .is_some_and(|span| accepted.iter().any(|other| span.twin(*other)))
    });
    for row in stale {
        records::tombstone(conn, "sleep", &row.session.id, &["date"])?;
        changed += 1;
    }
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mid_core::sync::fingerprint;

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn own(date: &str, start_time: &str, end_time: &str) -> SleepInput {
        SleepInput {
            id: None,
            date: date.into(),
            start_time: start_time.into(),
            end_time: end_time.into(),
        }
    }

    fn night(id: &str, start_time: &str, end_time: &str) -> HealthSleep {
        HealthSleep {
            id: id.into(),
            date: "2026-03-02".into(),
            start_time: start_time.into(),
            end_time: end_time.into(),
            minutes: (minute(end_time) - minute(start_time)).rem_euclid(DAY),
            deep_minutes: None,
            light_minutes: None,
            rem_minutes: None,
            awake_minutes: None,
        }
    }

    fn staged(id: &str, start_time: &str, end_time: &str) -> HealthSleep {
        HealthSleep {
            deep_minutes: Some(90),
            light_minutes: Some(200),
            rem_minutes: Some(100),
            awake_minutes: Some(20),
            ..night(id, start_time, end_time)
        }
    }

    fn list(conn: &Connection) -> Sleep {
        list_sleep(conn, "2026-02-01".into(), "2026-04-30".into()).unwrap()
    }

    fn ids(conn: &Connection) -> Vec<String> {
        let mut ids: Vec<String> = list(conn).sessions.into_iter().map(|s| s.id).collect();
        ids.sort();
        ids
    }

    fn unchanged(conn: &Connection, sleep: &[HealthSleep]) {
        let before = fingerprint(conn).unwrap();
        assert_eq!(import_sleep(conn, sleep).unwrap(), 0);
        assert_eq!(fingerprint(conn).unwrap(), before);
    }

    #[test]
    fn a_night_counts_for_the_day_of_waking_up() {
        let conn = conn();
        save_sleep(&conn, own("2026-03-02", "23:15", "06:45")).unwrap();
        save_sleep(&conn, own("2026-03-02", "13:00", "13:30")).unwrap();
        let sleep = list(&conn);
        assert_eq!(sleep.sessions.len(), 2);
        assert_eq!(sleep.sessions[0].minutes, 450);
        assert_eq!(
            sleep.days,
            [SleepDay {
                date: "2026-03-02".into(),
                asleep_minutes: 480,
                phases: Phases::default()
            }]
        );
    }

    #[test]
    fn invalid_or_overlapping_sleep_is_refused() {
        let conn = conn();
        for (date, start, end) in [
            ("2026-02-31", "23:00", "06:00"),
            ("2026-03-02", "24:00", "06:00"),
            ("2026-03-02", "23:00", "6:00"),
            ("2026-03-02", "06:00", "06:00"),
        ] {
            assert!(save_sleep(&conn, own(date, start, end)).is_err());
        }
        save_sleep(&conn, own("2026-03-02", "23:00", "06:00")).unwrap();
        assert!(save_sleep(&conn, own("2026-03-02", "01:00", "05:00")).is_err());
        assert!(save_sleep(&conn, own("2026-03-01", "22:00", "23:59")).is_err());
        save_sleep(&conn, own("2026-03-02", "06:00", "07:00")).unwrap();
        save_sleep(&conn, own("2026-03-03", "23:00", "06:00")).unwrap();
        assert_eq!(list(&conn).sessions.len(), 3);
    }

    #[test]
    fn time_awake_is_not_sleep() {
        let conn = conn();
        import_sleep(&conn, &[staged("a", "23:00", "06:00")]).unwrap();
        let sleep = list(&conn);
        assert_eq!(sleep.sessions[0].minutes, 420);
        assert_eq!(sleep.days[0].asleep_minutes, 400);
        assert_eq!(sleep.days[0].phases.deep_minutes, Some(90));
        save_sleep(&conn, own("2026-03-02", "13:00", "13:30")).unwrap();
        let day = &list(&conn).days[0];
        assert_eq!(day.asleep_minutes, 430);
        assert_eq!(day.phases.awake_minutes, Some(20));
    }

    #[test]
    fn phases_longer_than_the_sleep_are_dropped() {
        let conn = conn();
        let broken = HealthSleep {
            light_minutes: Some(400),
            ..staged("a", "23:00", "06:00")
        };
        import_sleep(&conn, &[broken]).unwrap();
        assert_eq!(list(&conn).sessions[0].phases, Phases::default());
        assert_eq!(list(&conn).sessions[0].asleep_minutes, 420);
    }

    #[test]
    fn importing_twice_changes_nothing() {
        let conn = conn();
        let read = [staged("a", "23:00", "06:00"), night("b", "13:00", "13:20")];
        assert_eq!(import_sleep(&conn, &read).unwrap(), 2);
        unchanged(&conn, &read);
        unchanged(&conn, &[]);
        unchanged(
            &conn,
            &[night("a", "23:00", "06:00"), night("b", "13:00", "13:20")],
        );
    }

    #[test]
    fn the_same_night_from_two_apps_counts_once() {
        let conn = conn();
        let read = [night("a", "22:50", "06:10"), staged("b", "23:00", "06:00")];
        assert_eq!(import_sleep(&conn, &read).unwrap(), 1);
        assert_eq!(ids(&conn), ["hc:b"]);
        unchanged(&conn, &read);
        unchanged(&conn, &[read[1].clone(), read[0].clone()]);
    }

    #[test]
    fn a_night_that_grows_updates_its_entry() {
        let conn = conn();
        import_sleep(&conn, &[night("a", "23:00", "03:00")]).unwrap();
        let read = [staged("a", "23:00", "06:00")];
        assert_eq!(import_sleep(&conn, &read).unwrap(), 1);
        assert_eq!(list(&conn).days[0].asleep_minutes, 400);
        unchanged(&conn, &read);
    }

    #[test]
    fn a_night_written_again_under_a_new_id_replaces_its_parts() {
        let conn = conn();
        import_sleep(
            &conn,
            &[night("a", "23:00", "02:00"), night("b", "02:30", "05:00")],
        )
        .unwrap();
        let read = [staged("c", "23:00", "06:00")];
        assert_eq!(import_sleep(&conn, &read).unwrap(), 3);
        assert_eq!(ids(&conn), ["hc:c"]);
        unchanged(&conn, &read);
        import_sleep(&conn, &[night("d", "23:00", "07:00")]).unwrap();
        assert_eq!(ids(&conn), ["hc:d"]);
    }

    #[test]
    fn an_entry_that_grows_over_an_old_part_replaces_it() {
        let conn = conn();
        import_sleep(
            &conn,
            &[night("a", "23:00", "02:00"), night("b", "02:30", "05:00")],
        )
        .unwrap();
        let read = [night("a", "23:00", "06:00")];
        assert_eq!(import_sleep(&conn, &read).unwrap(), 2);
        assert_eq!(ids(&conn), ["hc:a"]);
        unchanged(&conn, &read);
    }

    #[test]
    fn own_changes_win_over_the_import() {
        let conn = conn();
        let read = [staged("a", "23:00", "06:00")];
        import_sleep(&conn, &read).unwrap();
        let same = SleepInput {
            id: Some("hc:a".into()),
            ..own("2026-03-02", "23:00", "06:00")
        };
        save_sleep(&conn, same.clone()).unwrap();
        assert_eq!(list(&conn).sessions[0].source, Source::HealthConnect);
        let edited = SleepInput {
            start_time: "23:30".into(),
            ..same
        };
        save_sleep(&conn, edited).unwrap();
        let session = list(&conn).sessions.remove(0);
        assert_eq!((session.source, session.imported), (Source::Manual, true));
        assert_eq!((session.minutes, session.phases), (390, Phases::default()));
        unchanged(&conn, &read);
        unchanged(&conn, &[read[0].clone(), night("b", "23:05", "06:00")]);
    }

    #[test]
    fn deleted_and_manual_nights_keep_imports_away() {
        let conn = conn();
        import_sleep(&conn, &[night("a", "23:00", "06:00")]).unwrap();
        delete_sleep(&conn, "hc:a".into()).unwrap();
        unchanged(&conn, &[night("a", "23:00", "06:00")]);
        unchanged(&conn, &[night("b", "23:10", "06:00")]);
        assert!(delete_sleep(&conn, "hc:a".into()).is_err());
        let id = save_sleep(&conn, own("2026-03-02", "23:00", "06:00")).unwrap();
        unchanged(&conn, &[night("c", "23:10", "06:00")]);
        assert_eq!(ids(&conn), [id]);
    }

    #[test]
    fn unusable_sessions_are_left_out() {
        let conn = conn();
        let read = [
            night("", "23:00", "06:00"),
            night("a", "", "06:00"),
            HealthSleep {
                date: "yesterday".into(),
                ..night("b", "23:00", "06:00")
            },
            HealthSleep {
                minutes: 2_000,
                ..night("c", "23:00", "06:00")
            },
        ];
        unchanged(&conn, &read);
    }
}
