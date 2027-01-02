use super::*;
use crate::notes::{list_notes, list_versions, save_note};
use crate::testing::Folder;

fn stamp_of(conn: &Connection, path: &str) -> String {
    row(conn, "notes", &id_of(path))
        .unwrap()
        .unwrap()
        .updated_at
}

fn from_server(conn: &Connection, path: &str, text: &str, at: &str, deleted: bool) {
    let text = if deleted { "" } else { text };
    put_note(conn, path, text, "phone", Some(at)).unwrap();
    conn.execute(
        "UPDATE notes SET deleted = ?2 WHERE id = ?1",
        params![id_of(path), deleted],
    )
    .unwrap();
}

const LATER: &str = "2999-01-01T00:00:00.000Z";
const EARLY: &str = "2000-01-01T00:00:00.000Z";

#[test]
fn changes_of_other_apps_are_taken_in_with_a_version() {
    let folder = Folder::new();
    folder.put("a.md", "one");
    let conn = folder.open();
    let before = stamp_of(&conn, "a.md");
    let first = refresh(&conn).unwrap();
    assert_eq!(refresh(&conn).unwrap(), first);
    assert_eq!(stamp_of(&conn, "a.md"), before);
    folder.put("a.md", "two, longer");
    folder.put("b.md", "b");
    assert_ne!(refresh(&conn).unwrap().revision, first.revision);
    assert!(stamp_of(&conn, "a.md") > before);
    let kept = list_versions(&conn, "a.md".into()).unwrap();
    assert_eq!(
        (kept[0].text.as_str(), kept[0].origin),
        ("one", "other_app")
    );
    std::fs::remove_file(folder.0.join("b.md")).unwrap();
    refresh(&conn).unwrap();
    assert_eq!(list_notes(&conn).unwrap(), ["a.md"]);
}

#[test]
fn many_missing_files_are_not_taken_for_deleted() {
    let folder = Folder::new();
    for i in 0..20 {
        folder.put(&format!("N/{i}.md"), "text");
    }
    folder.put("a.md", "a");
    let state = folder.state();
    std::fs::rename(folder.0.join("N"), folder.0.join(".away")).unwrap();
    assert_eq!(refresh(&state.conn().unwrap()).unwrap().missing, 20);
    assert!(before_sync(&state).is_err());
    assert_eq!(list_notes(&state.conn().unwrap()).unwrap().len(), 21);
    std::fs::rename(folder.0.join(".away"), folder.0.join("N")).unwrap();
    assert_eq!(refresh(&state.conn().unwrap()).unwrap().missing, 0);
    std::fs::remove_dir_all(folder.0.join("N")).unwrap();
    accept_missing(&state.conn().unwrap()).unwrap();
    assert_eq!(list_notes(&state.conn().unwrap()).unwrap(), ["a.md"]);
}

#[test]
fn many_missing_attachments_can_be_accepted() {
    let folder = Folder::new();
    for i in 0..20 {
        folder.put(&format!("m/{i}.png"), &format!("pixels {i}"));
    }
    folder.put("a.md", "a");
    let state = folder.state();
    before_sync(&state).unwrap();
    std::fs::rename(folder.0.join("m"), folder.0.join(".away")).unwrap();
    assert!(before_sync(&state).is_err());
    assert_eq!(refresh(&state.conn().unwrap()).unwrap().missing, 20);
    folder.put("a.md", "still taken in");
    refresh(&state.conn().unwrap()).unwrap();
    assert_ne!(
        row(&state.conn().unwrap(), "notes", &id_of("a.md"))
            .unwrap()
            .unwrap()
            .sha256,
        hash(b"a")
    );
    assert_eq!(for_sync(&state.conn().unwrap()).unwrap().len(), 20);
    assert_eq!(accept_missing(&state.conn().unwrap()).unwrap().missing, 0);
    before_sync(&state).unwrap();
    assert!(for_sync(&state.conn().unwrap()).unwrap().is_empty());
    assert_eq!(list_notes(&state.conn().unwrap()).unwrap(), ["a.md"]);
}

fn backdate(path: &Path) {
    let file = std::fs::File::options().write(true).open(path).unwrap();
    file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000_000))
        .unwrap();
}

