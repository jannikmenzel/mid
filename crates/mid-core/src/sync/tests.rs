use super::sealed::*;
use super::stores::*;
use super::webdav::*;
use super::*;
use crate::config::Untracked;
use crate::records;
use crate::seal::is_sealed;
use crate::testing::{self, TempDir};
use rusqlite::Connection;
use std::cell::RefCell;
use std::collections::HashMap;

const UNTRACKED: &[Untracked] = &[
    Untracked::Rows("seeded", "note LIKE 'price%'"),
    Untracked::Columns("items", &["tag"]),
];

#[derive(Default)]
struct Nas {
    files: RefCell<HashMap<String, (Vec<u8>, u32)>>,
    revision: RefCell<u32>,
}

impl Remote for Nas {
    fn get(&self, name: &str) -> AppResult<Option<Fetched>> {
        Ok(self.files.borrow().get(name).map(|(body, tag)| Fetched {
            body: body.clone(),
            etag: Some(format!("\"{tag}\"")),
        }))
    }

    fn put(&self, name: &str, body: &[u8], if_match: Option<&str>) -> AppResult<bool> {
        let mut files = self.files.borrow_mut();
        if let Some(expected) = if_match {
            let current = files.get(name).map(|(_, tag)| format!("\"{tag}\""));
            if current.as_deref() != Some(expected) {
                return Ok(false);
            }
        }
        let mut revision = self.revision.borrow_mut();
        *revision += 1;
        files.insert(name.into(), (body.to_vec(), *revision));
        Ok(true)
    }

    fn delete(&self, name: &str) -> AppResult<()> {
        self.files.borrow_mut().remove(name);
        Ok(())
    }
}

struct Device {
    app: AppState,
    state: State,
    _dir: TempDir,
}

impl Device {
    fn new(name: &str) -> Self {
        testing::init();
        let dir = TempDir::new(&format!("sync-{name}"));
        Self {
            app: AppState::new(
                crate::db::open_in_memory().unwrap(),
                dir.path().to_path_buf(),
            ),
            state: State::default(),
            _dir: dir,
        }
    }

    fn sync(&mut self, nas: &Nas, mode: Mode) -> Outcome {
        let app = self.app.clone();
        sync(
            &Database {
                state: &app,
                untracked: UNTRACKED,
            },
            nas,
            &mut self.state,
            mode,
        )
        .unwrap()
    }

    fn add(&self, name: &str) {
        testing::add_item(&self.app.conn().unwrap(), name);
    }

    fn accounts(&self) -> Vec<String> {
        testing::item_names(&self.app.conn().unwrap())
    }
}

#[test]
fn changes_travel_between_devices() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.add("Giro");
    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Uploaded);
    assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Conflict);
    assert_eq!(phone.sync(&nas, Mode::KeepRemote), Outcome::Downloaded);
    assert_eq!(phone.accounts(), vec!["Giro"]);

    phone.add("Kasse");
    assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Uploaded);
    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Downloaded);
    assert_eq!(mac.accounts(), vec!["Giro", "Kasse"]);
    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::UpToDate);
    assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::UpToDate);
}

#[test]
fn changes_on_both_sides_are_a_conflict_until_one_side_is_chosen() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.sync(&nas, Mode::Auto);
    phone.sync(&nas, Mode::Auto);
    mac.add("Mac");
    phone.add("Phone");
    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Uploaded);
    assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Conflict);
    assert_eq!(phone.accounts(), vec!["Phone"]);
    assert_eq!(phone.sync(&nas, Mode::KeepLocal), Outcome::Uploaded);
    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Downloaded);
    assert_eq!(mac.accounts(), vec!["Phone"]);
}

fn synced_pair(nas: &Nas) -> (Device, Device) {
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.add("Giro");
    mac.sync(nas, Mode::Auto);
    phone.sync(nas, Mode::KeepRemote);
    (mac, phone)
}

fn fetch_data(device: &Device, price: &str) {
    let conn = device.app.conn().unwrap();
    conn.execute("INSERT INTO seeded (note) VALUES (?1)", [price])
        .unwrap();
    conn.execute("UPDATE items SET tag = ?1", [price]).unwrap();
}

#[test]
fn fetched_data_gives_way_to_changes_on_the_server() {
    let nas = Nas::default();
    let (mut mac, mut phone) = synced_pair(&nas);
    mac.add("Mac");
    mac.sync(&nas, Mode::Auto);
    fetch_data(&phone, "price 1");
    assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Downloaded);
    assert_eq!(phone.accounts(), vec!["Giro", "Mac"]);
}

#[test]
fn changes_replace_data_that_was_only_fetched_on_the_server() {
    let nas = Nas::default();
    let (mut mac, mut phone) = synced_pair(&nas);
    fetch_data(&mac, "price 1");
    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Uploaded);
    phone.add("Phone");
    assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Uploaded);
    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Downloaded);
    assert_eq!(mac.accounts(), vec!["Giro", "Phone"]);
}

#[test]
fn data_fetched_on_both_sides_is_no_conflict() {
    let nas = Nas::default();
    let (mut mac, mut phone) = synced_pair(&nas);
    fetch_data(&mac, "price 1");
    fetch_data(&phone, "price 2");
    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Uploaded);
    assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Downloaded);
}

#[test]
fn changes_next_to_fetched_data_are_still_a_conflict() {
    let nas = Nas::default();
    let (mut mac, mut phone) = synced_pair(&nas);
    mac.add("Mac");
    fetch_data(&mac, "price 1");
    mac.sync(&nas, Mode::Auto);
    phone.add("Phone");
    fetch_data(&phone, "price 2");
    assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Conflict);
    assert_eq!(phone.accounts(), vec!["Giro", "Phone"]);
}

#[test]
fn a_manifest_without_content_stays_a_conflict() {
    let nas = Nas::default();
    let (mut mac, mut phone) = synced_pair(&nas);
    fetch_data(&mac, "price 1");
    mac.sync(&nas, Mode::Auto);
    let mut manifest = read_manifest(&nas).unwrap().0.unwrap();
    manifest.content = None;
    nas.put(MANIFEST, &serde_json::to_vec(&manifest).unwrap(), None)
        .unwrap();
    phone.add("Phone");
    assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Conflict);
}

#[test]
fn a_changed_manifest_stops_the_upload() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    mac.sync(&nas, Mode::Auto);
    mac.add("Giro");
    let tag = nas.files.borrow().get(MANIFEST).unwrap().1;
    nas.files.borrow_mut().get_mut(MANIFEST).unwrap().1 = tag + 100;
    let app = mac.app.clone();
    let local = Database {
        state: &app,
        untracked: UNTRACKED,
    };
    let fingerprint = local.fingerprint().unwrap();
    let (current, _) = read_manifest(&nas).unwrap();
    let before = nas.files.borrow().len();
    let outcome = upload(
        &local,
        &nas,
        &mut mac.state,
        (fingerprint, None),
        current.as_ref(),
        Some(format!("\"{tag}\"")),
    )
    .unwrap();
    assert_eq!(outcome, Outcome::Conflict);
    assert_eq!(nas.files.borrow().len(), before);
}

#[test]
fn a_late_upload_leaves_the_winning_snapshot_alone() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.sync(&nas, Mode::Auto);
    phone.sync(&nas, Mode::KeepRemote);
    let (stale, _) = read_manifest(&nas).unwrap();

    mac.add("Mac");
    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Uploaded);
    phone.add("Phone");
    let app = phone.app.clone();
    let local = Database {
        state: &app,
        untracked: UNTRACKED,
    };
    let fingerprint = local.fingerprint().unwrap();
    let outcome = upload(
        &local,
        &nas,
        &mut phone.state,
        (fingerprint, None),
        stale.as_ref(),
        None,
    )
    .unwrap();
    assert_eq!(outcome, Outcome::Conflict);

    let mut tablet = Device::new("tablet");
    assert_eq!(tablet.sync(&nas, Mode::KeepRemote), Outcome::Downloaded);
    assert_eq!(tablet.accounts(), vec!["Mac"]);
}

