use std::path::Path;

use chrono::{DateTime, NaiveDateTime, SubsecRound, TimeDelta, Utc};
use rusqlite::types::{Value, ValueRef};
use rusqlite::{
    params_from_iter, Connection, OptionalExtension, Row, Transaction, TransactionBehavior,
};

use crate::error::{msg, AppError, AppResult};
use crate::tr;

const STAMP: &str = "%Y-%m-%dT%H:%M:%S%.3fZ";
const MERGE_BACKUPS: usize = 7;

pub fn stamp(previous: Option<&str>) -> String {
    let now = Utc::now().trunc_subsecs(3);
    let next = previous
        .and_then(|p| DateTime::parse_from_rfc3339(p).ok())
        .map(|p| p.with_timezone(&Utc).trunc_subsecs(3) + TimeDelta::milliseconds(1));
    next.map_or(now, |next| next.max(now))
        .format(STAMP)
        .to_string()
}

fn quote(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

struct Column {
    name: String,
    kind: String,
    required: bool,
}

fn schema(conn: &Connection, table: &str) -> AppResult<Vec<Column>> {
    Ok(conn
        .prepare(
            "SELECT name, type, \"notnull\" FROM pragma_table_xinfo(?1)
             WHERE hidden = 0 ORDER BY name",
        )?
        .query_map([table], |r| {
            Ok(Column {
                name: r.get(0)?,
                kind: r.get::<_, String>(1)?.to_ascii_uppercase(),
                required: r.get(2)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

pub fn tombstone(conn: &Connection, table: &str, id: &str, keep: &[&str]) -> AppResult<bool> {
    let columns = schema(conn, table)?;
    let table = quote(table);
    let previous: Option<String> = conn
        .query_row(
            &format!("SELECT updated_at FROM {table} WHERE id = ?1 AND deleted = 0"),
            [id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(previous) = previous else {
        return Ok(false);
    };
    let blanks: String = columns
        .iter()
        .filter(|c| !["id", "updated_at", "deleted"].contains(&c.name.as_str()))
        .filter(|c| !keep.contains(&c.name.as_str()))
        .map(|c| {
            let blank = match (c.required, c.kind.as_str()) {
                (false, _) => "NULL",
                (true, "TEXT") => "''",
                (true, _) => "0",
            };
            format!(", {} = {blank}", quote(&c.name))
        })
        .collect();
    conn.execute(
        &format!("UPDATE {table} SET deleted = 1, updated_at = ?2{blanks} WHERE id = ?1"),
        [id, &stamp(Some(&previous))],
    )?;
    Ok(true)
}

fn damaged() -> AppError {
    msg(tr!(
        "The synced data is damaged",
        "Die synchronisierten Daten sind beschädigt"
    ))
}

fn future() -> AppError {
    msg(tr!(
        "The synced data has changes dated in the future. Check that the clock of this device and of your other devices is set correctly.",
        "Die synchronisierten Daten enthalten Änderungen aus der Zukunft. Prüfe, ob die Uhr auf diesem und auf deinen anderen Geräten richtig geht."
    ))
}

fn is_stamp(value: &str) -> bool {
    NaiveDateTime::parse_from_str(value, STAMP)
        .is_ok_and(|time| time.format(STAMP).to_string() == value)
}

fn has_table(conn: &Connection, table: &str) -> AppResult<bool> {
    Ok(conn.query_row(
        "SELECT COUNT(*) > 0 FROM pragma_table_list
         WHERE schema = 'main' AND type = 'table' AND name = ?1 COLLATE NOCASE",
        [table],
        |r| r.get(0),
    )?)
}

fn values(row: &Row, count: usize) -> AppResult<Vec<Value>> {
    (0..count)
        .map(|i| {
            Ok(match row.get_ref(i)? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(v) => Value::Integer(v),
                ValueRef::Real(v) => Value::Real(v),
                ValueRef::Text(t) => {
                    Value::Text(std::str::from_utf8(t).map_err(|_| damaged())?.to_string())
                }
                ValueRef::Blob(b) => Value::Blob(b.to_vec()),
            })
        })
        .collect()
}

struct Layout {
    schema: Vec<Column>,
    columns: Vec<String>,
    id: usize,
    updated_at: usize,
    deleted: usize,
}

impl Layout {
    fn of(conn: &Connection, table: &str) -> AppResult<Self> {
        let schema = schema(conn, table)?;
        let columns: Vec<String> = schema.iter().map(|c| c.name.clone()).collect();
        let find = |name: &str| {
            columns.iter().position(|c| c == name).ok_or_else(|| {
                msg(tr!(
                    "The table {table} cannot be synced: {name} is missing",
                    "Die Tabelle {table} lässt sich nicht synchronisieren: {name} fehlt"
                ))
            })
        };
        let (id, updated_at, deleted) = (find("id")?, find("updated_at")?, find("deleted")?);
        Ok(Self {
            schema,
            columns,
            id,
            updated_at,
            deleted,
        })
    }

    fn check(&self, row: &[Value]) -> AppResult<()> {
        let fits = self.schema.iter().zip(row).all(|(column, value)| {
            let kind = column.kind.as_str();
            match value {
                Value::Null => !column.required,
                Value::Integer(_) => kind != "TEXT",
                Value::Real(_) => !matches!(kind, "TEXT" | "INTEGER"),
                Value::Text(_) => !matches!(kind, "INTEGER" | "REAL"),
                Value::Blob(_) => !matches!(kind, "TEXT" | "INTEGER" | "REAL"),
            }
        });
        match (&row[self.id], &row[self.updated_at], &row[self.deleted]) {
            (Value::Text(_), Value::Text(updated_at), Value::Integer(0 | 1))
                if fits && is_stamp(updated_at) =>
            {
                Ok(())
            }
            _ => Err(damaged()),
        }
    }

    fn rank<'a>(&self, row: &'a [Value]) -> AppResult<(&'a str, bool, Vec<u8>)> {
        let (Value::Text(updated_at), Value::Integer(deleted)) =
            (&row[self.updated_at], &row[self.deleted])
        else {
            return Err(damaged());
        };
        let mut bytes = Vec::new();
        for value in row {
            let (tag, data) = match value {
                Value::Null => (0, Vec::new()),
                Value::Integer(v) => (1, v.to_be_bytes().to_vec()),
                Value::Real(v) => (2, v.to_bits().to_be_bytes().to_vec()),
                Value::Text(t) => (3, t.as_bytes().to_vec()),
                Value::Blob(b) => (4, b.clone()),
            };
            bytes.push(tag);
            bytes.extend((data.len() as u64).to_be_bytes());
            bytes.extend(data);
        }
        Ok((updated_at, *deleted != 0, bytes))
    }
}

pub fn check_row(conn: &Connection, table: &str, id: &str) -> AppResult<()> {
    let layout = Layout::of(conn, table)?;
    let row = conn.query_row(
        &format!(
            "SELECT {} FROM {table} WHERE id = ?1",
            layout.columns.join(", ")
        ),
        [id],
        |r| (0..layout.columns.len()).map(|i| r.get(i)).collect(),
    );
    layout.check(&row.map(|cells: Vec<Value>| cells)?)
}

fn back_up(conn: &Connection) -> AppResult<()> {
    let Some(path) = conn.path().filter(|p| !p.is_empty()) else {
        return Ok(());
    };
    crate::db::backup_daily(&Connection::open(path)?, "merge", MERGE_BACKUPS)
}

fn checked(
    conn: &Connection,
    snapshot: &Connection,
    table: &str,
    latest: &str,
) -> AppResult<Layout> {
    let layout = Layout::of(conn, table)?;
    let theirs = schema(snapshot, table)?;
    let complete = layout
        .columns
        .iter()
        .all(|name| theirs.iter().any(|c| &c.name == name));
    if !has_table(snapshot, table)? || !complete {
        return Err(damaged());
    }
    let names: Vec<String> = layout.columns.iter().map(|c| quote(c)).collect();
    let select = format!("SELECT {} FROM {}", names.join(", "), quote(table));
    let mut find = conn.prepare(&format!("{select} WHERE id = ?1"))?;
    let mut source = snapshot.prepare(&select)?;
    let mut rows = source.query([])?;
    while let Some(row) = rows.next()? {
        let remote = values(row, names.len())?;
        layout.check(&remote)?;
        if layout.rank(&remote)?.0 > latest {
            let mut found = find.query([&remote[layout.id]])?;
            let local = found.next()?.map(|r| values(r, names.len())).transpose()?;
            if local.as_ref() != Some(&remote) {
                return Err(future());
            }
        }
    }
    Ok(layout)
}

pub fn merge(conn: &Connection, snapshot: &Connection, tables: &[&str]) -> AppResult<bool> {
    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    tx.execute_batch("PRAGMA defer_foreign_keys = ON")?;
    let latest = (Utc::now() + TimeDelta::days(1)).format(STAMP).to_string();
    let layouts = tables
        .iter()
        .map(|table| checked(&tx, snapshot, table, &latest))
        .collect::<AppResult<Vec<_>>>()?;
    let mut changed = false;
    for (table, layout) in tables.iter().zip(&layouts) {
        let count = layout.columns.len();
        let names: Vec<String> = layout.columns.iter().map(|c| quote(c)).collect();
        let slots: Vec<String> = (1..=count).map(|i| format!("?{i}")).collect();
        let assignments: Vec<String> = names
            .iter()
            .zip(&slots)
            .map(|(name, slot)| format!("{name} = {slot}"))
            .collect();
        let (names, table) = (names.join(", "), quote(table));
        let select = format!("SELECT {names} FROM {table}");
        let mut find = tx.prepare(&format!("{select} WHERE id = ?1"))?;
        let mut insert = tx.prepare(&format!(
            "INSERT INTO {table} ({names}) VALUES ({})",
            slots.join(", ")
        ))?;
        let mut update = tx.prepare(&format!(
            "UPDATE {table} SET {} WHERE id = ?{}",
            assignments.join(", "),
            layout.id + 1
        ))?;
        let mut source = snapshot.prepare(&select)?;
        let mut rows = source.query([])?;
        while let Some(row) = rows.next()? {
            let remote = values(row, count)?;
            let rank = layout.rank(&remote)?;
            let mut found = find.query([&remote[layout.id]])?;
            let local = found.next()?.map(|r| values(r, count)).transpose()?;
            drop(found);
            let write = match &local {
                None => &mut insert,
                Some(local) if rank > layout.rank(local)? => &mut update,
                Some(_) => continue,
            };
            if !changed {
                back_up(conn)?;
                changed = true;
            }
            write.execute(params_from_iter(&remote))?;
        }
    }
    tx.commit()?;
    Ok(changed)
}

fn listed(tables: &[&str], name: &str) -> bool {
    tables.iter().any(|t| t.eq_ignore_ascii_case(name))
}

pub(crate) fn strip(path: &Path, tables: &[&str]) -> AppResult<()> {
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA foreign_keys = OFF; PRAGMA journal_mode = DELETE; PRAGMA secure_delete = ON;",
    )?;
    let triggers: Vec<(String, String)> = conn
        .prepare("SELECT name, tbl_name FROM sqlite_master WHERE type = 'trigger'")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (trigger, table) in triggers {
        if !listed(tables, &table) {
            conn.execute_batch(&format!("DROP TRIGGER {}", quote(&trigger)))?;
        }
    }
    let all: Vec<String> = conn
        .prepare(
            "SELECT name FROM pragma_table_list
             WHERE schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite_%'",
        )?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for table in all.iter().filter(|t| !listed(tables, t)) {
        conn.execute_batch(&format!("DELETE FROM {}", quote(table)))?;
    }
    conn.execute_batch("VACUUM")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing;

    fn is_fixed_width(stamp: &str) -> bool {
        stamp.len() == "2026-01-01T00:00:00.000Z".len()
            && stamp.ends_with('Z')
            && stamp.as_bytes()[19] == b'.'
    }

    #[test]
    fn stamp_is_always_later_than_the_previous_one() {
        let mut previous = stamp(None);
        assert!(is_fixed_width(&previous), "{previous}");
        for _ in 0..1000 {
            let next = stamp(Some(&previous));
            assert!(next > previous, "{next} {previous}");
            assert!(is_fixed_width(&next), "{next}");
            previous = next;
        }
        assert_eq!(
            stamp(Some("2999-12-31T23:59:59.999Z")),
            "3000-01-01T00:00:00.000Z"
        );
        assert_eq!(
            stamp(Some("2999-01-01T00:00:00Z")),
            "2999-01-01T00:00:00.001Z"
        );
        let now = stamp(None);
        for unusable in ["", "yesterday"] {
            assert!(stamp(Some(unusable)) >= now, "{unusable}");
        }
        assert!(stamp(Some("2000-01-01T00:00:00.000Z")) >= now);
    }

    #[test]
    fn a_tombstone_marks_the_row_once() {
        testing::init();
        let conn = crate::db::open_in_memory().unwrap();
        conn.execute(
            "INSERT INTO notes (id, title, updated_at) VALUES ('a', 'x', '2999-01-01T00:00:00.000Z')",
            [],
        )
        .unwrap();
        assert!(tombstone(&conn, "notes", "a", &[]).unwrap());
        let row = || -> (i64, String) {
            conn.query_row("SELECT deleted, updated_at FROM notes", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap()
        };
        assert_eq!(row(), (1, "2999-01-01T00:00:00.001Z".to_string()));
        assert!(!tombstone(&conn, "notes", "a", &[]).unwrap());
        assert!(!tombstone(&conn, "notes", "missing", &[]).unwrap());
        assert_eq!(row(), (1, "2999-01-01T00:00:00.001Z".to_string()));
        assert!(tombstone(&conn, "unknown", "a", &[]).is_err());
    }

    const SCHEMA: &str = "CREATE TABLE things (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL,
        note TEXT, count INTEGER, weight REAL, updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0)";
    const LOOSE: &str = "CREATE TABLE things (id, title, note, count, weight, updated_at, deleted)";
    const GOOD: &str = "'good', 'x', NULL, NULL, 2, '2026-01-01T10:00:00.000Z', 0";

    fn merged(row: &str) -> (AppResult<bool>, i64) {
        testing::init();
        let local = Connection::open_in_memory().unwrap();
        local.execute_batch(SCHEMA).unwrap();
        let remote = Connection::open_in_memory().unwrap();
        remote.execute_batch(LOOSE).unwrap();
        for values in [GOOD, row] {
            remote
                .execute_batch(&format!("INSERT INTO things VALUES ({values})"))
                .unwrap();
        }
        let result = merge(&local, &remote, &["things"]);
        let rows = local
            .query_row("SELECT COUNT(*) FROM things", [], |r| r.get(0))
            .unwrap();
        (result, rows)
    }

    fn ahead(by: TimeDelta) -> String {
        format!(
            "'b', 'x', NULL, NULL, NULL, '{}', 0",
            (Utc::now() + by).format(STAMP)
        )
    }

    #[test]
    fn a_value_that_does_not_fit_the_schema_rejects_the_whole_snapshot() {
        const AT: &str = "'2026-01-01T10:00:00.000Z'";
        let rows = [
            format!("'b', NULL, NULL, NULL, NULL, {AT}, 0"),
            format!("'b', 5, NULL, NULL, NULL, {AT}, 0"),
            format!("'b', X'00', NULL, NULL, NULL, {AT}, 0"),
            format!("'b', 'x', 5, NULL, NULL, {AT}, 0"),
            format!("'b', 'x', NULL, 'many', NULL, {AT}, 0"),
            format!("'b', 'x', NULL, 1.5, NULL, {AT}, 0"),
            format!("'b', 'x', NULL, NULL, 'heavy', {AT}, 0"),
            format!("'b', 'x', NULL, NULL, X'00', {AT}, 0"),
            format!("NULL, 'x', NULL, NULL, NULL, {AT}, 0"),
            format!("'b', 'x', NULL, NULL, NULL, {AT}, 2"),
            format!("'b', 'x', NULL, NULL, NULL, {AT}, -1"),
            format!("'b', 'x', NULL, NULL, NULL, {AT}, NULL"),
            "'b', 'x', NULL, NULL, NULL, '2026-01-01T10:00:00Z', 0".into(),
            "'b', 'x', NULL, NULL, NULL, '2026-01-01T10:00:00.000+00:00', 0".into(),
            "'b', 'x', NULL, NULL, NULL, '2026-01-01 10:00:00.000Z', 0".into(),
            "'b', 'x', NULL, NULL, NULL, '2026-1-1T10:00:00.000Z', 0".into(),
            "'b', 'x', NULL, NULL, NULL, '2026-13-01T10:00:00.000Z', 0".into(),
            "'b', 'x', NULL, NULL, NULL, 'zzzz', 0".into(),
        ];
        for row in rows {
            let (result, count) = merged(&row);
            let error = result.expect_err(&row).to_string();
            assert!(error.contains("damaged"), "{row}: {error}");
            assert_eq!(count, 0, "{row}");
        }
    }

    #[test]
    fn values_that_fit_are_merged() {
        for row in [
            "'b', '', '', 3, 1.5, '2026-01-01T10:00:00.000Z', 1".to_string(),
            "'b', 'x', NULL, NULL, 7, '1999-01-01T00:00:00.000Z', 0".to_string(),
            ahead(TimeDelta::hours(23)),
        ] {
            let (result, count) = merged(&row);
            assert!(result.unwrap(), "{row}");
            assert_eq!(count, 2, "{row}");
        }
    }

    #[test]
    fn a_date_in_the_future_names_the_clock() {
        let (result, count) = merged(&ahead(TimeDelta::hours(25)));
        let error = result.unwrap_err().to_string();
        assert!(error.contains("clock"), "{error}");
        assert!(!error.contains("damaged"), "{error}");
        assert_eq!(count, 0);
    }

    #[test]
    fn a_device_with_a_wrong_clock_still_reads_its_own_rows() {
        let ahead = ahead(TimeDelta::days(400));
        let open = |row: &str| {
            let conn = Connection::open_in_memory().unwrap();
            conn.execute_batch(&format!("{SCHEMA}; INSERT INTO things VALUES ({row});"))
                .unwrap();
            conn
        };
        testing::init();
        let (local, own, edited) = (
            open(&ahead),
            open(&ahead),
            open(&ahead.replace("'x'", "'y'")),
        );
        assert!(!merge(&local, &own, &["things"]).unwrap());
        let error = merge(&local, &edited, &["things"]).unwrap_err().to_string();
        assert!(error.contains("clock"), "{error}");
    }

    #[test]
    fn a_tombstone_blanks_the_content_but_what_is_kept() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE things (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, note TEXT,
                 count INTEGER NOT NULL, weight REAL NOT NULL, extra INTEGER, day TEXT NOT NULL,
                 updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
             INSERT INTO things VALUES
                 ('a', 'Secret', 'Private', 3, 1.5, 7, '2026-01-01', '2026-01-01T10:00:00.000Z', 0);",
        )
        .unwrap();
        assert!(tombstone(&conn, "things", "a", &["day"]).unwrap());
        let row: String = conn
            .query_row(
                "SELECT quote(id) || quote(title) || quote(note) || quote(count) || quote(weight)
                 || quote(extra) || quote(day) || quote(deleted) FROM things",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(row, "'a'''NULL00.0NULL'2026-01-01'1");
    }
}