#[test]
fn a_file_that_comes_back_is_not_deleted_again() {
    let folder = Folder::new();
    folder.put("a.md", "text");
    folder.put("p.png", "pixels");
    folder.put("z.md", "z");
    for name in ["a.md", "p.png"] {
        backdate(&folder.0.join(name));
    }
    let state = folder.state();
    before_sync(&state).unwrap();
    for name in ["a.md", "p.png"] {
        std::fs::rename(folder.0.join(name), folder.0.join(format!(".{name}"))).unwrap();
    }
    before_sync(&state).unwrap();
    assert_eq!(list_notes(&state.conn().unwrap()).unwrap(), ["z.md"]);
    for name in ["a.md", "p.png"] {
        std::fs::rename(folder.0.join(format!(".{name}")), folder.0.join(name)).unwrap();
    }
    for _ in 0..2 {
        before_sync(&state).unwrap();
        after_sync(&state).unwrap();
    }
    assert_eq!(folder.text("a.md").unwrap(), "text");
    assert_eq!(folder.text("p.png").unwrap(), "pixels");
    let conn = state.conn().unwrap();
    assert_eq!(list_notes(&conn).unwrap(), ["a.md", "z.md"]);
    assert_eq!(for_sync(&conn).unwrap().len(), 1);
}

#[test]
fn one_file_that_cannot_be_written_does_not_stop_the_others() {
    let folder = Folder::new();
    folder.put("a.md", "a");
    folder.put("b.md/c.md", "c");
    let state = folder.state();
    {
        let conn = state.conn().unwrap();
        from_server(&conn, "b.md", "blocked by a folder", LATER, false);
        from_server(&conn, "d.md", "d", LATER, false);
    }
    assert!(after_sync(&state).is_err());
    assert_eq!(folder.text("d.md").unwrap(), "d");
    folder.put("a.md", "edited elsewhere");
    refresh(&state.conn().unwrap()).unwrap();
    let conn = state.conn().unwrap();
    assert!(list_versions(&conn, "a.md".into())
        .unwrap()
        .iter()
        .any(|version| version.text == "a"));
}

#[test]
fn a_folder_that_is_gone_stops_everything() {
    let folder = Folder::new();
    folder.put("a.md", "a");
    let state = folder.state();
    std::fs::remove_dir_all(&folder.0).unwrap();
    assert!(refresh(&state.conn().unwrap()).is_err());
    assert!(before_sync(&state).is_err());
    assert_eq!(list_notes(&state.conn().unwrap()).unwrap(), ["a.md"]);
}

#[test]
fn notes_from_the_server_reach_the_folder() {
    let folder = Folder::new();
    folder.put("a.md", "old");
    folder.put("c.md", "c");
    let conn = folder.open();
    from_server(&conn, "a.md", "new", LATER, false);
    from_server(&conn, "Deep/b.md", "b", LATER, false);
    from_server(&conn, "c.md", "", LATER, true);
    from_server(&conn, "../evil.md", "x", LATER, false);
    refresh(&conn).unwrap();
    assert_eq!(folder.text("a.md").unwrap(), "new");
    assert_eq!(folder.text("Deep/b.md").unwrap(), "b");
    assert!(folder.text("c.md").is_none());
    assert!(!folder.0.parent().unwrap().join("evil.md").exists());
}

#[test]
fn an_edit_on_disk_survives_an_arriving_change() {
    let folder = Folder::new();
    folder.put("a.md", "base");
    let conn = folder.open();
    from_server(&conn, "a.md", "theirs", "2026-01-01T00:00:00.000Z", false);
    folder.put("a.md", "mine, longer");
    refresh(&conn).unwrap();
    assert_eq!(folder.text("a.md").unwrap(), "mine, longer");
    let kept = list_versions(&conn, "a.md".into()).unwrap();
    assert!(kept.iter().any(|version| version.text == "theirs"));
}