#[test]
fn an_older_state_on_the_server_is_a_conflict() {
    let nas = Nas::default();
    let (mut mac, mut phone) = synced_pair(&nas);
    let backup = nas.files.borrow().clone();
    mac.add("Kasse");
    mac.sync(&nas, Mode::Auto);
    phone.sync(&nas, Mode::Auto);
    *nas.files.borrow_mut() = backup;

    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Conflict);
    fetch_data(&mac, "price 1");
    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Conflict);
    assert_eq!(mac.accounts(), vec!["Giro", "Kasse"]);
    assert_eq!(mac.sync(&nas, Mode::KeepLocal), Outcome::Uploaded);
    assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Downloaded);
    assert_eq!(phone.accounts(), vec!["Giro", "Kasse"]);
}

#[test]
fn a_folder_that_was_emptied_keeps_counting() {
    let nas = Nas::default();
    let (mut mac, mut phone) = synced_pair(&nas);
    nas.files.borrow_mut().clear();
    mac.add("Kasse");
    assert_eq!(mac.sync(&nas, Mode::Auto), Outcome::Uploaded);
    assert_eq!(phone.sync(&nas, Mode::Auto), Outcome::Downloaded);
    assert_eq!(phone.accounts(), vec!["Giro", "Kasse"]);
}

#[test]
fn keeps_only_the_last_two_snapshots() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    for name in ["A", "B", "C", "D"] {
        mac.add(name);
        mac.sync(&nas, Mode::Auto);
    }
    let (manifest, _) = read_manifest(&nas).unwrap();
    let manifest = manifest.unwrap();
    let mut kept: Vec<String> = nas
        .files
        .borrow()
        .keys()
        .filter(|n| n.as_str() != MANIFEST)
        .cloned()
        .collect();
    kept.sort();
    let mut expected = vec![manifest.file.clone(), manifest.previous.clone().unwrap()];
    expected.sort();
    assert_eq!(kept, expected);
}

fn change_during_a_download(app: &AppState, local: &dyn Local) {
    let body = local.export().unwrap();
    for round in 0..40 {
        let before = local.fingerprint().unwrap();
        let name = format!("Late {round}");
        let writer = {
            let (app, name) = (app.clone(), name.clone());
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_micros(round * 100));
                testing::add_item(&app.conn().unwrap(), &name);
            })
        };
        let imported = local.import(&body, Some(&before)).unwrap();
        writer.join().unwrap();
        assert!(testing::item_names(&app.conn().unwrap()).contains(&name));
        if let Some((adopted, _)) = imported {
            assert_ne!(adopted, local.fingerprint().unwrap());
        }
    }
}

#[test]
fn a_change_during_a_download_is_kept_and_stays_unsynced() {
    let device = Device::new("mac");
    device.add("Giro");
    let state = &device.app;
    change_during_a_download(
        state,
        &Database {
            state,
            untracked: UNTRACKED,
        },
    );
    change_during_a_download(
        state,
        &Archive {
            state,
            skip: &[],
            untracked: UNTRACKED,
        },
    );
}

#[test]
fn fingerprint_ignores_row_order() {
    testing::init();
    let a = crate::db::open_in_memory().unwrap();
    let b = crate::db::open_in_memory().unwrap();
    for (conn, order) in [(&a, [(1, "x"), (2, "y")]), (&b, [(2, "y"), (1, "x")])] {
        for (id, name) in order {
            conn.execute(
                "INSERT INTO items (id, name) VALUES (?1, ?2)",
                rusqlite::params![id, name],
            )
            .unwrap();
        }
    }
    assert_eq!(fingerprint(&a).unwrap(), fingerprint(&b).unwrap());
    a.execute("UPDATE items SET name = 'z' WHERE id = 1", [])
        .unwrap();
    assert_ne!(fingerprint(&a).unwrap(), fingerprint(&b).unwrap());
}

#[test]
fn refuses_data_from_a_newer_app_version() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    mac.app
        .conn()
        .unwrap()
        .execute_batch("PRAGMA user_version = 999")
        .unwrap();
    mac.sync(&nas, Mode::Auto);
    let mut phone = Device::new("phone");
    let app = phone.app.clone();
    assert!(sync(
        &Database {
            state: &app,
            untracked: UNTRACKED
        },
        &nas,
        &mut phone.state,
        Mode::KeepRemote
    )
    .is_err());
}

#[test]
fn restores_into_a_database_file_another_connection_has_open() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    mac.add("Giro");
    mac.sync(&nas, Mode::Auto);

    let dir = TempDir::new("sync-file");
    let app = AppState::open(dir.path()).unwrap();
    let reader = crate::db::open(&dir.path().join("test-app.db")).unwrap();
    let mut state = State::default();
    let local = Database {
        state: &app,
        untracked: UNTRACKED,
    };
    assert_eq!(
        sync(&local, &nas, &mut state, Mode::KeepRemote).unwrap(),
        Outcome::Downloaded
    );
    assert_eq!(testing::item_names(&reader), vec!["Giro"]);
    let mode: String = app
        .conn()
        .unwrap()
        .query_row("PRAGMA journal_mode", [], |r| r.get(0))
        .unwrap();
    assert_eq!(mode, "wal");
    assert_eq!(
        sync(&local, &nas, &mut state, Mode::Auto).unwrap(),
        Outcome::UpToDate
    );
}

#[test]
fn archives_carry_files_and_keep_skipped_folders() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    let skip: &[&str] = &["cache"];
    let files = mac.app.files_dir();
    std::fs::create_dir_all(files.join("docs")).unwrap();
    std::fs::write(files.join("docs/a.txt"), "hello").unwrap();
    std::fs::create_dir_all(files.join("cache")).unwrap();
    std::fs::write(files.join("cache/big.bin"), "skip me").unwrap();
    mac.add("Giro");
    let app = mac.app.clone();
    let mac_local = Archive {
        state: &app,
        skip,
        untracked: UNTRACKED,
    };
    assert_eq!(
        sync(&mac_local, &nas, &mut mac.state, Mode::Auto).unwrap(),
        Outcome::Uploaded
    );

    let phone_files = phone.app.files_dir();
    std::fs::create_dir_all(phone_files.join("cache")).unwrap();
    std::fs::write(phone_files.join("cache/own.bin"), "mine").unwrap();
    let app = phone.app.clone();
    let phone_local = Archive {
        state: &app,
        skip,
        untracked: UNTRACKED,
    };
    assert_eq!(
        sync(&phone_local, &nas, &mut phone.state, Mode::KeepRemote).unwrap(),
        Outcome::Downloaded
    );
    assert_eq!(phone.accounts(), vec!["Giro"]);
    assert_eq!(
        std::fs::read_to_string(phone_files.join("docs/a.txt")).unwrap(),
        "hello"
    );
    assert!(!phone_files.join("cache/big.bin").exists());
    assert_eq!(
        std::fs::read_to_string(phone_files.join("cache/own.bin")).unwrap(),
        "mine"
    );
    assert_eq!(
        mac_local.fingerprint().unwrap(),
        phone_local.fingerprint().unwrap()
    );
}

