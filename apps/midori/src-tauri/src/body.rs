use std::collections::BTreeMap;

use mid_core::error::{msg, AppError, AppResult};
use mid_core::util::{iso, new_id, parse_date};
use mid_core::{records, tr};
use rusqlite::{params, Connection, OptionalExtension, Row};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::diary::{check_date, check_time};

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

#[derive(Debug, PartialEq, Serialize)]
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
const COLUMNS: &str = "date, time, weight_g, body_fat_permille, muscle_g, waist_mm, hip_mm, chest_mm, arm_mm, thigh_mm";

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
    Ok(Measurement {
        id: r.get(0)?,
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
                |r| Ok((read(r)?, r.get::<_, String>(11)?)),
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
    conn.execute(
        &format!(
            "INSERT OR REPLACE INTO measurements (id, {COLUMNS}, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)"
        ),
        params![
            id,
            input.date,
            input.time,
            input.weight_g,
            input.body_fat_permille,
            input.muscle_g,
            input.waist_mm,
            input.hip_mm,
            input.chest_mm,
            input.arm_mm,
            input.thigh_mm,
            stamp
        ],
    )?;
    Ok(id)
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