#[test]
fn a_file_changed_on_two_devices_leaves_the_lost_text_in_the_history() {
    let folder = Folder::new();
    folder.put("a.md", "base");
    let conn = folder.open();
    for text in ["one, longer", "mine, even longer"] {
        folder.put("a.md", text);
        refresh(&conn).unwrap();
    }
    conn.execute(
        "UPDATE notes SET text = 'theirs', sha256 = ?1, origin = 'files:other', updated_at = ?2",
        [hash(b"theirs"), LATER.to_string()],
    )
    .unwrap();
    refresh(&conn).unwrap();
    assert_eq!(folder.text("a.md").unwrap(), "theirs");
    let kept = list_versions(&conn, "a.md".into()).unwrap();
    assert_eq!(
        (kept[0].text.as_str(), kept[0].origin),
        ("mine, even longer", "other_app")
    );
}

#[test]
fn a_folder_emptied_by_another_device_disappears() {
    let folder = Folder::new();
    folder.put("N/Deep/a.md", "a");
    folder.put("M/b.md", "b");
    folder.put("M/note.txt", "x");
    let conn = folder.open();
    from_server(&conn, "N/Deep/a.md", "", LATER, true);
    from_server(&conn, "M/b.md", "", LATER, true);
    refresh(&conn).unwrap();
    assert!(!folder.0.join("N").exists());
    assert!(folder.0.join("M/note.txt").exists());
}

#[test]
fn a_second_device_with_the_same_notes_keeps_the_newer_text() {
    let folder = Folder::new();
    let conn = folder.open();
    from_server(&conn, "a.md", "server", LATER, false);
    from_server(&conn, "b.md", "server", EARLY, false);
    folder.put("a.md", "local");
    folder.put("b.md", "local");
    refresh(&conn).unwrap();
    assert_eq!(folder.text("a.md").unwrap(), "server");
    assert_eq!(folder.text("b.md").unwrap(), "local");
    for (path, lost) in [("a.md", "local"), ("b.md", "server")] {
        let kept = list_versions(&conn, path.into()).unwrap();
        assert!(kept.iter().any(|version| version.text == lost), "{path}");
    }
}

#[test]
fn a_file_that_is_not_utf8_is_left_alone() {
    let folder = Folder::new();
    std::fs::write(folder.0.join("old.md"), [0x66, 0xfc]).unwrap();
    let conn = folder.open();
    refresh(&conn).unwrap();
    assert!(list_notes(&conn).unwrap().is_empty());
    assert_eq!(
        std::fs::read(folder.0.join("old.md")).unwrap(),
        [0x66, 0xfc]
    );
}

#[test]
fn attachments_are_listed_with_their_place_and_arrive_there() {
    let folder = Folder::new();
    folder.put("m/a.png", "one");
    let state = folder.state();
    before_sync(&state).unwrap();
    let listed = for_sync(&state.conn().unwrap()).unwrap();
    assert_eq!(listed[0].path, Some(folder.0.join("m/a.png")));
    let sha256 = hash(b"two");
    let file = Entry {
        path: "m/a.png".into(),
        size: 3,
        modified: 0,
    };
    put_attachment(&state.conn().unwrap(), &file, &sha256, LATER).unwrap();
    let wanted = for_sync(&state.conn().unwrap()).unwrap();
    assert_eq!(
        (wanted[0].id.as_str(), &wanted[0].path),
        (sha256.as_str(), &None)
    );
    after_sync(&state).unwrap();
    assert_eq!(folder.text("m/a.png").unwrap(), "one", "not arrived yet");
    std::fs::create_dir_all(state.files_dir()).unwrap();
    std::fs::write(state.files_dir().join(&sha256), "two").unwrap();
    after_sync(&state).unwrap();
    assert_eq!(folder.text("m/a.png").unwrap(), "two");
    assert!(!state.files_dir().exists());
    before_sync(&state).unwrap();
    assert_eq!(for_sync(&state.conn().unwrap()).unwrap().len(), 1);
}

#[test]
fn saving_twice_in_a_row_keeps_one_version() {
    let folder = Folder::new();
    folder.put("a.md", "0");
    let conn = folder.open();
    let mut base = hash(b"0");
    for text in ["1", "2", "3"] {
        base = save_note(&conn, "a.md".into(), text.into(), base)
            .unwrap()
            .version;
    }
    let kept = list_versions(&conn, "a.md".into()).unwrap();
    assert_eq!(
        kept.iter().map(|v| v.text.as_str()).collect::<Vec<_>>(),
        ["0"]
    );
}