#[test]
fn a_file_added_during_the_download_is_kept() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let phone = Device::new("phone");
    mac.add("Giro");
    let app = mac.app.clone();
    let local = Archive {
        state: &app,
        skip: &[],
        untracked: UNTRACKED,
    };
    sync(&local, &nas, &mut mac.state, Mode::Auto).unwrap();
    let body = fetch(&nas, &read_manifest(&nas).unwrap().0.unwrap()).unwrap();

    let local = Archive {
        state: &phone.app,
        skip: &[],
        untracked: UNTRACKED,
    };
    let before = local.fingerprint().unwrap();
    let file = phone.app.files_dir().join("invoice.pdf");
    std::fs::create_dir_all(phone.app.files_dir()).unwrap();
    std::fs::write(&file, "new").unwrap();
    assert!(local.import(&body, Some(&before)).unwrap().is_none());
    assert!(file.exists());
    assert!(phone.accounts().is_empty());
    let now = local.fingerprint().unwrap();
    assert!(local.import(&body, Some(&now)).unwrap().is_some());
    assert_eq!(phone.accounts(), vec!["Giro"]);
}

#[test]
fn archives_compare_files_but_not_untracked_data() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    let (mac_app, phone_app) = (mac.app.clone(), phone.app.clone());
    let on_mac = Archive {
        state: &mac_app,
        skip: &[],
        untracked: UNTRACKED,
    };
    let on_phone = Archive {
        state: &phone_app,
        skip: &[],
        untracked: UNTRACKED,
    };
    sync(&on_mac, &nas, &mut mac.state, Mode::Auto).unwrap();
    sync(&on_phone, &nas, &mut phone.state, Mode::KeepRemote).unwrap();

    mac.add("Mac");
    sync(&on_mac, &nas, &mut mac.state, Mode::Auto).unwrap();
    fetch_data(&phone, "price 1");
    assert_eq!(
        sync(&on_phone, &nas, &mut phone.state, Mode::Auto).unwrap(),
        Outcome::Downloaded
    );

    mac.add("Again");
    sync(&on_mac, &nas, &mut mac.state, Mode::Auto).unwrap();
    std::fs::create_dir_all(phone_app.files_dir()).unwrap();
    std::fs::write(phone_app.files_dir().join("a.txt"), "new").unwrap();
    assert_eq!(
        sync(&on_phone, &nas, &mut phone.state, Mode::Auto).unwrap(),
        Outcome::Conflict
    );
}

#[test]
fn forgetting_the_state_keeps_the_folder() {
    let dir = TempDir::new("sync-forget");
    save(
        dir.path(),
        SyncInput {
            url: "http://nas:5005/sync/app".into(),
            user: "sync".into(),
            password: Some("secret".into()),
            passphrase: None,
        },
    )
    .unwrap();
    let mut stored = load(dir.path()).unwrap();
    stored.state.version = 7;
    store(dir.path(), &stored).unwrap();
    forget_state(dir.path()).unwrap();
    let stored = load(dir.path()).unwrap();
    assert_eq!(stored.state.version, 0);
    assert_eq!(stored.config.url, "http://nas:5005/sync/app");
    assert!(info(&stored).needs_passphrase);
    assert!(stored.state.uses_open_folder());

    let mut stored = stored;
    stored.state.sealed = true;
    store(dir.path(), &stored).unwrap();
    forget_state(dir.path()).unwrap();
    assert!(!load(dir.path()).unwrap().state.uses_open_folder());
}

#[test]
fn the_password_stays_with_its_server() {
    crate::testing::init();
    let dir = TempDir::new("sync-server");
    let input = |url: &str, password: Option<&str>| SyncInput {
        url: url.into(),
        user: "sync".into(),
        password: password.map(String::from),
        passphrase: None,
    };
    assert!(save(dir.path(), input("http://dav.example.com/app", Some("pw"))).is_err());
    save(dir.path(), input("https://dav.example.com/app", Some("pw"))).unwrap();
    let moved = save(dir.path(), input("https://dav.example.com/other", None)).unwrap();
    assert!(moved.has_password);
    let elsewhere = save(dir.path(), input("https://other.example.com/app", None)).unwrap();
    assert!(!elsewhere.has_password);
    assert!(load(dir.path()).unwrap().config.password.is_empty());
}

#[test]
#[ignore]
fn webdav_against_a_real_server() {
    let env = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("{k} is not set"));
    let nas = WebDav::new(&Config {
        key: None,
        url: env("MID_SYNC_URL"),
        user: env("MID_SYNC_USER"),
        password: env("MID_SYNC_PASSWORD"),
    })
    .unwrap();
    let name = format!("probe-{}.txt", uuid::Uuid::new_v4());
    assert!(nas.get(&name).unwrap().is_none(), "missing file");
    assert!(nas.put(&name, b"one", None).unwrap(), "put");
    let first = nas.get(&name).unwrap().expect("get after put");
    assert_eq!(first.body, b"one");
    println!("etag: {:?}", first.etag);
    if let Some(tag) = &first.etag {
        assert!(
            nas.put(&name, b"two", Some(tag)).unwrap(),
            "put with current etag"
        );
        let honored = !nas.put(&name, b"three", Some(tag)).unwrap();
        println!("if-match honored: {honored}");
    }
    nas.delete(&name).unwrap();
    assert!(nas.get(&name).unwrap().is_none(), "deleted");
}

#[test]
#[ignore]
fn an_open_folder_is_encrypted_on_a_real_server() {
    let env = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("{k} is not set"));
    let mac = Device::new("mac");
    let dir = &mac.app.dir;
    let folder = format!("{}/{}", env("MID_SYNC_URL"), uuid::Uuid::new_v4());
    let input = |passphrase: Option<&str>| SyncInput {
        url: folder.clone(),
        user: env("MID_SYNC_USER"),
        password: Some(env("MID_SYNC_PASSWORD")),
        passphrase: passphrase.map(String::from),
    };
    save(dir, input(None)).unwrap();
    mac.add("Giro");
    let mut stored = load(dir).unwrap();
    let nas = WebDav::new(&stored.config).unwrap();
    let app = mac.app.clone();
    sync(&*local(&app), &nas, &mut stored.state, Mode::Auto).unwrap();
    store(dir, &stored).unwrap();
    let open = read_manifest(&nas).unwrap().0.unwrap().file;
    assert!(!is_sealed(&nas.get(&open).unwrap().unwrap().body));
    assert!(run(&app, Mode::Auto).is_err());

    assert!(save(dir, input(Some(PASSPHRASE))).unwrap().configured);
    run(&app, Mode::Auto).unwrap();
    assert!(nas.get(&open).unwrap().is_none());
    assert!(read_manifest(&nas).is_err());

    let phone = Device::new("phone");
    assert!(save(&phone.app.dir, input(Some("three green apples"))).is_err());
    save(&phone.app.dir, input(Some(PASSPHRASE))).unwrap();
    run(&phone.app, Mode::KeepRemote).unwrap();
    assert_eq!(phone.accounts(), vec!["Giro"]);
}

#[test]
fn creates_every_folder_of_the_address() {
    assert_eq!(
        folders("http://nas:5005/sync/demo"),
        vec!["http://nas:5005/sync/", "http://nas:5005/sync/demo/"]
    );
    assert!(folders("http://nas:5005").is_empty());
}

fn info_of(dir: &Path) -> SyncInfo {
    info(&load(dir).unwrap())
}

