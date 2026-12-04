use mid_core::util::{now_ts, required};
use mid_core::{msg, tr, AppResult};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, schemars::JsonSchema)]
pub struct Note {
    pub id: i64,
    pub title: String,
    pub body: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct NoteInput {
    pub id: Option<i64>,
    pub title: String,
    pub body: String,
}

const COLUMNS: &str = "id, title, body, created_at, updated_at";

fn note(row: &Row) -> rusqlite::Result<Note> {
    Ok(Note {
        id: row.get(0)?,
        title: row.get(1)?,
        body: row.get(2)?,
        created_at: row.get(3)?,
        updated_at: row.get(4)?,
    })
}

fn escape_like(text: &str) -> String {
    text.replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

pub fn list_notes(conn: &Connection, search: Option<String>) -> AppResult<Vec<Note>> {
    let pattern = mid_core::util::clean(search).map(|s| format!("%{}%", escape_like(&s)));
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM notes
         WHERE ?1 IS NULL OR title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\'
         ORDER BY updated_at DESC, id DESC"
    ))?;
    let notes = stmt.query_map([pattern], note)?.collect::<Result<_, _>>()?;
    Ok(notes)
}

pub fn get_note(conn: &Connection, id: i64) -> AppResult<Note> {
    conn.query_row(
        &format!("SELECT {COLUMNS} FROM notes WHERE id = ?1"),
        [id],
        note,
    )
    .optional()?
    .ok_or_else(|| msg(tr!("Note {id} not found", "Notiz {id} nicht gefunden")))
}

pub fn save_note(conn: &Connection, input: NoteInput) -> AppResult<i64> {
    let title = required(&input.title, &tr!("Title", "Titel"))?;
    let body = input.body.trim_end().to_string();
    let now = now_ts();
    match input.id {
        Some(id) => {
            let changed = conn.execute(
                "UPDATE notes SET title = ?2, body = ?3, updated_at = ?4 WHERE id = ?1",
                params![id, title, body, now],
            )?;
            if changed == 0 {
                return Err(msg(tr!("Note {id} not found", "Notiz {id} nicht gefunden")));
            }
            Ok(id)
        }
        None => {
            conn.execute(
                "INSERT INTO notes (title, body, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
                params![title, body, now],
            )?;
            Ok(conn.last_insert_rowid())
        }
    }
}

pub fn delete_note(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("DELETE FROM notes WHERE id = ?1", [id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        crate::init();
        mid_core::db::open_in_memory().unwrap()
    }

    fn input(id: Option<i64>, title: &str, body: &str) -> NoteInput {
        NoteInput {
            id,
            title: title.into(),
            body: body.into(),
        }
    }

    #[test]
    fn notes_are_created_changed_and_deleted() {
        let conn = conn();
        let id = save_note(&conn, input(None, "  Shopping list ", "Milk\n")).unwrap();
        let saved = get_note(&conn, id).unwrap();
        assert_eq!(
            (saved.title.as_str(), saved.body.as_str()),
            ("Shopping list", "Milk")
        );
        save_note(&conn, input(Some(id), "Shopping", "Milk, bread")).unwrap();
        assert_eq!(get_note(&conn, id).unwrap().body, "Milk, bread");
        delete_note(&conn, id).unwrap();
        assert!(get_note(&conn, id).is_err());
    }

    #[test]
    fn a_title_is_required_and_unknown_notes_are_reported() {
        let conn = conn();
        assert!(save_note(&conn, input(None, "  ", "text")).is_err());
        assert!(save_note(&conn, input(Some(42), "Ghost", "")).is_err());
    }

    #[test]
    fn search_matches_title_and_body_and_treats_wildcards_as_text() {
        let conn = conn();
        save_note(&conn, input(None, "Packing list", "Tent, stove")).unwrap();
        save_note(&conn, input(None, "Ideas", "50% faster")).unwrap();
        let titles = |q: &str| -> Vec<String> {
            list_notes(&conn, Some(q.into()))
                .unwrap()
                .into_iter()
                .map(|n| n.title)
                .collect()
        };
        assert_eq!(titles("stove"), ["Packing list"]);
        assert_eq!(titles("PACK"), ["Packing list"]);
        assert_eq!(titles("%"), ["Ideas"]);
        assert_eq!(list_notes(&conn, Some("  ".into())).unwrap().len(), 2);
    }

    #[test]
    fn newest_changes_come_first() {
        let conn = conn();
        let a = save_note(&conn, input(None, "A", "")).unwrap();
        let b = save_note(&conn, input(None, "B", "")).unwrap();
        conn.execute(
            "UPDATE notes SET updated_at = '2020-01-01T00:00:00Z' WHERE id = ?1",
            [b],
        )
        .unwrap();
        let ids: Vec<i64> = list_notes(&conn, None)
            .unwrap()
            .iter()
            .map(|n| n.id)
            .collect();
        assert_eq!(ids, [a, b]);
    }
}
