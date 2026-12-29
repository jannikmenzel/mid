use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use rusqlite::functions::FunctionFlags;
use rusqlite::{Connection, Transaction, TransactionBehavior};

use crate::config::config;
use crate::error::{msg, AppResult};
use crate::tr;

pub struct Migration {
    pub sql: &'static str,
    pub data: Option<fn(&Connection) -> AppResult<()>>,
}

impl Migration {
    pub const fn sql(sql: &'static str) -> Self {
        Self { sql, data: None }
    }

    pub const fn with_data(sql: &'static str, data: fn(&Connection) -> AppResult<()>) -> Self {
        Self {
            sql,
            data: Some(data),
        }
    }
}

pub type Db = Arc<Mutex<Connection>>;

#[derive(Clone)]
pub struct AppState {
    pub db: Db,
    pub dir: PathBuf,
}

impl AppState {
    pub fn new(conn: Connection, dir: PathBuf) -> Self {
        Self {
            db: Arc::new(Mutex::new(conn)),
            dir,
        }
    }

    pub fn open(dir: &Path) -> AppResult<Self> {
        std::fs::create_dir_all(dir)?;
        let conn = open(&dir.join(config().db_file()))?;
        Ok(Self::new(conn, dir.to_path_buf()))
    }

    pub fn conn(&self) -> AppResult<MutexGuard<'_, Connection>> {
        lock(&self.db)
    }

    pub fn files_dir(&self) -> PathBuf {
        self.dir.join("files")
    }
}

pub fn lock(db: &Db) -> AppResult<MutexGuard<'_, Connection>> {
    db.lock().map_err(|_| {
        msg(tr!(
            "Database is locked, please restart the app",
            "Datenbank ist blockiert, bitte die App neu starten"
        ))
    })
}

pub fn open(path: &Path) -> AppResult<Connection> {
    let conn = Connection::open(path)?;
    prepare(&conn)?;
    Ok(conn)
}

pub fn open_in_memory() -> AppResult<Connection> {
    let conn = Connection::open_in_memory()?;
    prepare(&conn)?;
    Ok(conn)
}

fn prepare(conn: &Connection) -> AppResult<()> {
    configure(conn)?;
    migrate(conn, config().migrations)?;
    if let Some(after_open) = config().hooks.after_open {
        after_open(conn)?;
    }
    Ok(())
}

pub fn check_restorable(source: &Connection) -> AppResult<()> {
    let version: i64 = source.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version as usize > config().migrations.len() {
        let app = config().name;
        return Err(msg(tr!(
            "This data comes from a newer version of {app}. Please update {app} on this device first.",
            "Diese Daten stammen von einer neueren Version von {app}. Bitte zuerst {app} auf diesem Gerät aktualisieren."
        )));
    }
    let check: String = source.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    if check != "ok" {
        return Err(msg(tr!(
            "The synced data is damaged",
            "Die synchronisierten Daten sind beschädigt"
        )));
    }
    Ok(())
}

pub fn restore(source: &Connection, target: &mut Connection) -> AppResult<()> {
    check_restorable(source)?;
    rusqlite::backup::Backup::new(source, target)?.run_to_completion(
        256,
        std::time::Duration::ZERO,
        None,
    )?;
    prepare(target)
}

pub fn reset(conn: &Connection) -> AppResult<()> {
    use rusqlite::config::DbConfig;
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_RESET_DATABASE, true)?;
    let vacuumed = conn.execute_batch("VACUUM");
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_RESET_DATABASE, false)?;
    vacuumed?;
    prepare(conn)
}

fn backup_place(conn: &Connection, reason: &str) -> Option<(PathBuf, String)> {
    let path = conn.path().filter(|p| !p.is_empty())?;
    let dir = Path::new(path)
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("backups");
    Some((dir, format!("{}-before-{reason}-", config().slug)))
}

fn backup_files(dir: &Path, prefix: &str) -> AppResult<Vec<PathBuf>> {
    Ok(std::fs::read_dir(dir)?
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(prefix) && n.ends_with(".db"))
        })
        .collect())
}

pub fn backup_daily(conn: &Connection, reason: &str, keep: usize) -> AppResult<()> {
    let Some((dir, prefix)) = backup_place(conn, reason) else {
        return Ok(());
    };
    let today = format!("{prefix}{}-", chrono::Utc::now().format("%Y%m%d"));
    if dir.exists() && !backup_files(&dir, &today)?.is_empty() {
        return Ok(());
    }
    backup(conn, reason, keep)
}

pub fn backup(conn: &Connection, reason: &str, keep: usize) -> AppResult<()> {
    let Some((dir, prefix)) = backup_place(conn, reason) else {
        return Ok(());
    };
    std::fs::create_dir_all(&dir)?;
    let mut now = chrono::Utc::now();
    let mut file = dir.join(format!("{prefix}{}.db", now.format("%Y%m%d-%H%M%S%3f")));
    while file.exists() {
        now += chrono::TimeDelta::milliseconds(1);
        file = dir.join(format!("{prefix}{}.db", now.format("%Y%m%d-%H%M%S%3f")));
    }
    conn.execute("VACUUM INTO ?1", [file.to_string_lossy()])?;
    let mut old = backup_files(&dir, &prefix)?;
    old.sort();
    let surplus = old.len().saturating_sub(keep);
    for p in old.into_iter().take(surplus) {
        let _ = std::fs::remove_file(p);
    }
    Ok(())
}

fn configure(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
    )?;
    conn.create_scalar_function(
        "fold",
        1,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let text = ctx.get::<Option<String>>(0)?;
            Ok(text.map(|t| crate::util::fold(&t)))
        },
    )?;
    Ok(())
}

