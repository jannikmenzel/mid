use mid_core::Migration;

pub const ALL: &[Migration] = &[
    Migration::sql(include_str!("../migrations/0.1.0.sql")),
    Migration::sql(include_str!("../migrations/0.1.0-sleep.sql")),
];