#[test]
fn saving_another_folder_starts_over() {
    testing::init();
    let temp = TempDir::new("sync-save");
    let dir = temp.path().to_path_buf();
    let input = |url: &str, password: Option<&str>| SyncInput {
        url: url.into(),
        user: "sync".into(),
        password: password.map(String::from),
        passphrase: None,
    };
    save(
        &dir,
        input("http://nas:5005/app-sync/demo/", Some("secret")),
    )
    .unwrap();
    let mut stored = load(&dir).unwrap();
    assert_eq!(stored.config.url, "http://nas:5005/app-sync/demo");
    stored.state.version = 4;
    store(&dir, &stored).unwrap();

    let info = save(&dir, input("http://nas:5005/app-sync/demo", None)).unwrap();
    assert!(info.has_password && !info.configured && !info.has_passphrase);
    let mut stored = load(&dir).unwrap();
    stored.config.key = Some(SealKey::new("three green pears").unwrap());
    keep_credentials(&dir, &stored.config).unwrap();
    assert!(info_of(&dir).configured);
    assert_eq!(load(&dir).unwrap().state.version, 4);

    save(&dir, input("http://nas:5005/other", None)).unwrap();
    assert_eq!(load(&dir).unwrap().state.version, 0);
    assert_eq!(load(&dir).unwrap().config.password, "secret");
    let file = std::fs::read_to_string(dir.join(CONFIG_FILE)).unwrap();
    assert!(!file.contains("secret") && !file.contains("\"user\""));
}

const TABLES: &[&str] = &["notes", "marks"];

fn records_sync(app: &AppState, remote: &dyn Remote, state: &mut State) -> AppResult<Outcome> {
    let local = Records {
        state: app,
        tables: TABLES,
    };
    sync(&local, remote, state, Mode::Auto)
}

impl Device {
    fn on_disk(name: &str) -> Self {
        testing::init();
        let dir = TempDir::new(&format!("sync-{name}"));
        Self {
            app: AppState::open(dir.path()).unwrap(),
            state: State::default(),
            _dir: dir,
        }
    }

    fn merge(&mut self, nas: &dyn Remote) -> Outcome {
        let app = self.app.clone();
        records_sync(&app, nas, &mut self.state).unwrap()
    }

    fn write(&self, id: &str, title: &str, updated_at: &str) {
        self.app
            .conn()
            .unwrap()
            .execute(
                "INSERT INTO notes (id, title, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(id) DO UPDATE SET title = ?2, updated_at = ?3, deleted = 0",
                [id, title, updated_at],
            )
            .unwrap();
    }

    fn remove(&self, id: &str) {
        assert!(records::tombstone(&self.app.conn().unwrap(), "notes", id, &[]).unwrap());
    }

    fn notes(&self) -> Vec<String> {
        self.app
            .conn()
            .unwrap()
            .prepare("SELECT title FROM notes WHERE deleted = 0 ORDER BY title")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    fn stamp_of(&self, id: &str) -> String {
        self.app
            .conn()
            .unwrap()
            .query_row("SELECT updated_at FROM notes WHERE id = ?1", [id], |r| {
                r.get(0)
            })
            .unwrap()
    }

    fn records_fingerprint(&self) -> String {
        Records {
            state: &self.app,
            tables: TABLES,
        }
        .fingerprint()
        .unwrap()
    }
}

const T1: &str = "2026-01-01T10:00:00.000Z";
const T2: &str = "2026-01-02T10:00:00.000Z";

type Hook<'a> = RefCell<Option<Box<dyn FnOnce() + 'a>>>;

struct Meddling<'a> {
    nas: &'a Nas,
    during_download: Hook<'a>,
    during_upload: Hook<'a>,
    losing: std::cell::Cell<u32>,
    broken_upload: bool,
}

impl<'a> Meddling<'a> {
    fn new(nas: &'a Nas) -> Self {
        Self {
            nas,
            during_download: RefCell::default(),
            during_upload: RefCell::default(),
            losing: Default::default(),
            broken_upload: false,
        }
    }
}

impl Remote for Meddling<'_> {
    fn get(&self, name: &str) -> AppResult<Option<Fetched>> {
        let found = self.nas.get(name)?;
        if name != MANIFEST {
            if let Some(hook) = self.during_download.borrow_mut().take() {
                hook();
            }
        }
        Ok(found)
    }

    fn put(&self, name: &str, body: &[u8], if_match: Option<&str>) -> AppResult<bool> {
        if self.broken_upload {
            return Err(msg("upload failed"));
        }
        if name == MANIFEST && self.losing.get() > 0 {
            self.losing.set(self.losing.get() - 1);
            return Ok(false);
        }
        if name != MANIFEST {
            if let Some(hook) = self.during_upload.borrow_mut().take() {
                hook();
            }
        }
        self.nas.put(name, body, if_match)
    }

    fn delete(&self, name: &str) -> AppResult<()> {
        self.nas.delete(name)
    }
}

fn publish(nas: &Nas, body: &[u8]) {
    let manifest = Manifest {
        folder: None,
        version: 1,
        file: "snapshot.db".into(),
        previous: None,
        sha256: sha256_hex(body),
        fingerprint: "other".into(),
        content: None,
        updated_at: now_ts(),
    };
    nas.put("snapshot.db", body, None).unwrap();
    nas.put(MANIFEST, &serde_json::to_vec(&manifest).unwrap(), None)
        .unwrap();
}

fn snapshot_at(version: usize, sql: &str) -> Vec<u8> {
    testing::init();
    let dir = TempDir::new("sync-old");
    let path = dir.path().join("old.db");
    let conn = Connection::open(&path).unwrap();
    crate::db::migrate(&conn, &testing::MIGRATIONS[..version]).unwrap();
    conn.execute_batch(sql).unwrap();
    drop(conn);
    std::fs::read(path).unwrap()
}

fn uploaded(nas: &Nas) -> (TempDir, Connection) {
    let (manifest, _) = read_manifest(nas).unwrap();
    let dir = TempDir::new("sync-uploaded");
    let path = dir.path().join("snapshot.db");
    std::fs::write(&path, &nas.files.borrow()[&manifest.unwrap().file].0).unwrap();
    let conn = Connection::open(&path).unwrap();
    (dir, conn)
}

fn backups(device: &Device, prefix: &str) -> usize {
    std::fs::read_dir(device.app.dir.join("backups")).map_or(0, |entries| {
        entries
            .filter(|e| {
                let name = e.as_ref().unwrap().file_name();
                name.to_string_lossy().starts_with(prefix)
            })
            .count()
    })
}

#[test]
fn edits_on_both_devices_are_merged() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.write("a", "Mac", T1);
    assert_eq!(mac.merge(&nas), Outcome::Uploaded);
    phone.write("b", "Phone", T1);
    assert_eq!(phone.merge(&nas), Outcome::Downloaded);
    assert_eq!(mac.merge(&nas), Outcome::Downloaded);
    assert_eq!(mac.notes(), vec!["Mac", "Phone"]);
    assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
    assert_eq!(mac.merge(&nas), Outcome::UpToDate);
    assert_eq!(phone.merge(&nas), Outcome::UpToDate);
}

#[test]
fn choosing_a_side_merges_like_auto() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.write("a", "Mac", T1);
    mac.merge(&nas);
    phone.write("b", "Phone", T1);
    for mode in [Mode::KeepLocal, Mode::KeepRemote] {
        let app = phone.app.clone();
        let local = Records {
            state: &app,
            tables: TABLES,
        };
        let outcome = sync(&local, &nas, &mut phone.state, mode).unwrap();
        assert_ne!(outcome, Outcome::Conflict);
        assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
    }
}

#[test]
fn a_deleted_record_stays_deleted() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.write("a", "Gone", T1);
    mac.merge(&nas);
    phone.merge(&nas);
    mac.remove("a");
    mac.merge(&nas);
    phone.write("b", "Other", T2);
    phone.merge(&nas);
    mac.merge(&nas);
    assert_eq!(mac.notes(), vec!["Other"]);
    assert_eq!(phone.notes(), vec!["Other"]);
}

#[test]
fn a_newer_edit_beats_an_older_delete() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.write("a", "First", T1);
    mac.merge(&nas);
    phone.merge(&nas);
    mac.remove("a");
    let later = records::stamp(Some(&mac.stamp_of("a")));
    phone.write("a", "Revived", &later);
    mac.merge(&nas);
    phone.merge(&nas);
    mac.merge(&nas);
    assert_eq!(mac.notes(), vec!["Revived"]);
    assert_eq!(phone.notes(), vec!["Revived"]);
}

