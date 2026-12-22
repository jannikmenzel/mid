use std::collections::{BTreeMap, HashMap};

use mid_core::error::{msg, AppError, AppResult};
use mid_core::util::{iso, new_id, parse_date};
use mid_core::{records, tr};
use rusqlite::{params, Connection, OptionalExtension, Row};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::activity::{imported_stamp, Source, HEALTH_ID};
use crate::diary::{check_date, check_time, is_time};
use crate::health::HealthBody;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct MeasurementInput {
    pub id: Option<String>,
    pub date: String,
    pub time: Option<String>,
    pub weight_g: Option<i64>,
    pub body_fat_permille: Option<i64>,
    pub muscle_g: Option<i64>,
    pub waist_mm: Option<i64>,
    pub hip_mm: Option<i64>,
    pub chest_mm: Option<i64>,
    pub arm_mm: Option<i64>,
    pub thigh_mm: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Measurement {
    pub id: String,
    pub date: String,
    pub time: Option<String>,
    pub weight_g: Option<i64>,
    pub body_fat_permille: Option<i64>,
    pub muscle_g: Option<i64>,
    pub waist_mm: Option<i64>,
    pub hip_mm: Option<i64>,
    pub chest_mm: Option<i64>,
    pub arm_mm: Option<i64>,
    pub thigh_mm: Option<i64>,
    pub source: Source,
    pub imported: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct TrendPoint {
    pub date: String,
    pub weight_g: i64,
}

const LIMITS: [(i64, i64); 8] = [
    (1_000, 500_000),
    (10, 750),
    (1_000, 200_000),
    (100, 3_000),
    (100, 3_000),
    (100, 3_000),
    (100, 3_000),
    (100, 3_000),
];
const WINDOW_DAYS: usize = 7;
const COLUMNS: &str = "date, time, weight_g, body_fat_permille, muscle_g, waist_mm, hip_mm, chest_mm, arm_mm, thigh_mm, source";

impl MeasurementInput {
    fn values(&self) -> [Option<i64>; 8] {
        [
            self.weight_g,
            self.body_fat_permille,
            self.muscle_g,
            self.waist_mm,
            self.hip_mm,
            self.chest_mm,
            self.arm_mm,
            self.thigh_mm,
        ]
    }

    fn check(&self) -> AppResult<()> {
        check_date(&self.date)?;
        if let Some(time) = &self.time {
            check_time(time)?;
        }
        let values = self.values();
        if values.iter().all(Option::is_none) {
            return Err(msg(tr!(
                "Enter at least one value",
                "Gib mindestens einen Wert ein"
            )));
        }
        let outside = values
            .iter()
            .zip(LIMITS)
            .any(|(value, (min, max))| value.is_some_and(|v| !(min..=max).contains(&v)));
        if outside {
            return Err(msg(tr!(
                "A value is out of range",
                "Ein Wert liegt außerhalb des Bereichs"
            )));
        }
        Ok(())
    }
}

fn not_found() -> AppError {
    msg(tr!("Measurement not found", "Messung nicht gefunden"))
}

fn read(r: &Row) -> rusqlite::Result<Measurement> {
    let id: String = r.get(0)?;
    Ok(Measurement {
        imported: id.starts_with(HEALTH_ID),
        id,
        date: r.get(1)?,
        time: r.get(2)?,
        weight_g: r.get(3)?,
        body_fat_permille: r.get(4)?,
        muscle_g: r.get(5)?,
        waist_mm: r.get(6)?,
        hip_mm: r.get(7)?,
        chest_mm: r.get(8)?,
        arm_mm: r.get(9)?,
        thigh_mm: r.get(10)?,
        source: Source::of(r.get::<_, Option<String>>(11)?.as_deref()),
    })
}

pub fn list_measurements(
    conn: &Connection,
    from: String,
    to: String,
) -> AppResult<Vec<Measurement>> {
    check_date(&from)?;
    check_date(&to)?;
    let list = conn
        .prepare(&format!(
            "SELECT id, {COLUMNS} FROM measurements
             WHERE deleted = 0 AND date BETWEEN ?1 AND ?2 ORDER BY date, time, rowid"
        ))?
        .query_map([&from, &to], read)?
        .collect::<Result<_, _>>()?;
    Ok(list)
}

pub fn save_measurement(conn: &Connection, input: MeasurementInput) -> AppResult<String> {
    input.check()?;
    let existing = match &input.id {
        Some(id) => Some(
            conn.query_row(
                &format!(
                    "SELECT id, {COLUMNS}, updated_at FROM measurements WHERE id = ?1 AND deleted = 0"
                ),
                [id],
                |r| Ok((read(r)?, r.get::<_, String>(12)?)),
            )
            .optional()?
            .ok_or_else(not_found)?,
        ),
        None => None,
    };
    let (id, stamp) = match existing {
        Some((old, previous)) => {
            let unchanged = old.date == input.date
                && old.time == input.time
                && [
                    old.weight_g,
                    old.body_fat_permille,
                    old.muscle_g,
                    old.waist_mm,
                    old.hip_mm,
                    old.chest_mm,
                    old.arm_mm,
                    old.thigh_mm,
                ] == input.values();
            if unchanged {
                return Ok(old.id);
            }
            (old.id, records::stamp(Some(&previous)))
        }
        None => (new_id(), records::stamp(None)),
    };
    let measurement = Measurement {
        imported: id.starts_with(HEALTH_ID),
        id,
        date: input.date,
        time: input.time,
        weight_g: input.weight_g,
        body_fat_permille: input.body_fat_permille,
        muscle_g: input.muscle_g,
        waist_mm: input.waist_mm,
        hip_mm: input.hip_mm,
        chest_mm: input.chest_mm,
        arm_mm: input.arm_mm,
        thigh_mm: input.thigh_mm,
        source: Source::Manual,
    };
    write(conn, &measurement, &stamp)?;
    Ok(measurement.id)
}

fn write(conn: &Connection, m: &Measurement, stamp: &str) -> AppResult<()> {
    conn.execute(
        &format!(
            "INSERT OR REPLACE INTO measurements (id, {COLUMNS}, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)"
        ),
        params![
            m.id,
            m.date,
            m.time,
            m.weight_g,
            m.body_fat_permille,
            m.muscle_g,
            m.waist_mm,
            m.hip_mm,
            m.chest_mm,
            m.arm_mm,
            m.thigh_mm,
            m.source.key(),
            stamp
        ],
    )?;
    Ok(())
}

fn scaled(value: Option<f64>, factor: f64, (min, max): (i64, i64)) -> Option<i64> {
    value
        .map(|v| (v * factor).round() as i64)
        .filter(|v| (min..=max).contains(v))
}

fn readings(body: &[HealthBody]) -> Vec<Measurement> {
    let mut found: BTreeMap<i64, Measurement> = BTreeMap::new();
    for read in body {
        let weight_g = scaled(read.weight_kg, 1000.0, LIMITS[0]);
        let body_fat_permille = scaled(read.body_fat_percent, 10.0, LIMITS[1]);
        let usable = check_date(&read.date).is_ok()
            && is_time(&read.time)
            && (weight_g.is_some() || body_fat_permille.is_some());
        if !usable {
            continue;
        }
        let row = found.entry(read.minute).or_insert_with(|| Measurement {
            id: format!("{HEALTH_ID}{}", read.minute),
            date: read.date.clone(),
            time: Some(read.time.clone()),
            weight_g: None,
            body_fat_permille: None,
            muscle_g: None,
            waist_mm: None,
            hip_mm: None,
            chest_mm: None,
            arm_mm: None,
            thigh_mm: None,
            source: Source::HealthConnect,
            imported: true,
        });
        row.weight_g = row.weight_g.max(weight_g);
        row.body_fat_permille = row.body_fat_permille.max(body_fat_permille);
    }
    found.into_values().collect()
}

fn entered_by_hand(conn: &Connection, new: &Measurement) -> AppResult<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM measurements
         WHERE deleted = 0 AND date = ?1 AND instr(id, ?2) <> 1
         AND (?3 IS NULL OR weight_g = ?3) AND (?4 IS NULL OR body_fat_permille = ?4))",
        params![new.date, HEALTH_ID, new.weight_g, new.body_fat_permille],
        |r| r.get(0),
    )?)
}