const MIGRATION_BACKUPS: usize = 3;

pub fn migrate(conn: &Connection, migrations: &[Migration]) -> AppResult<()> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version as usize >= migrations.len() {
        return ensure_settings(conn);
    }
    if version > 0 {
        backup(conn, "migration", MIGRATION_BACKUPS)?;
    }
    conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
    let result = (|| -> AppResult<()> {
        for (i, migration) in migrations.iter().enumerate().skip(version as usize) {
            let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
            let done: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
            if done as usize > i {
                continue;
            }
            tx.execute_batch(migration.sql)?;
            if let Some(data) = migration.data {
                data(&tx)?;
            }
            tx.execute_batch(&format!("PRAGMA user_version = {}", i + 1))?;
            let broken: i64 =
                tx.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| {
                    r.get(0)
                })?;
            if broken > 0 {
                return Err(msg(tr!(
                    "Migration {} created {broken} invalid references",
                    "Migration {} hat {broken} ungültige Verknüpfungen erzeugt",
                    i + 1
                )));
            }
            tx.commit()?;
        }
        Ok(())
    })();
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    result?;
    ensure_settings(conn)
}

fn ensure_settings(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{self, TempDir};

    fn version(conn: &Connection) -> usize {
        conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap() as usize
    }

    #[test]
    fn migrates_a_new_database_to_the_latest_version() {
        testing::init();
        let conn = open_in_memory().unwrap();
        assert_eq!(version(&conn), testing::MIGRATIONS.len());
        conn.execute("INSERT INTO items (name) VALUES ('a')", [])
            .unwrap();
        let tagged: i64 = conn
            .query_row("SELECT COUNT(*) FROM items WHERE tag = 'none'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(tagged, 1, "the second migration added a default");
        let seeded: i64 = conn
            .query_row("SELECT COUNT(*) FROM seeded", [], |r| r.get(0))
            .unwrap();
        assert_eq!(seeded, 1, "data steps run once");
    }

    #[test]
    fn migration_is_idempotent() {
        testing::init();
        let conn = open_in_memory().unwrap();
        migrate(&conn, testing::MIGRATIONS).unwrap();
        let seeded: i64 = conn
            .query_row("SELECT COUNT(*) FROM seeded", [], |r| r.get(0))
            .unwrap();
        assert_eq!(seeded, 1);
    }

    #[test]
    fn a_failing_migration_leaves_the_old_version() {
        testing::init();
        let conn = Connection::open_in_memory().unwrap();
        let broken = [
            Migration::sql("CREATE TABLE a (id INTEGER PRIMARY KEY);"),
            Migration::sql(
                "CREATE TABLE b (id INTEGER PRIMARY KEY); INSERT INTO missing VALUES (1);",
            ),
        ];
        assert!(migrate(&conn, &broken).is_err());
        assert_eq!(version(&conn), 1);
        let b: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE name = 'b'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(b, 0, "the failed step is rolled back");
    }

    #[test]
    fn broken_references_stop_a_migration() {
        testing::init();
        let conn = Connection::open_in_memory().unwrap();
        let steps = [
            Migration::sql("CREATE TABLE parent (id INTEGER PRIMARY KEY);"),
            Migration::sql(
                "CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id)); INSERT INTO child VALUES (1, 99);",
            ),
        ];
        assert!(migrate(&conn, &steps).is_err());
        assert_eq!(version(&conn), 1);
    }

    #[test]
    fn an_older_database_is_backed_up_before_it_is_migrated() {
        testing::init();
        let dir = TempDir::new("migrate");
        let path = dir.path().join("app.db");
        {
            let old = Connection::open(&path).unwrap();
            old.execute_batch(testing::MIGRATIONS[0].sql).unwrap();
            old.execute_batch("PRAGMA user_version = 1").unwrap();
        }
        let conn = open(&path).unwrap();
        assert_eq!(version(&conn), testing::MIGRATIONS.len());
        let backups: Vec<String> = std::fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(backups.len(), 1);
        assert!(backups[0].starts_with("test-app-before-migration-"));
        drop(conn);
        drop(open(&dir.path().join("fresh.db")).unwrap());
        assert_eq!(
            std::fs::read_dir(dir.path().join("backups"))
                .unwrap()
                .count(),
            1,
            "a new database needs no backup"
        );
    }

    #[test]
    fn only_the_newest_backups_are_kept() {
        testing::init();
        let dir = TempDir::new("backups");
        let conn = open(&dir.path().join("app.db")).unwrap();
        for _ in 0..50 {
            backup(&conn, "import", 2).unwrap();
        }
        assert_eq!(
            std::fs::read_dir(dir.path().join("backups"))
                .unwrap()
                .count(),
            2
        );
    }

    #[test]
    fn reset_leaves_a_fresh_database() {
        testing::init();
        let conn = open_in_memory().unwrap();
        testing::add_item(&conn, "a");
        crate::settings::set(&conn, "language", "de").unwrap();
        reset(&conn).unwrap();
        assert!(testing::item_names(&conn).is_empty());
        assert_eq!(crate::settings::get(&conn, "language").unwrap(), None);
        assert_eq!(version(&conn), testing::MIGRATIONS.len());
        let seeded: i64 = conn
            .query_row("SELECT COUNT(*) FROM seeded", [], |r| r.get(0))
            .unwrap();
        assert_eq!(seeded, 1, "data steps run again");
    }

    #[test]
    fn refuses_data_from_a_newer_version() {
        testing::init();
        let source = open_in_memory().unwrap();
        source.execute_batch("PRAGMA user_version = 999").unwrap();
        let mut target = open_in_memory().unwrap();
        assert!(restore(&source, &mut target).is_err());
    }
}