#[test]
fn a_tie_gives_the_same_result_on_both_sides() {
    for (first, second) in [("Apple", "Banana"), ("Banana", "Apple")] {
        let nas = Nas::default();
        let mut mac = Device::new("mac");
        let mut phone = Device::new("phone");
        mac.write("a", first, T1);
        phone.write("a", second, T1);
        mac.merge(&nas);
        phone.merge(&nas);
        mac.merge(&nas);
        assert_eq!(mac.notes(), vec!["Banana"]);
        assert_eq!(phone.notes(), vec!["Banana"]);
        assert_eq!(mac.records_fingerprint(), phone.records_fingerprint());
    }
}

#[test]
fn a_tombstone_wins_a_tie() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.write("a", "Zulu", T1);
    phone.write("a", "Alpha", T1);
    phone
        .app
        .conn()
        .unwrap()
        .execute("UPDATE notes SET deleted = 1", [])
        .unwrap();
    mac.merge(&nas);
    phone.merge(&nas);
    mac.merge(&nas);
    assert!(mac.notes().is_empty() && phone.notes().is_empty());
    assert_eq!(mac.records_fingerprint(), phone.records_fingerprint());
}

#[test]
fn linked_records_arrive_together() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.write("a", "Parent", T1);
    mac.app
        .conn()
        .unwrap()
        .execute(
            "INSERT INTO marks (id, note_id, updated_at) VALUES ('m', 'a', ?1)",
            [T1],
        )
        .unwrap();
    mac.merge(&nas);
    let app = phone.app.clone();
    let local = Records {
        state: &app,
        tables: &["marks", "notes"],
    };
    assert_eq!(
        sync(&local, &nas, &mut phone.state, Mode::Auto).unwrap(),
        Outcome::Downloaded
    );
    assert_eq!(phone.notes(), vec!["Parent"]);
}

#[test]
fn a_lost_race_is_retried() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.merge(&nas);
    phone.merge(&nas);
    mac.write("a", "Mac", T1);
    phone.write("b", "Phone", T1);
    let remote = Meddling::new(&nas);
    *remote.during_upload.borrow_mut() = Some(Box::new(|| {
        phone.merge(&nas);
    }));
    assert_eq!(mac.merge(&remote), Outcome::Downloaded);
    drop(remote);
    assert_eq!(mac.notes(), vec!["Mac", "Phone"]);
    phone.merge(&nas);
    assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
}

#[test]
fn races_lost_after_a_merge_are_finished_later() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.write("a", "Mac", T1);
    mac.merge(&nas);
    phone.write("b", "Phone", T1);
    let remote = Meddling::new(&nas);
    remote.losing.set(3);
    assert_eq!(phone.merge(&remote), Outcome::Downloaded);
    assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
    assert_ne!(phone.state.fingerprint, Some(phone.records_fingerprint()));
    assert_eq!(phone.merge(&nas), Outcome::Uploaded);
    mac.merge(&nas);
    assert_eq!(mac.notes(), vec!["Mac", "Phone"]);
}

#[test]
fn races_lost_without_a_merge_are_an_error() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    mac.write("a", "Mac", T1);
    let remote = Meddling::new(&nas);
    remote.losing.set(3);
    let app = mac.app.clone();
    assert!(records_sync(&app, &remote, &mut mac.state).is_err());
    assert_eq!(mac.state.fingerprint, None);
}

#[test]
fn a_failed_upload_keeps_the_merged_records() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.write("a", "Mac", T1);
    mac.merge(&nas);
    phone.write("b", "Phone", T1);
    let remote = Meddling {
        broken_upload: true,
        ..Meddling::new(&nas)
    };
    let app = phone.app.clone();
    assert!(records_sync(&app, &remote, &mut phone.state).is_err());
    assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
    assert_eq!(phone.merge(&nas), Outcome::Uploaded);
}

#[test]
fn an_edit_during_the_download_is_not_lost() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.write("a", "Mac", T1);
    mac.merge(&nas);
    let app = phone.app.clone();
    let remote = Meddling::new(&nas);
    *remote.during_download.borrow_mut() = Some(Box::new(|| {
        app.conn()
            .unwrap()
            .execute(
                "INSERT INTO notes (id, title, updated_at) VALUES ('b', 'Late', ?1)",
                [T2],
            )
            .unwrap();
    }));
    phone.merge(&remote);
    assert_eq!(phone.notes(), vec!["Late", "Mac"]);
    mac.merge(&nas);
    assert_eq!(mac.notes(), vec!["Late", "Mac"]);
}

#[test]
fn the_same_version_with_other_data_is_merged() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.merge(&nas);
    phone.merge(&nas);
    let before = nas.files.borrow().clone();
    mac.write("a", "Mac", T1);
    mac.merge(&nas);
    *nas.files.borrow_mut() = before;
    phone.write("b", "Phone", T1);
    phone.merge(&nas);
    assert_eq!(
        read_manifest(&nas).unwrap().0.unwrap().version,
        mac.state.version
    );
    assert_eq!(mac.merge(&nas), Outcome::Downloaded);
    assert_eq!(mac.notes(), vec!["Mac", "Phone"]);
    phone.merge(&nas);
    assert_eq!(phone.notes(), vec!["Mac", "Phone"]);
}

#[test]
fn settings_stay_on_the_device() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    let set = |device: &Device, key: &str, value: &str| {
        crate::settings::set(&device.app.conn().unwrap(), key, value).unwrap();
    };
    let get = |device: &Device, key: &str| {
        crate::settings::get(&device.app.conn().unwrap(), key).unwrap()
    };
    set(&mac, "api_token", "only-on-the-mac");
    mac.add("Unlisted");
    set(&phone, "language", "de");
    mac.write("a", "Mac", T1);
    mac.merge(&nas);
    phone.merge(&nas);
    assert_eq!(get(&phone, "api_token"), None);
    assert_eq!(get(&phone, "language"), Some("de".into()));
    assert!(phone.accounts().is_empty());
    assert_eq!(get(&mac, "api_token"), Some("only-on-the-mac".into()));

    for (_, (body, _)) in nas.files.borrow().iter() {
        let found = |needle: &[u8]| body.windows(needle.len()).any(|w| w == needle);
        assert!(!found(b"only-on-the-mac"));
        assert!(!found(b"Unlisted"));
    }
    let (_dir, snapshot) = uploaded(&nas);
    for table in ["settings", "items", "seeded"] {
        let rows: i64 = snapshot
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 0, "{table}");
    }

    set(&mac, "theme", "dark");
    assert_eq!(mac.merge(&nas), Outcome::UpToDate);
}