pub fn import_body(conn: &Connection, body: &[HealthBody]) -> AppResult<usize> {
    let stored: HashMap<String, (Measurement, bool, String)> = conn
        .prepare(&format!(
            "SELECT id, {COLUMNS}, deleted, updated_at FROM measurements WHERE instr(id, ?1) = 1"
        ))?
        .query_map([HEALTH_ID], |r| {
            let row = read(r)?;
            Ok((row.id.clone(), (row, r.get(12)?, r.get(13)?)))
        })?
        .collect::<Result<_, _>>()?;
    let mut changed = 0;
    for new in readings(body) {
        let (new, previous) = match stored.get(&new.id) {
            Some((old, deleted, _)) if *deleted || old.source != Source::HealthConnect => continue,
            Some((old, _, previous)) => {
                let merged = Measurement {
                    weight_g: new.weight_g.or(old.weight_g),
                    body_fat_permille: new.body_fat_permille.or(old.body_fat_permille),
                    ..old.clone()
                };
                if merged == *old {
                    continue;
                }
                (merged, Some(previous.as_str()))
            }
            None if entered_by_hand(conn, &new)? => continue,
            None => (new, None),
        };
        write(conn, &new, &imported_stamp(conn, &new.date, previous)?)?;
        changed += 1;
    }
    Ok(changed)
}

