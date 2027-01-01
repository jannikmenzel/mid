use std::path::PathBuf;

use mid_core::{settings, AppState};
use rusqlite::Connection;

pub struct Folder(pub PathBuf);

impl Folder {
    pub fn new() -> Self {
        let path = std::env::temp_dir().join(format!("midmark-{}", mid_core::util::new_id()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    pub fn put(&self, path: &str, text: &str) {
        let full = self.0.join(path);
        std::fs::create_dir_all(full.parent().unwrap()).unwrap();
        std::fs::write(full, text).unwrap();
    }

    pub fn text(&self, path: &str) -> Option<String> {
        std::fs::read_to_string(self.0.join(path)).ok()
    }

    pub fn open(&self) -> Connection {
        crate::init();
        let conn = mid_core::db::open_in_memory().unwrap();
        settings::set(&conn, crate::vault::KEY, self.0.to_str().unwrap()).unwrap();
        crate::mirror::refresh(&conn).unwrap();
        conn
    }

    pub fn state(&self) -> AppState {
        let dir = std::env::temp_dir().join(format!("midmark-{}", mid_core::util::new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        AppState::new(self.open(), dir)
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
