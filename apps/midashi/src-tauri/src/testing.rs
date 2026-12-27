use mid_core::AppState;
use rusqlite::Connection;

use crate::pages::{create_page, get_page, NewPage};

pub fn empty() -> Connection {
    crate::init();
    mid_core::db::open_in_memory().unwrap()
}

pub fn conn() -> Connection {
    let conn = empty();
    conn.execute_batch(include_str!("testing.sql")).unwrap();
    conn
}

pub fn state() -> AppState {
    let dir = std::env::temp_dir().join(format!("midashi-{}", mid_core::util::new_id()));
    AppState::new(conn(), dir)
}

pub fn page(conn: &Connection, title: &str, markdown: &str) -> String {
    create_page(
        conn,
        NewPage {
            title: title.into(),
            markdown: Some(markdown.into()),
            ..Default::default()
        },
    )
    .unwrap()
}

pub fn typed(conn: &Connection, title: &str, type_id: &str) -> String {
    create_page(
        conn,
        NewPage {
            title: title.into(),
            type_id: Some(type_id.into()),
            ..Default::default()
        },
    )
    .unwrap()
}

pub fn text_of(conn: &Connection, id: &str) -> String {
    get_page(conn, id.into()).unwrap().markdown
}