#[test]
fn a_merge_leaves_a_backup() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::on_disk("phone");
    crate::settings::set(&phone.app.conn().unwrap(), "language", "de").unwrap();
    mac.write("a", "Mac", T1);
    mac.merge(&nas);
    phone.write("b", "Phone", T1);
    phone.merge(&nas);
    assert_eq!(backups(&phone, "test-app-before-merge-"), 1);
    let file = std::fs::read_dir(phone.app.dir.join("backups"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let backup = Connection::open(file).unwrap();
    let notes: i64 = backup
        .query_row("SELECT COUNT(*) FROM notes", [], |r| r.get(0))
        .unwrap();
    assert_eq!(notes, 1, "taken before the merge");
    assert_eq!(
        crate::settings::get(&backup, "language").unwrap(),
        Some("de".into())
    );

    mac.merge(&nas);
    phone.state = State::default();
    phone.merge(&nas);
    assert_eq!(
        backups(&phone, "test-app-before-merge-"),
        1,
        "nothing changed"
    );
}

#[test]
fn an_older_snapshot_is_migrated_before_merging() {
    let nas = Nas::default();
    publish(
        &nas,
        &snapshot_at(
            3,
            "INSERT INTO notes (id, title, updated_at) VALUES ('a', 'Old', '2026-01-01T10:00:00.000Z')",
        ),
    );
    let mut phone = Device::on_disk("phone");
    assert_eq!(phone.merge(&nas), Outcome::Downloaded);
    assert_eq!(phone.notes(), vec!["Old"]);
    assert!(!phone.app.dir.join("sync-merge").exists());
    assert_eq!(backups(&phone, "test-app-before-migration-"), 0);
}

#[test]
fn a_bad_snapshot_changes_nothing() {
    let newer = snapshot_at(4, "PRAGMA user_version = 999");
    let garbage = b"not a database".to_vec();
    let missing_column = snapshot_at(4, "ALTER TABLE notes DROP COLUMN title");
    let view = snapshot_at(
        4,
        "DROP TABLE marks; CREATE VIEW marks AS SELECT id, id AS note_id, updated_at, deleted FROM notes",
    );
    let failing_migration = snapshot_at(3, "ALTER TABLE notes ADD COLUMN pinned INTEGER");
    for body in [newer, garbage, missing_column, view, failing_migration] {
        let nas = Nas::default();
        publish(&nas, &body);
        let mut phone = Device::on_disk("phone");
        phone.write("b", "Phone", T1);
        let app = phone.app.clone();
        assert!(records_sync(&app, &nas, &mut phone.state).is_err());
        assert_eq!(phone.notes(), vec!["Phone"]);
        assert_eq!(phone.state, State::default());
        assert!(!phone.app.dir.join("sync-merge").exists());
        assert_eq!(backups(&phone, "test-app-before-"), 0);
    }
}

#[test]
fn a_damaged_download_is_refused() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    mac.write("a", "Mac", T1);
    mac.merge(&nas);
    let file = read_manifest(&nas).unwrap().0.unwrap().file;
    nas.files.borrow_mut().get_mut(&file).unwrap().0.push(0);
    let mut phone = Device::new("phone");
    let app = phone.app.clone();
    assert!(records_sync(&app, &nas, &mut phone.state).is_err());
    assert!(phone.notes().is_empty());
}

#[test]
fn three_devices_converge() {
    let nas = Nas::default();
    let mut devices = [
        Device::new("mac"),
        Device::new("phone"),
        Device::new("tablet"),
    ];
    for (i, device) in devices.iter_mut().enumerate() {
        device.write(&format!("own-{i}"), &format!("Own {i}"), T1);
        device.write(
            "shared",
            &format!("Shared {i}"),
            &format!("2026-01-0{}T10:00:00.000Z", 3 - i),
        );
    }
    for i in [2, 0, 1] {
        devices[i].merge(&nas);
    }
    devices[1].remove("own-0");
    devices[2].write("own-2", "Edited", T2);
    for _ in 0..2 {
        for device in devices.iter_mut() {
            device.merge(&nas);
        }
    }
    let fingerprint = devices[0].records_fingerprint();
    for device in devices.iter_mut() {
        assert_eq!(device.notes(), vec!["Edited", "Own 1", "Shared 0"]);
        assert_eq!(device.records_fingerprint(), fingerprint);
        assert_eq!(device.merge(&nas), Outcome::UpToDate);
    }
}

#[test]
fn many_records_are_merged() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.app
        .conn()
        .unwrap()
        .execute(
            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000)
             INSERT INTO notes (id, title, updated_at) SELECT 'n' || i, 'Ünï 🌙 \"; --' || i, ?1 FROM n",
            [T1],
        )
        .unwrap();
    mac.merge(&nas);
    phone.merge(&nas);
    assert_eq!(phone.notes(), mac.notes());
    assert_eq!(phone.records_fingerprint(), mac.records_fingerprint());
}

#[test]
fn a_restored_older_database_does_not_overwrite_the_server() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    mac.write("a", "Mac", T1);
    mac.merge(&nas);
    mac.app
        .conn()
        .unwrap()
        .execute("DELETE FROM notes", [])
        .unwrap();
    assert_eq!(mac.merge(&nas), Outcome::Downloaded);
    assert_eq!(mac.notes(), vec!["Mac"]);
    let (_dir, snapshot) = uploaded(&nas);
    let rows: i64 = snapshot
        .query_row("SELECT COUNT(*) FROM notes", [], |r| r.get(0))
        .unwrap();
    assert_eq!(rows, 1);
}

struct WritesAfterTheFingerprint<'a> {
    inner: Records<'a>,
    pending: std::cell::Cell<bool>,
}

impl Local for WritesAfterTheFingerprint<'_> {
    fn snapshot_name(&self, version: u64, id: &str) -> String {
        self.inner.snapshot_name(version, id)
    }

    fn fingerprint(&self) -> AppResult<String> {
        let fingerprint = self.inner.fingerprint()?;
        if self.pending.take() {
            self.inner.state.conn()?.execute(
                "INSERT INTO notes (id, title, updated_at) VALUES ('b', 'Late', ?1)",
                [T2],
            )?;
        }
        Ok(fingerprint)
    }

    fn export(&self) -> AppResult<Vec<u8>> {
        self.inner.export()
    }

    fn snapshot(&self, fingerprint: String) -> AppResult<(Vec<u8>, String)> {
        self.inner.snapshot(fingerprint)
    }

    fn merges(&self) -> bool {
        true
    }

    fn merge(&self, bytes: &[u8]) -> AppResult<bool> {
        self.inner.merge(bytes)
    }
}

#[test]
fn the_manifest_describes_the_uploaded_bytes() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    mac.write("a", "Mac", T1);
    let app = mac.app.clone();
    let local = WritesAfterTheFingerprint {
        inner: Records {
            state: &app,
            tables: TABLES,
        },
        pending: std::cell::Cell::new(true),
    };
    sync(&local, &nas, &mut mac.state, Mode::Auto).unwrap();
    let (_dir, snapshot) = uploaded(&nas);
    let manifest = read_manifest(&nas).unwrap().0.unwrap();
    let mut tables: Vec<String> = TABLES.iter().map(|t| t.to_string()).collect();
    tables.sort();
    assert_eq!(
        manifest.fingerprint,
        hash_tables(&snapshot, &tables, &[]).unwrap()
    );
    assert_eq!(mac.state.fingerprint, Some(manifest.fingerprint));
}

#[test]
fn snapshot_names_from_the_manifest_are_checked() {
    for name in [
        "a/b.db",
        "a\\b.db",
        "..",
        "x..db",
        "%2e%2e.db",
        "a?b.db",
        "a#b.db",
    ] {
        for (file, previous) in [(name, None), ("ok.db", Some(name))] {
            let nas = Nas::default();
            let manifest = Manifest {
                folder: None,
                version: 1,
                file: file.into(),
                previous: previous.map(String::from),
                sha256: String::new(),
                fingerprint: "other".into(),
                content: None,
                updated_at: now_ts(),
            };
            nas.put(MANIFEST, &serde_json::to_vec(&manifest).unwrap(), None)
                .unwrap();
            let error = read_manifest(&nas).unwrap_err().to_string();
            assert!(error.contains("file name"), "{name}: {error}");
            let mut mac = Device::new("mac");
            let app = mac.app.clone();
            assert!(sync(
                &Database {
                    state: &app,
                    untracked: UNTRACKED
                },
                &nas,
                &mut mac.state,
                Mode::Auto
            )
            .is_err());
            assert_eq!(nas.files.borrow().len(), 1);
        }
    }
}

