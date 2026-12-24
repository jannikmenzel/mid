use mid_core::Migration;

pub const ALL: &[Migration] = &[
    Migration::sql(include_str!("../migrations/0.1.0.sql")),
    Migration::sql(include_str!("../migrations/0.1.0-sleep.sql")),
    Migration::sql(include_str!("../migrations/0.2.0.sql")),
    Migration::sql(include_str!("../migrations/0.2.0-body.sql")),
    Migration::sql(include_str!("../migrations/0.2.0-measurements.sql")),
    Migration::sql(include_str!("../migrations/0.2.0-goals.sql")),
    Migration::sql(include_str!("../migrations/0.2.0-diet.sql")),
];

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn only_weight_and_body_fat_stay_in_measurements() {
        crate::init();
        let conn = Connection::open_in_memory().unwrap();
        mid_core::db::migrate(&conn, &ALL[..4]).unwrap();
        conn.execute_batch(
            "INSERT INTO measurements (id, date, weight_g, body_fat_permille, waist_mm, updated_at) VALUES
                 ('weight', '2026-03-01', 80000, NULL, 850, ''),
                 ('fat', '2026-03-02', NULL, 185, NULL, ''),
                 ('waist', '2026-03-03', NULL, NULL, 850, '');",
        )
        .unwrap();
        mid_core::db::migrate(&conn, ALL).unwrap();
        let rows = crate::body::list_measurements(&conn, "2026-01-01".into(), "2026-12-31".into())
            .unwrap();
        let ids: Vec<&str> = rows.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, ["weight", "fat"]);
        assert_eq!(rows[0].weight_g, Some(80_000));
        assert_eq!(rows[1].body_fat_permille, Some(185));
    }
}
