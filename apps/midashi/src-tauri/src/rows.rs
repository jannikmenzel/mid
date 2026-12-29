use mid_core::records::stamp;
use mid_core::{msg, tr, AppError, AppResult};
use rusqlite::{Connection, OptionalExtension, ToSql, Transaction, TransactionBehavior};

pub const EARLY: &str = "2000-01-01T00:00:00.000Z";

pub fn begin(conn: &Connection) -> AppResult<Transaction<'_>> {
    Ok(Transaction::new_unchecked(
        conn,
        TransactionBehavior::Immediate,
    )?)
}

pub fn position_of(conn: &Connection, table: &str, id: &str) -> AppResult<i64> {
    let stored: Option<i64> = conn
        .query_row(
            &format!("SELECT position FROM {table} WHERE id = ?1 AND deleted = 0"),
            [id],
            |r| r.get(0),
        )
        .optional()?;
    match stored {
        Some(position) => Ok(position),
        None => Ok(conn.query_row(
            &format!("SELECT COALESCE(MAX(position) + 1, 0) FROM {table} WHERE deleted = 0"),
            [],
            |r| r.get(0),
        )?),
    }
}

pub fn put(
    conn: &Connection,
    table: &str,
    id: &str,
    columns: &[(&str, &dyn ToSql)],
) -> AppResult<String> {
    let previous: Option<String> = conn
        .query_row(
            &format!("SELECT updated_at FROM {table} WHERE id = ?1"),
            [id],
            |r| r.get(0),
        )
        .optional()?;
    let updated_at = stamp(previous.as_deref());
    put_at(conn, table, id, columns, &updated_at)?;
    Ok(updated_at)
}

pub fn put_at(
    conn: &Connection,
    table: &str,
    id: &str,
    columns: &[(&str, &dyn ToSql)],
    updated_at: &str,
) -> AppResult<()> {
    let names: String = columns
        .iter()
        .map(|(name, _)| format!(", {name}"))
        .collect();
    let slots: String = (0..columns.len())
        .map(|i| format!(", ?{}", i + 3))
        .collect();
    let sets: String = columns
        .iter()
        .map(|(name, _)| format!(", {name} = excluded.{name}"))
        .collect();
    let mut values: Vec<&dyn ToSql> = vec![&id, &updated_at];
    values.extend(columns.iter().map(|(_, value)| *value));
    conn.execute(
        &format!(
            "INSERT INTO {table} (id, updated_at{names}) VALUES (?1, ?2{slots})
             ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at, deleted = 0{sets}"
        ),
        values.as_slice(),
    )?;
    Ok(())
}

pub fn ids(conn: &Connection, sql: &str, id: &str) -> AppResult<Vec<String>> {
    Ok(conn
        .prepare(sql)?
        .query_map([id], |r| r.get(0))?
        .collect::<Result<_, _>>()?)
}

pub fn missing_page() -> AppError {
    msg(tr!("This page does not exist", "Diese Seite gibt es nicht"))
}