#[test]
fn merge_backups_are_made_once_a_day_and_seven_are_kept() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::on_disk("phone");
    let dir = phone.app.dir.join("backups");
    std::fs::create_dir_all(&dir).unwrap();
    for day in 1..=8 {
        let old = format!("test-app-before-merge-2020010{day}-120000000.db");
        std::fs::write(dir.join(old), "").unwrap();
    }
    for (i, title) in ["One", "Two", "Three"].iter().enumerate() {
        mac.write(&format!("n{i}"), title, T1);
        mac.merge(&nas);
        assert_eq!(phone.merge(&nas), Outcome::Downloaded);
    }
    assert_eq!(backups(&phone, "test-app-before-merge-"), 7);
    assert_eq!(backups(&phone, "test-app-before-merge-2020"), 6);
}

#[test]
fn leftovers_of_a_sync_are_removed_for_records_only() {
    testing::init();
    let dir = TempDir::new("sync-leftovers");
    let names = [
        "sync-export.db",
        "sync-export.db-journal",
        "sync-export.db-wal",
        "sync-export.db-shm",
        "sync-merge/test-app.db",
    ];
    std::fs::create_dir_all(dir.path().join("sync-merge")).unwrap();
    for name in names {
        std::fs::write(dir.path().join(name), "private").unwrap();
    }
    let left = || names.iter().filter(|n| dir.path().join(n).exists()).count();
    drop(AppState::open(dir.path()).unwrap());
    remove_leftovers(dir.path(), &SyncKind::Database { untracked: &[] });
    remove_leftovers(
        dir.path(),
        &SyncKind::Archive {
            skip: &[],
            untracked: &[],
        },
    );
    assert_eq!(left(), names.len());
    remove_leftovers(dir.path(), &SyncKind::records(TABLES));
    assert_eq!(left(), 0);
    assert!(!dir.path().join("sync-merge").exists());
    assert!(dir.path().join("test-app.db").exists());
}

fn listed_files(conn: &Connection) -> AppResult<Vec<SyncFile>> {
    Ok(conn
        .prepare("SELECT id, title FROM notes WHERE deleted = 0 AND id LIKE 'f%'")?
        .query_map([], |r| {
            Ok(SyncFile {
                id: r.get(0)?,
                sha256: r.get(1)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

fn with_files(app: &AppState) -> RecordsWithFiles<'_> {
    RecordsWithFiles {
        records: Records {
            state: app,
            tables: TABLES,
        },
        list: listed_files,
    }
}

impl Device {
    fn attach(&self, id: &str, content: &[u8], stamp: &str) {
        self.write(id, &sha256_hex(content), stamp);
        std::fs::create_dir_all(self.app.files_dir()).unwrap();
        std::fs::write(self.app.files_dir().join(id), content).unwrap();
    }

    fn exchange(&mut self, remote: &dyn Remote) -> AppResult<Outcome> {
        let app = self.app.clone();
        sync(&with_files(&app), remote, &mut self.state, Mode::Auto)
    }

    fn file(&self, id: &str) -> Option<Vec<u8>> {
        std::fs::read(self.app.files_dir().join(id)).ok()
    }
}

#[test]
fn files_travel_once_and_leave_with_their_record() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.attach("f1", b"pixels", T1);
    assert_eq!(mac.exchange(&nas).unwrap(), Outcome::Uploaded);
    let revision = |nas: &Nas| nas.files.borrow()["file-f1"].1;
    let first = revision(&nas);
    assert_eq!(phone.exchange(&nas).unwrap(), Outcome::Downloaded);
    assert_eq!(phone.file("f1").unwrap(), b"pixels");
    phone.write("a", "Phone", T1);
    phone.exchange(&nas).unwrap();
    mac.exchange(&nas).unwrap();
    assert_eq!(revision(&nas), first);

    records::tombstone(&mac.app.conn().unwrap(), "notes", "f1", &[]).unwrap();
    mac.exchange(&nas).unwrap();
    assert!(!nas.files.borrow().contains_key("file-f1"));
    assert_eq!(mac.file("f1"), None);
    phone.exchange(&nas).unwrap();
    assert_eq!(phone.file("f1"), None);
}

#[test]
fn a_file_that_is_missing_or_altered_is_left_out() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.attach("f1", b"pixels", T1);
    mac.attach("f2", b"more", T1);
    mac.write("f/../x", "odd", T1);
    mac.exchange(&nas).unwrap();
    nas.files.borrow_mut().remove("file-f2");
    nas.put("file-f1", b"other", None).unwrap();
    phone.exchange(&nas).unwrap();
    assert_eq!(phone.file("f1"), None);
    assert_eq!(phone.file("f2"), None);
    nas.put("file-f1", b"pixels", None).unwrap();
    assert_eq!(phone.exchange(&nas).unwrap(), Outcome::Downloaded);
    assert_eq!(phone.file("f1").unwrap(), b"pixels");
}

#[test]
fn files_are_sent_again_when_the_folder_was_emptied() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    mac.attach("f1", b"pixels", T1);
    mac.exchange(&nas).unwrap();
    nas.files.borrow_mut().clear();
    mac.exchange(&nas).unwrap();
    assert!(nas.files.borrow().contains_key("file-f1"));
}

#[test]
fn a_device_sends_its_files_again_after_another_one_filled_an_empty_folder() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.attach("f1", b"pixels", T1);
    mac.exchange(&nas).unwrap();
    phone.exchange(&nas).unwrap();
    std::fs::remove_file(phone.app.files_dir().join("f1")).unwrap();
    nas.files.borrow_mut().clear();
    phone.exchange(&nas).unwrap();
    assert!(!nas.files.borrow().contains_key("file-f1"));
    mac.exchange(&nas).unwrap();
    assert!(nas.files.borrow().contains_key("file-f1"));
}

struct Picky(Nas);

impl Remote for Picky {
    fn get(&self, name: &str) -> AppResult<Option<Fetched>> {
        self.0.get(name)
    }

    fn put(&self, name: &str, body: &[u8], if_match: Option<&str>) -> AppResult<bool> {
        if name == "file-f1" {
            return Err(msg("too large"));
        }
        self.0.put(name, body, if_match)
    }

    fn delete(&self, name: &str) -> AppResult<()> {
        self.0.delete(name)
    }
}

#[test]
fn a_file_the_server_refuses_does_not_hold_back_the_rest() {
    let nas = Picky(Nas::default());
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.write("a", "Words", T1);
    mac.attach("f1", b"pixels", T1);
    mac.attach("f2", b"more", T2);
    assert!(mac.exchange(&nas).is_err());
    phone.exchange(&nas).unwrap();
    assert!(phone.notes().contains(&"Words".to_string()));
    assert_eq!(phone.file("f2").unwrap(), b"more");
}

#[test]
fn a_damaged_encrypted_file_is_left_out() {
    let mut mac = Device::new("mac");
    let folder = sealed(&Nas::default(), &SealKey::new("three green pears").unwrap());
    mac.attach("f1", b"pixels", T1);
    mac.attach("f2", b"more", T2);
    mac.exchange(&folder).unwrap();
    folder.remote.put("file-f1", b"junk", None).unwrap();
    let mut phone = Device::new("phone");
    assert_eq!(phone.exchange(&folder).unwrap(), Outcome::Downloaded);
    assert_eq!(phone.file("f1"), None);
    assert_eq!(phone.file("f2").unwrap(), b"more");
}

fn sealed(nas: &Nas, key: &SealKey) -> Sealed<Nas> {
    Sealed {
        remote: Nas {
            files: RefCell::new(nas.files.borrow().clone()),
            revision: RefCell::new(*nas.revision.borrow()),
        },
        key: key.clone(),
        open_folder: false,
    }
}

#[test]
fn an_encrypted_folder_shows_nothing_but_the_manifest() {
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    let (key, moved) = unlock(
        &Nas::default(),
        None,
        &State::default(),
        "three green pears",
    )
    .unwrap();
    assert!(moved);
    let folder = sealed(&Nas::default(), &key);
    mac.write("a", "Private words", T1);
    mac.attach("f1", b"private pixels", T1);
    mac.exchange(&folder).unwrap();
    for (name, (body, _)) in folder.remote.files.borrow().iter() {
        let text = String::from_utf8_lossy(body);
        assert!(!text.contains("rivate"), "{name}");
        assert!(!text.contains("SQLite"), "{name}");
    }
    let (second, moved) =
        unlock(&folder.remote, None, &State::default(), "three green pears").unwrap();
    assert!(moved);
    let on_phone = Sealed {
        remote: folder.remote,
        key: second,
        open_folder: false,
    };
    phone.exchange(&on_phone).unwrap();
    assert!(phone.notes().contains(&"Private words".to_string()));
    assert_eq!(phone.file("f1").unwrap(), b"private pixels");
}

#[test]
fn a_wrong_passphrase_and_altered_data_change_nothing() {
    let mut mac = Device::new("mac");
    let key = SealKey::new("three green pears").unwrap();
    let folder = sealed(&Nas::default(), &key);
    mac.write("a", "Mac", T1);
    mac.exchange(&folder).unwrap();
    assert!(unlock(
        &folder.remote,
        None,
        &State::default(),
        "three green apples"
    )
    .is_err());

    let mut phone = Device::new("phone");
    phone.write("b", "Phone", T1);
    let stranger = SealKey::new("three green apples").unwrap();
    let before = folder.remote.files.borrow().clone();
    let other = Sealed {
        remote: folder.remote,
        key: stranger,
        open_folder: false,
    };
    assert!(phone.exchange(&other).is_err());
    assert_eq!(*other.remote.files.borrow(), before);

    let folder = Sealed {
        remote: other.remote,
        key,
        open_folder: false,
    };
    for (name, (body, _)) in folder.remote.files.borrow_mut().iter_mut() {
        if name != MANIFEST {
            let last = body.len() - 1;
            body[last] ^= 1;
        }
    }
    assert!(phone.exchange(&folder).is_err());
    assert_eq!(phone.notes(), vec!["Phone"]);
}

#[test]
fn unencrypted_data_is_refused_when_a_passphrase_is_set() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    mac.write("a", "Mac", T1);
    mac.exchange(&nas).unwrap();
    assert!(unlock(&nas, None, &State::default(), "three green pears").is_err());
    let folder = sealed(&nas, &SealKey::new("three green pears").unwrap());
    assert!(Device::new("phone").exchange(&folder).is_err());
}

