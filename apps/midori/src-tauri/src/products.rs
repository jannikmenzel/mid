use std::collections::HashSet;
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use flate2::read::GzDecoder;
use mid_core::download::copy_checked;
use mid_core::error::{msg, AppError, AppResult};
use mid_core::{tr, AppState};
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::barcode;
use crate::diet::{Answer, Diet, DietCheck, Suits};
use crate::foods::{food_with_barcode, FoodDetail, Nutrients};
use crate::goals::chosen_diet;

const SOURCE: &str = "https://github.com/jannikmenzel/mid/releases/download/midori-products";
const MANIFEST: &str = "products.json";
const DATABASE: &str = "products.db";
const FORMAT: i64 = 1;
const MAX_MANIFEST: u64 = 64 * 1024;
const MAX_DOWNLOAD: u64 = 100 * 1024 * 1024;
const MAX_UNPACKED: u64 = 400 * 1024 * 1024;
const NUTRIENTS: [&str; 8] = [
    "energy_kcal",
    "fat",
    "carbs",
    "protein",
    "saturated_fat",
    "sugar",
    "fibre",
    "salt",
];

static LOADING: Mutex<()> = Mutex::new(());

const OPTIONAL: [&str; 6] = [
    "vegan",
    "vegetarian",
    "pescetarian",
    "allergens",
    "traces",
    "free_from",
];

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Labels {
    pub diet: Option<Diet>,
    pub allergens: Vec<String>,
    pub traces: Vec<String>,
    pub free_from: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Product {
    pub barcode: String,
    pub name: String,
    pub brand: Option<String>,
    pub portion_mg: Option<i64>,
    pub diet: Option<Diet>,
    #[serde(skip)]
    pub suits: Suits,
    #[serde(skip)]
    pub labels: Labels,
    pub nutrients: Nutrients,
}

#[derive(Debug, Serialize)]
pub struct BarcodeMatch {
    pub barcode: Option<String>,
    pub food: Option<FoodDetail>,
    pub product: Option<Product>,
    pub diet_check: Option<DietCheck>,
    pub labels: Option<Labels>,
    pub database: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProductDatabase {
    pub date: String,
    pub products: i64,
    pub bytes: u64,
}

#[derive(Debug, Deserialize)]
struct Manifest {
    format: i64,
    date: String,
    file: String,
    sha256: String,
}

fn damaged() -> AppError {
    msg(tr!(
        "The product database is damaged. Delete it in the settings and load it again.",
        "Die Produktdatenbank ist beschädigt. Lösch sie in den Einstellungen und lade sie neu."
    ))
}

fn unreachable(error: ureq::Error) -> AppError {
    match error {
        ureq::Error::Status(..) => msg(tr!(
            "The product database is not available right now",
            "Die Produktdatenbank ist gerade nicht verfügbar"
        )),
        ureq::Error::Transport(_) => msg(tr!(
            "No connection to the product database",
            "Keine Verbindung zur Produktdatenbank"
        )),
    }
}

impl Manifest {
    fn parse(json: &str) -> AppResult<Self> {
        let manifest: Self = serde_json::from_str(json)?;
        if manifest.format != FORMAT {
            return Err(msg(tr!(
                "Update Midori to load the product database",
                "Aktualisiere Midori, um die Produktdatenbank zu laden"
            )));
        }
        crate::diary::check_date(&manifest.date)?;
        let hash = manifest.sha256.len() == 64
            && manifest
                .sha256
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        if !hash || manifest.file != format!("products-{}.db.gz", manifest.date) {
            return Err(msg("invalid product manifest"));
        }
        Ok(manifest)
    }
}

fn open(path: &Path) -> AppResult<Option<Connection>> {
    if !path.exists() {
        return Ok(None);
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(path, flags).map_err(|_| damaged())?;
    conn.execute_batch("PRAGMA trusted_schema = OFF")
        .map_err(|_| damaged())?;
    Ok(Some(conn))
}

fn status(path: &Path) -> AppResult<Option<ProductDatabase>> {
    let Some(conn) = open(path)? else {
        return Ok(None);
    };
    let (date, products) = conn
        .query_row("SELECT date, products FROM meta", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .map_err(|_| damaged())?;
    Ok(Some(ProductDatabase {
        date,
        products,
        bytes: std::fs::metadata(path)?.len(),
    }))
}

fn columns(conn: &Connection) -> rusqlite::Result<HashSet<String>> {
    conn.prepare("SELECT name FROM pragma_table_info('products')")?
        .query_map([], |r| r.get(0))?
        .collect()
}

fn find(conn: &Connection, barcode: &str) -> AppResult<Option<Product>> {
    let Ok(code) = barcode.parse::<i64>() else {
        return Ok(None);
    };
    let columns = columns(conn).map_err(|_| damaged())?;
    let optional = OPTIONAL.map(|name| if columns.contains(name) { name } else { "NULL" });
    let sql = format!(
        "SELECT name, brand, portion_mg, {}, {} FROM products WHERE code = ?1",
        optional.join(", "),
        NUTRIENTS.join(", ")
    );
    let list = |text: Option<String>| -> Vec<String> {
        text.iter()
            .flat_map(|text| text.split(','))
            .map(str::to_string)
            .collect()
    };
    conn.query_row(&sql, [code], |r| {
        let mut nutrients = Nutrients::new();
        for (i, key) in NUTRIENTS.iter().enumerate() {
            if let Some(value) = r.get(i + 9)? {
                nutrients.insert(key.to_string(), value);
            }
        }
        let suits = Suits {
            vegan: Answer::of(r.get(3)?),
            vegetarian: Answer::of(r.get(4)?),
            pescetarian: Answer::of(r.get(5)?),
        };
        Ok(Product {
            barcode: barcode.to_string(),
            name: r.get(0)?,
            brand: r.get(1)?,
            portion_mg: r.get(2)?,
            diet: suits.diet(),
            labels: Labels {
                diet: suits.label(),
                allergens: list(r.get(6)?),
                traces: list(r.get(7)?),
                free_from: list(r.get(8)?),
            },
            suits,
            nutrients,
        })
    })
    .optional()
    .map_err(|_| damaged())
}

fn check(path: &Path) -> AppResult<()> {
    let conn = open(path)?.ok_or_else(damaged)?;
    let text = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, String>(0));
    let number = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0));
    let sound = number("PRAGMA user_version").is_ok_and(|v| v == FORMAT)
        && text("PRAGMA quick_check").is_ok_and(|v| v == "ok")
        && number("SELECT COUNT(*) FROM products").is_ok_and(|n| n > 0)
        && status(path)?.is_some();
    find(&conn, "96385074")?;
    if sound {
        Ok(())
    } else {
        Err(damaged())
    }
}

fn unpack(packed: &Path, target: &Path) -> AppResult<()> {
    let mut source = GzDecoder::new(std::fs::File::open(packed)?).take(MAX_UNPACKED + 1);
    let mut file = BufWriter::new(std::fs::File::create(target)?);
    if std::io::copy(&mut source, &mut file)? > MAX_UNPACKED {
        return Err(damaged());
    }
    file.flush()?;
    Ok(())
}

fn install(
    dir: &Path,
    source: impl Read,
    manifest: &Manifest,
) -> AppResult<Option<ProductDatabase>> {
    let packed = dir.join("products.db.gz.part");
    let fresh = dir.join("products.db.part");
    let result = (|| {
        copy_checked(
            source.take(MAX_DOWNLOAD),
            BufWriter::new(std::fs::File::create(&packed)?),
            Some(&manifest.sha256),
        )?;
        unpack(&packed, &fresh)?;
        check(&fresh)?;
        std::fs::rename(&fresh, dir.join(DATABASE))?;
        status(&dir.join(DATABASE))
    })();
    let _ = std::fs::remove_file(&packed);
    let _ = std::fs::remove_file(&fresh);
    result
}

fn source() -> String {
    #[cfg(debug_assertions)]
    if let Ok(url) = std::env::var("MIDORI_PRODUCTS_URL") {
        return url;
    }
    SOURCE.to_string()
}

fn fetch(url: &str) -> AppResult<Box<dyn Read + Send + Sync>> {
    Ok(ureq::get(url)
        .timeout(Duration::from_secs(10 * 60))
        .call()
        .map_err(unreachable)?
        .into_reader())
}

fn load(dir: &Path, source: &str) -> AppResult<ProductDatabase> {
    let _loading = LOADING.lock().unwrap_or_else(|e| e.into_inner());
    let mut json = String::new();
    fetch(&format!("{source}/{MANIFEST}"))?
        .take(MAX_MANIFEST)
        .read_to_string(&mut json)?;
    let manifest = Manifest::parse(&json)?;
    if let Ok(Some(current)) = status(&dir.join(DATABASE)) {
        if current.date >= manifest.date {
            return Ok(current);
        }
    }
    let data = fetch(&format!("{source}/{}", manifest.file))?;
    install(dir, data, &manifest)?.ok_or_else(damaged)
}

fn path(state: &AppState) -> PathBuf {
    state.dir.join(DATABASE)
}

pub async fn find_barcode(state: &AppState, barcode: String) -> AppResult<BarcodeMatch> {
    let barcode = barcode::normalize(&barcode);
    let (food, diet) = {
        let conn = state.conn()?;
        let food = match &barcode {
            Some(code) => food_with_barcode(&conn, code)?,
            None => None,
        };
        (food, chosen_diet(&conn)?)
    };
    let own_diet = food.as_ref().and_then(|food| food.diet);
    let found = match &barcode {
        Some(code) if food.is_none() => match open(&path(state))? {
            Some(conn) => find(&conn, code)?,
            None => None,
        },
        Some(code) => open(&path(state))
            .ok()
            .flatten()
            .and_then(|conn| find(&conn, code).ok().flatten()),
        None => None,
    };
    let labels = found.as_ref().map(|product| Labels {
        diet: own_diet.or(product.labels.diet),
        ..product.labels.clone()
    });
    let diet_check = match (own_diet, &found) {
        (Some(own), _) => diet.check(Some(own)),
        (None, Some(product)) => diet.answer(product.suits.answer(diet)),
        (None, None) if food.is_some() => diet.answer(None),
        (None, None) => None,
    };
    let product = found.filter(|_| food.is_none());
    Ok(BarcodeMatch {
        barcode,
        food,
        product,
        diet_check,
        labels,
        database: path(state).exists(),
    })
}

pub async fn product_database(state: &AppState) -> AppResult<Option<ProductDatabase>> {
    status(&path(state))
}

pub async fn load_products(state: &AppState) -> AppResult<ProductDatabase> {
    let dir = state.dir.clone();
    tauri::async_runtime::spawn_blocking(move || load(&dir, &source()))
        .await
        .map_err(|e| msg(e.to_string()))?
}

pub async fn delete_products(state: &AppState) -> AppResult<()> {
    let path = path(state);
    if path.exists() {
        std::fs::remove_file(path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::foods::{save_food, FoodInput};
    use crate::goals::{save_profile, ProfileInput};
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use sha2::{Digest, Sha256};
    use std::net::TcpListener;

    const CODE: &str = "4006381333931";

    struct Folder(PathBuf);

    impl Folder {
        fn new() -> Self {
            crate::init();
            let dir = std::env::temp_dir().join(format!("midori-{}", mid_core::util::new_id()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn files(&self) -> Vec<String> {
            let mut names: Vec<String> = std::fs::read_dir(&self.0)
                .unwrap()
                .map(|f| f.unwrap().file_name().into_string().unwrap())
                .collect();
            names.sort();
            names
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn packed(date: &str, format: i64) -> Vec<u8> {
        let folder = Folder::new();
        let path = folder.0.join("source.db");
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(&format!(
            "CREATE TABLE meta (date TEXT NOT NULL, products INTEGER NOT NULL);
             INSERT INTO meta VALUES ('{date}', 1);
             CREATE TABLE products (code INTEGER PRIMARY KEY, name TEXT NOT NULL, brand TEXT,
                portion_mg INTEGER, energy_kcal REAL NOT NULL, fat REAL NOT NULL, carbs REAL NOT NULL,
                protein REAL NOT NULL, saturated_fat REAL, sugar REAL, fibre REAL, salt REAL);
             INSERT INTO products VALUES ({CODE}, 'Hafer Riegel', 'Kornhof', 40000, 400, 10, 60, 12, 2, 20, NULL, 0);
             PRAGMA user_version = {format};"
        ))
        .unwrap();
        drop(conn);
        pack(&std::fs::read(&path).unwrap())
    }

    fn pack(data: &[u8]) -> Vec<u8> {
        let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
        encoder.write_all(data).unwrap();
        encoder.finish().unwrap()
    }

    fn manifest_json(date: &str, data: &[u8]) -> String {
        serde_json::json!({
            "format": 1, "date": date, "file": format!("products-{date}.db.gz"),
            "products": 1, "sha256": format!("{:x}", Sha256::digest(data)),
        })
        .to_string()
    }

    fn put(folder: &Folder, date: &str, data: &[u8]) -> AppResult<Option<ProductDatabase>> {
        let manifest = Manifest::parse(&manifest_json(date, data)).unwrap();
        install(&folder.0, data, &manifest)
    }

    fn serve(answers: Vec<(&'static str, Vec<u8>)>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for (path, body) in answers {
                let (mut stream, _) = listener.accept().unwrap();
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") {
                    let mut byte = [0];
                    stream.read_exact(&mut byte).unwrap();
                    request.push(byte[0]);
                }
                let found = request.starts_with(format!("GET {path} ").as_bytes());
                let status = if found { "200 OK" } else { "404 Not Found" };
                let head = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                stream.write_all(head.as_bytes()).unwrap();
                stream.write_all(&body).unwrap();
            }
        });
        url
    }

    fn state(folder: &Folder) -> AppState {
        AppState::new(
            mid_core::db::open_in_memory().unwrap(),
            folder.0.to_path_buf(),
        )
    }

    fn lookup(state: &AppState, code: &str) -> BarcodeMatch {
        tauri::async_runtime::block_on(find_barcode(state, code.into())).unwrap()
    }

    #[test]
    fn the_database_is_loaded_and_updated_only_when_newer() {
        let folder = Folder::new();
        let old = packed("2026-03-01", 1);
        let new = packed("2026-04-01", 1);
        let url = serve(vec![
            (
                "/products.json",
                manifest_json("2026-03-01", &old).into_bytes(),
            ),
            ("/products-2026-03-01.db.gz", old.clone()),
            (
                "/products.json",
                manifest_json("2026-03-01", &old).into_bytes(),
            ),
            (
                "/products.json",
                manifest_json("2026-04-01", &new).into_bytes(),
            ),
            ("/products-2026-04-01.db.gz", new),
            ("/gone", Vec::new()),
        ]);
        let first = load(&folder.0, &url).unwrap();
        assert_eq!(
            (first.date.as_str(), first.products, first.bytes > 0),
            ("2026-03-01", 1, true)
        );
        assert_eq!(load(&folder.0, &url).unwrap(), first);
        assert_eq!(load(&folder.0, &url).unwrap().date, "2026-04-01");
        assert!(load(&folder.0, &url).is_err());
        assert_eq!(folder.files(), ["products.db"]);
    }

    #[test]
    fn a_broken_download_keeps_the_old_database() {
        let folder = Folder::new();
        put(&folder, "2026-03-01", &packed("2026-03-01", 1)).unwrap();
        let good = packed("2026-04-01", 1);
        let manifest = Manifest::parse(&manifest_json("2026-04-01", &good)).unwrap();
        assert!(install(&folder.0, &good[1..], &manifest).is_err());
        for bad in [
            pack(b"no database"),
            b"no gzip".to_vec(),
            pack(b""),
            packed("2026-04-01", 2),
        ] {
            assert!(put(&folder, "2026-04-01", &bad).is_err());
        }
        assert_eq!(folder.files(), ["products.db"]);
        let kept = status(&folder.0.join(DATABASE)).unwrap().unwrap();
        assert_eq!(kept.date, "2026-03-01");
    }

    #[test]
    fn a_manifest_cannot_point_elsewhere() {
        let good = manifest_json("2026-03-01", b"x");
        assert!(Manifest::parse(&good).is_ok());
        for (from, to) in [
            ("products-2026-03-01.db.gz", "../midori.db"),
            ("products-2026-03-01.db.gz", "https://example.com/x"),
            ("\"format\":1", "\"format\":2"),
            ("\"date\":\"2026-03-01\"", "\"date\":\"2026-13-01\""),
        ] {
            let bad = good.replace(from, to);
            assert_ne!(bad, good, "{from}");
            assert!(Manifest::parse(&bad).is_err(), "{to}");
        }
        let hash = serde_json::from_str::<serde_json::Value>(&good).unwrap()["sha256"].clone();
        assert!(Manifest::parse(&good.replace(hash.as_str().unwrap(), "abc")).is_err());
    }

    #[test]
    fn own_foods_come_before_products() {
        let folder = Folder::new();
        let state = state(&folder);
        let nothing = lookup(&state, CODE);
        assert!(!nothing.database && nothing.food.is_none() && nothing.product.is_none());

        put(&folder, "2026-03-01", &packed("2026-03-01", 1)).unwrap();
        let product = lookup(&state, CODE).product.unwrap();
        assert_eq!(product.name, "Hafer Riegel");
        assert_eq!(product.portion_mg, Some(40_000));
        assert_eq!(product.nutrients.get("salt"), Some(&0.0));
        assert!(!product.nutrients.contains_key("fibre"));

        let food = FoodInput {
            id: None,
            name: "Mein Riegel".into(),
            brand: None,
            barcode: Some(CODE.into()),
            portion_name: None,
            portion_mg: None,
            diet: Some(Diet::Vegetarian),
            nutrients: Default::default(),
        };
        save_food(&state.conn().unwrap(), food).unwrap();
        let own = lookup(&state, CODE);
        assert_eq!(own.diet_check, None);
        assert_eq!(own.food.unwrap().name, "Mein Riegel");
        assert!(own.product.is_none() && own.database);

        assert_eq!(lookup(&state, "96385074").product, None);
        assert_eq!(lookup(&state, "123").barcode, None);
    }

    #[test]
    fn a_product_is_compared_with_the_diet() {
        let folder = Folder::new();
        let state = state(&folder);
        let database = folder.0.join(DATABASE);
        put(&folder, "2026-03-01", &packed("2026-03-01", 1)).unwrap();
        let choose = |diet| {
            let profile = ProfileInput {
                diet: Some(diet),
                ..Default::default()
            };
            save_profile(&state.conn().unwrap(), profile).unwrap();
        };
        let suits = |diet| {
            choose(diet);
            lookup(&state, CODE).diet_check.unwrap().suits
        };
        assert_eq!(suits(Diet::Vegan), None);
        assert_eq!(lookup(&state, "96385074").diet_check, None);

        Connection::open(&database)
            .unwrap()
            .execute_batch(
                "ALTER TABLE products ADD COLUMN vegan INTEGER;
                 ALTER TABLE products ADD COLUMN vegetarian INTEGER;
                 ALTER TABLE products ADD COLUMN pescetarian INTEGER;
                 UPDATE products SET vegan = 0, vegetarian = 2, pescetarian = 1;",
            )
            .unwrap();
        check(&database).unwrap();
        assert_eq!(suits(Diet::Vegan), Some(Answer::No));
        assert_eq!(suits(Diet::Vegetarian), Some(Answer::Maybe));
        assert_eq!(suits(Diet::Pescetarian), Some(Answer::Yes));
        choose(Diet::Omnivore);
        let found = lookup(&state, CODE);
        assert_eq!(found.diet_check, None);
        assert_eq!(found.product.unwrap().diet, None);

        let food = |id, diet| FoodInput {
            id,
            name: "Mein Riegel".into(),
            brand: None,
            barcode: Some(CODE.into()),
            portion_name: None,
            portion_mg: None,
            diet,
            nutrients: Default::default(),
        };
        let id = save_food(&state.conn().unwrap(), food(None, None)).unwrap();
        assert_eq!(suits(Diet::Vegetarian), Some(Answer::Maybe));
        assert!(lookup(&state, CODE).product.is_none());
        let known = food(Some(id), Some(Diet::Vegetarian));
        save_food(&state.conn().unwrap(), known).unwrap();
        assert_eq!(suits(Diet::Vegan), Some(Answer::No));
        assert_eq!(suits(Diet::Vegetarian), Some(Answer::Yes));
    }

    #[test]
    fn labels_belong_to_the_product_and_to_the_own_food() {
        let folder = Folder::new();
        let state = state(&folder);
        put(&folder, "2026-03-01", &packed("2026-03-01", 1)).unwrap();
        assert_eq!(lookup(&state, CODE).labels, Some(Labels::default()));
        assert_eq!(lookup(&state, "96385074").labels, None);

        Connection::open(folder.0.join(DATABASE))
            .unwrap()
            .execute_batch(
                "ALTER TABLE products ADD COLUMN vegan INTEGER;
                 ALTER TABLE products ADD COLUMN vegetarian INTEGER;
                 ALTER TABLE products ADD COLUMN allergens TEXT;
                 ALTER TABLE products ADD COLUMN traces TEXT;
                 ALTER TABLE products ADD COLUMN free_from TEXT;
                 UPDATE products SET vegan = 2, vegetarian = 1, allergens = 'gluten,milk', free_from = 'lactose';",
            )
            .unwrap();
        let labels = lookup(&state, CODE).labels.unwrap();
        assert_eq!(labels.diet, Some(Diet::Vegetarian));
        assert_eq!(labels.allergens, ["gluten", "milk"]);
        assert!(labels.traces.is_empty());
        assert_eq!(labels.free_from, ["lactose"]);

        let food = FoodInput {
            id: None,
            name: "Mein Riegel".into(),
            brand: None,
            barcode: Some(CODE.into()),
            portion_name: None,
            portion_mg: None,
            diet: Some(Diet::Vegan),
            nutrients: Default::default(),
        };
        save_food(&state.conn().unwrap(), food).unwrap();
        let own = lookup(&state, CODE).labels.unwrap();
        assert_eq!(own.diet, Some(Diet::Vegan));
        assert_eq!(own.allergens, labels.allergens);
    }

    #[test]
    fn a_damaged_database_is_reported_and_can_be_deleted() {
        let folder = Folder::new();
        let state = state(&folder);
        std::fs::write(folder.0.join(DATABASE), "broken").unwrap();
        let found = tauri::async_runtime::block_on(find_barcode(&state, CODE.into()));
        assert!(found.is_err());
        assert!(status(&path(&state)).is_err());
        tauri::async_runtime::block_on(delete_products(&state)).unwrap();
        assert_eq!(status(&path(&state)).unwrap(), None);
        assert!(folder.files().is_empty());
    }
}
