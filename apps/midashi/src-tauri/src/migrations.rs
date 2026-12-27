use mid_core::Migration;

pub const ALL: &[Migration] = &[
    Migration::sql(include_str!("../migrations/0.1.0.sql")),
    Migration::sql(include_str!("../migrations/0.1.0-spaces.sql")),
    Migration::sql(include_str!("../migrations/0.1.0-unlisted.sql")),
    Migration::sql(include_str!("../migrations/0.1.0-full-width.sql")),
    Migration::sql(include_str!("../migrations/0.1.0-narrow.sql")),
];

#[cfg(test)]
mod tests {
    use rusqlite::Connection;

    #[test]
    fn spaces_take_over_an_older_database() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../migrations/0.1.0.sql"))
            .unwrap();
        conn.execute_batch(
            "UPDATE views SET deleted = 1, config = '', updated_at = '2026-12-26T00:00:00.000Z'
                 WHERE id = (SELECT id FROM views WHERE type_id = 'task' LIMIT 1);
             INSERT INTO pages (id, title, icon, favourite, created_at, updated_at)
                 VALUES ('a', 'Garden', '\u{1F331}', 1, '', '');",
        )
        .unwrap();
        conn.execute_batch(include_str!("../migrations/0.1.0-spaces.sql"))
            .unwrap();
        let types: Vec<String> = conn
            .prepare("SELECT id FROM types")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(types, ["task"]);
        let row: (String, Option<String>, String) = conn
            .query_row(
                "SELECT p.space_id, p.icon, n.target FROM pages p JOIN nav n ON n.target = p.id",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(row, ("main".into(), None, "a".into()));
    }
}