pub fn delete_measurement(conn: &Connection, id: String) -> AppResult<()> {
    if records::tombstone(conn, "measurements", &id, &[])? {
        Ok(())
    } else {
        Err(not_found())
    }
}

pub fn weight_trend(conn: &Connection, from: String, to: String) -> AppResult<Vec<TrendPoint>> {
    check_date(&from)?;
    check_date(&to)?;
    let mut daily = BTreeMap::new();
    let mut statement = conn.prepare(
        "SELECT date, AVG(weight_g) FROM measurements
         WHERE deleted = 0 AND weight_g IS NOT NULL GROUP BY date",
    )?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        if let Some(date) = parse_date(&row.get::<_, String>(0)?) {
            daily.insert(date, row.get::<_, f64>(1)?);
        }
    }
    let (Some(from), Some(to)) = (parse_date(&from), parse_date(&to)) else {
        return Ok(Vec::new());
    };
    let (Some((&first, _)), Some((&last, _))) = (daily.first_key_value(), daily.last_key_value())
    else {
        return Ok(Vec::new());
    };
    let end = std::iter::successors(Some(last), |d| d.succ_opt())
        .take(WINDOW_DAYS)
        .last()
        .map_or(to, |d| d.min(to));
    let points = std::iter::successors(Some(from.max(first)), |d| d.succ_opt())
        .take_while(|day| *day <= end)
        .filter_map(|day| {
            let start = std::iter::successors(Some(day), |d| d.pred_opt())
                .take(WINDOW_DAYS)
                .last()?;
            let (sum, count) = daily
                .range(start..=day)
                .fold((0.0, 0), |(sum, count), (_, v)| (sum + v, count + 1));
            (count > 0).then(|| TrendPoint {
                date: iso(day),
                weight_g: (sum / f64::from(count)).round() as i64,
            })
        })
        .collect();
    Ok(points)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn weigh(conn: &Connection, date: &str, weight_g: i64) -> String {
        let input = MeasurementInput {
            date: date.into(),
            weight_g: Some(weight_g),
            ..Default::default()
        };
        save_measurement(conn, input).unwrap()
    }

    fn trend(conn: &Connection, from: &str, to: &str) -> Vec<(String, i64)> {
        weight_trend(conn, from.into(), to.into())
            .unwrap()
            .into_iter()
            .map(|p| (p.date[8..].to_string(), p.weight_g))
            .collect()
    }

    fn all(conn: &Connection) -> Vec<Measurement> {
        list_measurements(conn, "2026-01-01".into(), "2026-12-31".into()).unwrap()
    }

    #[test]
    fn the_trend_skips_gaps() {
        let conn = conn();
        weigh(&conn, "2026-03-03", 80_000);
        weigh(&conn, "2026-03-07", 82_000);
        let waist = MeasurementInput {
            date: "2026-03-20".into(),
            waist_mm: Some(850),
            ..Default::default()
        };
        save_measurement(&conn, waist).unwrap();
        let got = trend(&conn, "2026-03-01", "2026-03-25");
        let want: Vec<(String, i64)> = [
            ("03", 80_000),
            ("04", 80_000),
            ("05", 80_000),
            ("06", 80_000),
            ("07", 81_000),
            ("08", 81_000),
            ("09", 81_000),
            ("10", 82_000),
            ("11", 82_000),
            ("12", 82_000),
            ("13", 82_000),
        ]
        .map(|(d, w)| (d.to_string(), w))
        .to_vec();
        assert_eq!(got, want);
        assert!(trend(&conn, "2026-04-01", "2026-04-30").is_empty());
        assert!(trend(&conn, "2026-02-01", "2026-03-02").is_empty());
    }

    #[test]
    fn several_values_a_day_count_as_their_average_first() {
        let conn = conn();
        for weight in [80_000, 82_000, 84_000] {
            weigh(&conn, "2026-03-01", weight);
        }
        weigh(&conn, "2026-03-02", 90_000);
        assert_eq!(
            trend(&conn, "2026-03-01", "2026-03-02"),
            [("01".to_string(), 82_000), ("02".to_string(), 86_000)]
        );
    }

    #[test]
    fn the_trend_window_reaches_before_the_range() {
        let conn = conn();
        weigh(&conn, "2026-02-27", 70_000);
        weigh(&conn, "2026-03-02", 72_000);
        assert_eq!(
            trend(&conn, "2026-03-02", "2026-03-02"),
            [("02".to_string(), 71_000)]
        );
        assert!(trend(&conn, "2026-03-02", "2026-03-01").is_empty());
        assert_eq!(trend(&conn, "0001-01-01", "9999-12-31").len(), 10);
    }

    #[test]
    fn a_measurement_is_saved_changed_and_deleted() {
        let conn = conn();
        let late = MeasurementInput {
            date: "2026-03-02".into(),
            time: Some("20:00".into()),
            body_fat_permille: Some(185),
            ..Default::default()
        };
        let late_id = save_measurement(&conn, late.clone()).unwrap();
        weigh(&conn, "2026-03-03", 80_000);
        let early = MeasurementInput {
            time: Some("07:00".into()),
            ..late.clone()
        };
        save_measurement(&conn, early).unwrap();
        let listed: Vec<(String, Option<String>)> =
            all(&conn).into_iter().map(|m| (m.date, m.time)).collect();
        assert_eq!(
            listed,
            [
                ("2026-03-02".into(), Some("07:00".into())),
                ("2026-03-02".into(), Some("20:00".into())),
                ("2026-03-03".into(), None),
            ]
        );
        assert_eq!(
            list_measurements(&conn, "2026-03-03".into(), "2026-03-03".into())
                .unwrap()
                .len(),
            1
        );

        let stamp = |conn: &Connection| -> String {
            conn.query_row(
                "SELECT updated_at FROM measurements WHERE id = ?1",
                [&late_id],
                |r| r.get(0),
            )
            .unwrap()
        };
        let first = stamp(&conn);
        let same = MeasurementInput {
            id: Some(late_id.clone()),
            ..late.clone()
        };
        save_measurement(&conn, same.clone()).unwrap();
        assert_eq!(stamp(&conn), first);
        let changed = MeasurementInput {
            body_fat_permille: Some(190),
            ..same.clone()
        };
        assert_eq!(save_measurement(&conn, changed).unwrap(), late_id);
        assert!(stamp(&conn) > first);
        assert_eq!(all(&conn)[1].body_fat_permille, Some(190));

        delete_measurement(&conn, late_id.clone()).unwrap();
        assert_eq!(all(&conn).len(), 2);
        assert!(delete_measurement(&conn, late_id).is_err());
        assert!(save_measurement(&conn, same).is_err());
    }

    fn reading(minute: i64, weight_kg: Option<f64>, body_fat_percent: Option<f64>) -> HealthBody {
        HealthBody {
            minute,
            date: "2026-03-01".into(),
            time: "07:30".into(),
            weight_kg,
            body_fat_percent,
        }
    }

    #[test]
    fn weight_and_body_fat_of_one_minute_become_one_measurement() {
        let conn = conn();
        let weight = reading(1, Some(82.400001), None);
        let fat = reading(1, None, Some(18.46));
        assert_eq!(
            import_body(&conn, std::slice::from_ref(&weight)).unwrap(),
            1
        );
        assert_eq!(
            import_body(&conn, &[fat.clone(), weight.clone()]).unwrap(),
            1
        );
        assert_eq!(import_body(&conn, &[weight, fat.clone()]).unwrap(), 0);
        assert_eq!(import_body(&conn, &[fat]).unwrap(), 0);
        let rows = all(&conn);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].weight_g, Some(82_400));
        assert_eq!(rows[0].body_fat_permille, Some(185));
        assert_eq!(rows[0].time.as_deref(), Some("07:30"));
        assert_eq!(rows[0].source, Source::HealthConnect);
        assert!(rows[0].imported);
    }

    #[test]
    fn edited_and_deleted_imports_are_left_alone() {
        let conn = conn();
        let read = [reading(1, Some(82.4), None), reading(2, Some(83.0), None)];
        assert_eq!(import_body(&conn, &read).unwrap(), 2);
        let edited = MeasurementInput {
            id: Some("hc:1".into()),
            date: "2026-03-01".into(),
            weight_g: Some(82_000),
            muscle_g: Some(38_000),
            ..Default::default()
        };
        save_measurement(&conn, edited).unwrap();
        delete_measurement(&conn, "hc:2".into()).unwrap();
        assert_eq!(import_body(&conn, &read).unwrap(), 0);
        let rows = all(&conn);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].weight_g, Some(82_000));
        assert_eq!(rows[0].source, Source::Manual);
        assert!(rows[0].imported);
    }

    #[test]
    fn values_already_entered_by_hand_are_not_added_again() {
        let conn = conn();
        weigh(&conn, "2026-03-01", 82_400);
        assert_eq!(
            import_body(&conn, &[reading(1, Some(82.4), None)]).unwrap(),
            0
        );
        assert_eq!(
            import_body(&conn, &[reading(2, Some(82.9), None)]).unwrap(),
            1
        );
        assert_eq!(
            import_body(&conn, &[reading(3, Some(82.4), Some(18.5))]).unwrap(),
            1
        );
    }

    #[test]
    fn unusable_readings_are_skipped() {
        let conn = conn();
        let bad = [
            reading(1, Some(0.0), None),
            reading(2, None, Some(90.0)),
            reading(3, None, None),
            HealthBody {
                date: "2026-02-30".into(),
                ..reading(4, Some(80.0), None)
            },
            HealthBody {
                time: "7:30".into(),
                ..reading(5, Some(80.0), None)
            },
        ];
        assert_eq!(import_body(&conn, &bad).unwrap(), 0);
        assert!(all(&conn).is_empty());
    }

    #[test]
    fn measurements_are_validated() {
        let conn = conn();
        let base = MeasurementInput {
            date: "2026-03-01".into(),
            ..Default::default()
        };
        let weight = |w| MeasurementInput {
            weight_g: Some(w),
            ..base.clone()
        };
        let bad = [
            base.clone(),
            weight(0),
            weight(-80_000),
            weight(999),
            weight(500_001),
            MeasurementInput {
                date: "2026-02-30".into(),
                ..weight(80_000)
            },
            MeasurementInput {
                time: Some("24:00".into()),
                ..weight(80_000)
            },
            MeasurementInput {
                time: Some("7:00".into()),
                ..weight(80_000)
            },
            MeasurementInput {
                body_fat_permille: Some(751),
                ..base.clone()
            },
            MeasurementInput {
                muscle_g: Some(200_001),
                ..base.clone()
            },
            MeasurementInput {
                waist_mm: Some(99),
                ..base.clone()
            },
            MeasurementInput {
                thigh_mm: Some(3_001),
                ..base.clone()
            },
        ];
        for input in bad {
            assert!(save_measurement(&conn, input.clone()).is_err(), "{input:?}");
        }
        for input in [weight(1_000), weight(500_000)] {
            assert!(save_measurement(&conn, input).is_ok());
        }
        assert!(weight_trend(&conn, "x".into(), "2026-01-01".into()).is_err());
        assert!(list_measurements(&conn, "2026-01-01".into(), "".into()).is_err());
    }
}