const PASSPHRASE: &str = "three green pears";

impl Device {
    fn seal_and_sync(&mut self, folder: Nas, mode: Mode) -> (AppResult<Outcome>, Nas) {
        let (key, moved) = unlock(&folder, None, &self.state, PASSPHRASE).unwrap();
        if moved {
            self.state = State::default();
        }
        let remote = Sealed {
            remote: folder,
            key,
            open_folder: self.state.uses_open_folder(),
        };
        let app = self.app.clone();
        let local = Database {
            state: &app,
            untracked: UNTRACKED,
        };
        let outcome = sync_sealed(&local, &remote, &mut self.state, mode);
        (outcome, remote.remote)
    }
}

fn shows_nothing(nas: &Nas) {
    for (name, (body, _)) in nas.files.borrow().iter() {
        let hidden = if name == MANIFEST {
            envelope(body).is_some()
        } else {
            is_sealed(body)
        };
        assert!(hidden, "{name}");
    }
}

#[test]
fn a_passphrase_encrypts_the_folder_in_use() {
    let nas = Nas::default();
    let (mut mac, mut phone) = synced_pair(&nas);
    mac.add("Kasse");
    mac.sync(&nas, Mode::Auto);
    assert_eq!(nas.files.borrow().len(), 3);

    let (outcome, nas) = mac.seal_and_sync(nas, Mode::Auto);
    assert_eq!(outcome.unwrap(), Outcome::UpToDate);
    shows_nothing(&nas);
    assert_eq!(nas.files.borrow().len(), 2);
    assert!(mac.state.sealed);

    let (outcome, nas) = phone.seal_and_sync(nas, Mode::Auto);
    assert_eq!(outcome.unwrap(), Outcome::Downloaded);
    assert_eq!(phone.accounts(), vec!["Giro", "Kasse"]);
    shows_nothing(&nas);
}

#[test]
fn unsynced_changes_are_encrypted_right_away() {
    let nas = Nas::default();
    let (mut mac, _) = synced_pair(&nas);
    mac.add("Kasse");
    let (outcome, nas) = mac.seal_and_sync(nas, Mode::Auto);
    assert_eq!(outcome.unwrap(), Outcome::Uploaded);
    shows_nothing(&nas);
}

#[test]
fn a_conflict_comes_before_the_encryption() {
    let nas = Nas::default();
    let (mut mac, mut phone) = synced_pair(&nas);
    mac.add("Mac");
    mac.sync(&nas, Mode::Auto);
    phone.add("Phone");
    let (outcome, nas) = phone.seal_and_sync(nas, Mode::Auto);
    assert_eq!(outcome.unwrap(), Outcome::Conflict);
    assert!(!phone.state.sealed);
    let (outcome, nas) = phone.seal_and_sync(nas, Mode::KeepRemote);
    assert_eq!(outcome.unwrap(), Outcome::Downloaded);
    assert_eq!(phone.accounts(), vec!["Giro", "Mac"]);
    shows_nothing(&nas);
}

#[test]
fn records_in_an_open_folder_are_merged_and_encrypted() {
    let nas = Nas::default();
    let mut mac = Device::new("mac");
    let mut phone = Device::new("phone");
    mac.write("a", "Mac", T1);
    mac.merge(&nas);
    phone.merge(&nas);
    mac.write("b", "New", T1);
    mac.merge(&nas);
    phone.write("c", "Phone", T1);
    let remote = Sealed {
        remote: nas,
        key: SealKey::new(PASSPHRASE).unwrap(),
        open_folder: true,
    };
    let app = phone.app.clone();
    let local = Records {
        state: &app,
        tables: TABLES,
    };
    sync_sealed(&local, &remote, &mut phone.state, Mode::Auto).unwrap();
    for title in ["Mac", "New", "Phone"] {
        assert!(phone.notes().contains(&title.to_string()));
    }
    shows_nothing(&remote.remote);
}

#[test]
fn an_encrypted_folder_never_goes_back_to_open_data() {
    let open = Nas::default();
    let (mut mac, _) = synced_pair(&open);
    let (_, nas) = mac.seal_and_sync(open, Mode::Auto);
    nas.files.borrow_mut().clear();
    let (_other, _) = synced_pair(&nas);
    assert!(unlock(&nas, None, &mac.state, PASSPHRASE).is_err());
    assert!(!mac.state.uses_open_folder());
}

#[test]
fn released_versions_cannot_read_an_encrypted_manifest() {
    let nas = Nas::default();
    let (mut mac, _) = synced_pair(&nas);
    let (_, nas) = mac.seal_and_sync(nas, Mode::Auto);
    assert!(read_manifest(&nas).is_err());
    let mut old = Device::new("old");
    old.add("Old");
    let app = old.app.clone();
    let local = Database {
        state: &app,
        untracked: UNTRACKED,
    };
    for mode in [Mode::Auto, Mode::KeepLocal, Mode::KeepRemote] {
        assert!(sync(&local, &nas, &mut old.state, mode).is_err());
    }
    shows_nothing(&nas);
}
