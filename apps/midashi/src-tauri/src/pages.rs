use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};

use mid_core::records::tombstone;
use mid_core::util::{clean, new_id, now_ts};
use mid_core::{msg, settings, tr, AppResult, AppState};
use rusqlite::{Connection, OptionalExtension, Row};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::rows::{begin, ids, missing_page, put};
use crate::search::DATABASE;
use crate::spaces;
use crate::transfer::relink;
use crate::types;
use crate::values::{self, PageValue, Values};
use crate::views;

const MAX_TITLE: usize = 500;
pub const MAX_TEXT: usize = 5_000_000;

static ASSISTANT: AtomicBool = AtomicBool::new(false);

pub fn write_as_assistant() {
    ASSISTANT.store(true, Ordering::Relaxed);
}

fn device(conn: &Connection) -> AppResult<String> {
    if let Some(id) = settings::get(conn, "device")? {
        return Ok(id);
    }
    let id = new_id();
    settings::set(conn, "device", &id)?;
    Ok(id)
}

fn origin(conn: &Connection) -> AppResult<String> {
    let device = device(conn)?;
    if ASSISTANT.load(Ordering::Relaxed) {
        return Ok(format!("mcp:{device}"));
    }
    Ok(device)
}

#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
pub struct PageSummary {
    pub id: String,
    pub title: String,
    pub icon: Option<String>,
    pub type_id: Option<String>,
    pub space_id: String,
    pub created_at: String,
    pub changed_at: String,
    pub trashed_at: Option<String>,
    pub unlisted: bool,
    pub narrow: bool,
}

#[derive(Debug, Serialize)]
pub struct Page {
    #[serde(flatten)]
    pub summary: PageSummary,
    pub markdown: String,
    pub version: Option<String>,
    pub values: Vec<PageValue>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
pub struct NewPage {
    pub title: String,
    pub icon: Option<String>,
    pub type_id: Option<String>,
    pub markdown: Option<String>,
    pub space_id: Option<String>,
    pub values: Option<Values>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
pub struct PageChange {
    pub id: String,
    pub title: Option<String>,
    pub icon: Option<String>,
    pub type_id: Option<String>,
    pub space_id: Option<String>,
    pub unlisted: Option<bool>,
    pub narrow: Option<bool>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Saved {
    pub saved: bool,
    pub version: Option<String>,
    pub markdown: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Version {
    pub id: i64,
    pub markdown: String,
    pub origin: &'static str,
    pub written_at: String,
}

pub const SUMMARY: &str = "SELECT p.id, p.title, p.icon,
        (SELECT t.id FROM types t WHERE t.id = p.type_id AND t.deleted = 0),
        p.space_id, p.created_at, MAX(p.updated_at, COALESCE(b.updated_at, '')) AS changed_at, p.trashed_at,
        p.unlisted, p.narrow
    FROM pages p LEFT JOIN bodies b ON b.id = p.id AND b.deleted = 0
    WHERE p.deleted = 0";

pub fn summary(row: &Row) -> rusqlite::Result<PageSummary> {
    Ok(PageSummary {
        id: row.get(0)?,
        title: row.get(1)?,
        icon: row.get(2)?,
        type_id: row.get(3)?,
        space_id: row.get(4)?,
        created_at: row.get(5)?,
        changed_at: row.get(6)?,
        trashed_at: row.get(7)?,
        unlisted: row.get(8)?,
        narrow: row.get(9)?,
    })
}

pub fn find(conn: &Connection, id: &str) -> AppResult<Option<PageSummary>> {
    Ok(conn
        .query_row(&format!("{SUMMARY} AND p.id = ?1"), [id], summary)
        .optional()?)
}

fn body(conn: &Connection, id: &str) -> AppResult<Option<(String, String)>> {
    Ok(conn
        .query_row(
            "SELECT markdown, updated_at FROM bodies WHERE id = ?1 AND deleted = 0",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

pub fn clean_icon(icon: Option<String>) -> AppResult<Option<String>> {
    let icon = clean(icon);
    let part = |text: &str| {
        !text.is_empty()
            && text
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    };
    let valid = icon.as_deref().is_none_or(|icon| {
        let (name, color) = icon.split_once(':').unwrap_or((icon, "neutral"));
        icon.len() <= 60 && part(name) && part(color)
    });
    if valid {
        return Ok(icon);
    }
    Err(msg(tr!(
        "This is not the name of an icon",
        "Das ist kein Name eines Symbols"
    )))
}

fn clean_title(title: &str) -> String {
    title
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_TITLE)
        .collect()
}

fn check_text(markdown: &str) -> AppResult<()> {
    if markdown.len() > MAX_TEXT {
        return Err(msg(tr!("This page is too long", "Diese Seite ist zu lang")));
    }
    Ok(())
}

pub fn list_pages(
    conn: &Connection,
    space_id: Option<String>,
    trashed: bool,
) -> AppResult<Vec<PageSummary>> {
    let filter = if trashed { "IS NOT NULL" } else { "IS NULL" };
    let order = if trashed {
        "p.trashed_at"
    } else {
        "changed_at"
    };
    Ok(conn
        .prepare(&format!(
            "{SUMMARY} AND p.trashed_at {filter} AND (?1 IS NULL OR p.space_id = ?1)
             ORDER BY {order} DESC, p.id"
        ))?
        .query_map([space_id], summary)?
        .collect::<Result<_, _>>()?)
}

pub fn get_page(conn: &Connection, id: String) -> AppResult<Page> {
    let summary = find(conn, &id)?.ok_or_else(missing_page)?;
    let (markdown, version) = match body(conn, &id)? {
        Some((markdown, version)) => (markdown, Some(version)),
        None => (String::new(), None),
    };
    let values = values::of_page(conn, &id, summary.type_id.as_deref())?;
    Ok(Page {
        summary,
        markdown,
        version,
        values,
    })
}

fn template(conn: &Connection, type_id: &str) -> AppResult<String> {
    Ok(conn
        .query_row(
            "SELECT template FROM types WHERE id = ?1 AND deleted = 0",
            [type_id],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_default())
}

pub fn create_page(conn: &Connection, input: NewPage) -> AppResult<String> {
    let tx = begin(conn)?;
    let id = insert(&tx, &new_id(), input)?;
    tx.commit()?;
    Ok(id)
}

pub fn insert(conn: &Connection, id: &str, input: NewPage) -> AppResult<String> {
    let type_id = clean(input.type_id);
    let space_id = match &type_id {
        Some(type_id) => types::space_of(conn, type_id)?,
        None => spaces::or_first(conn, input.space_id)?,
    };
    let markdown = match (input.markdown, &type_id) {
        (Some(markdown), _) => markdown,
        (None, Some(type_id)) => template(conn, type_id)?,
        (None, None) => String::new(),
    };
    check_text(&markdown)?;
    put(
        conn,
        "pages",
        id,
        &[
            ("title", &clean_title(&input.title)),
            ("icon", &clean_icon(input.icon)?),
            ("type_id", &type_id),
            ("space_id", &space_id),
            ("created_at", &now_ts()),
        ],
    )?;
    put_body(conn, id, &markdown)?;
    for (property, value) in input.values.unwrap_or_default() {
        values::set(conn, id, &property, value)?;
    }
    Ok(id.to_string())
}

pub fn duplicate_page(conn: &Connection, id: String) -> AppResult<String> {
    let tx = begin(conn)?;
    let page = find(&tx, &id)?.ok_or_else(missing_page)?;
    if page.trashed_at.is_some() {
        return Err(msg(tr!(
            "This page is in the trash. Restore it first.",
            "Diese Seite liegt im Papierkorb. Stelle sie zuerst wieder her."
        )));
    }
    let text = body(&tx, &id)?.map(|(text, _)| text).unwrap_or_default();
    let copy = new_id();
    let mut blocks: HashMap<String, String> = HashMap::new();
    let markdown = relink(&text, |target| {
        let block = target.strip_prefix(DATABASE)?;
        let fresh = blocks.entry(block.into()).or_insert_with(new_id);
        Some(format!("{DATABASE}{fresh}"))
    });
    for (from, to) in &blocks {
        views::copy_block(&tx, from, to)?;
    }
    let title = match page.title.as_str() {
        "" => String::new(),
        title => tr!("{title} (copy)", "{title} (Kopie)"),
    };
    put(
        &tx,
        "pages",
        &copy,
        &[
            ("title", &clean_title(&title)),
            ("icon", &page.icon),
            ("type_id", &page.type_id),
            ("space_id", &page.space_id),
            ("created_at", &now_ts()),
            ("unlisted", &page.unlisted),
            ("narrow", &page.narrow),
        ],
    )?;
    put_body(&tx, &copy, &markdown)?;
    for (property, value) in values::raw_of(&tx, &id)? {
        if !value.is_null() {
            values::write(&tx, &copy, &property, Some(&value))?;
        }
    }
    tx.commit()?;
    Ok(copy)
}

pub fn put_body(conn: &Connection, id: &str, markdown: &str) -> AppResult<()> {
    check_text(markdown)?;
    put(
        conn,
        "bodies",
        id,
        &[("markdown", &markdown), ("origin", &origin(conn)?)],
    )?;
    Ok(())
}

pub fn update_page(conn: &Connection, input: PageChange) -> AppResult<()> {
    let tx = begin(conn)?;
    let current = find(&tx, &input.id)?.ok_or_else(missing_page)?;
    let title = input
        .title
        .map_or(current.title, |title| clean_title(&title));
    let icon = match input.icon {
        Some(icon) => clean_icon(Some(icon))?,
        None => current.icon,
    };
    let mut space_id = match clean(input.space_id) {
        Some(id) => spaces::or_first(&tx, Some(id))?,
        None => current.space_id.clone(),
    };
    let type_id = match input.type_id {
        Some(type_id) => clean(Some(type_id)),
        None => current.type_id.filter(|_| space_id == current.space_id),
    };
    if let Some(type_id) = &type_id {
        space_id = types::space_of(&tx, type_id)?;
    }
    put(
        &tx,
        "pages",
        &input.id,
        &[
            ("title", &title),
            ("icon", &icon),
            ("type_id", &type_id),
            ("space_id", &space_id),
            ("created_at", &current.created_at),
            ("unlisted", &input.unlisted.unwrap_or(current.unlisted)),
            ("narrow", &input.narrow.unwrap_or(current.narrow)),
        ],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn save_body(
    conn: &Connection,
    id: String,
    markdown: String,
    base: Option<String>,
) -> AppResult<Saved> {
    write_body(conn, &id, markdown, base.as_deref(), &origin(conn)?)
}

fn write_body(
    conn: &Connection,
    id: &str,
    markdown: String,
    base: Option<&str>,
    origin: &str,
) -> AppResult<Saved> {
    check_text(&markdown)?;
    let tx = begin(conn)?;
    let current = body(&tx, id)?;
    if let Some((text, version)) = &current {
        if *text == markdown {
            return Ok(Saved {
                saved: true,
                version: Some(version.clone()),
                markdown: None,
            });
        }
        if base != Some(version.as_str()) {
            return Ok(Saved {
                saved: false,
                version: Some(version.clone()),
                markdown: Some(text.clone()),
            });
        }
    } else if base.is_some() || find(&tx, id)?.is_none() {
        return Err(missing_page());
    }
    let version = put(
        &tx,
        "bodies",
        id,
        &[("markdown", &markdown), ("origin", &origin)],
    )?;
    tx.commit()?;
    Ok(Saved {
        saved: true,
        version: Some(version),
        markdown: None,
    })
}

pub fn append_page(conn: &Connection, id: String, markdown: String) -> AppResult<Saved> {
    let page = get_page(conn, id)?;
    if page.summary.trashed_at.is_some() {
        return Err(msg(tr!(
            "This page is in the trash. Restore it first.",
            "Diese Seite liegt im Papierkorb. Stelle sie zuerst wieder her."
        )));
    }
    let addition = markdown.trim_matches('\n');
    if addition.trim().is_empty() {
        return Err(msg(tr!("The text is missing", "Der Text fehlt")));
    }
    let text = match page.markdown.trim_end() {
        "" => format!("{addition}\n"),
        text => format!("{text}\n\n{addition}\n"),
    };
    save_body(conn, page.summary.id, text, page.version)
}

fn set_trashed(conn: &Connection, id: &str, trashed_at: Option<String>) -> AppResult<()> {
    let tx = begin(conn)?;
    let page = find(&tx, id)?.ok_or_else(missing_page)?;
    put(
        &tx,
        "pages",
        id,
        &[
            ("title", &page.title),
            ("space_id", &page.space_id),
            ("created_at", &page.created_at),
            ("trashed_at", &trashed_at),
        ],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn trash_page(conn: &Connection, id: String) -> AppResult<()> {
    set_trashed(conn, &id, Some(now_ts()))
}

pub fn restore_page(conn: &Connection, id: String) -> AppResult<()> {
    set_trashed(conn, &id, None)
}

pub fn remove(conn: &Connection, id: &str) -> AppResult<()> {
    let trashed = find(conn, id)?.ok_or_else(missing_page)?.trashed_at;
    if trashed.is_none() {
        return Err(msg(tr!(
            "Move the page to the trash first",
            "Verschiebe die Seite zuerst in den Papierkorb"
        )));
    }
    for value in ids(
        conn,
        "SELECT id FROM page_values WHERE page_id = ?1 AND deleted = 0",
        id,
    )? {
        tombstone(conn, "page_values", &value, &[])?;
    }
    let text = body(conn, id)?.map(|(text, _)| text).unwrap_or_default();
    tombstone(conn, "bodies", id, &[])?;
    tombstone(conn, "pages", id, &[])?;
    crate::views::drop_blocks(conn, &text)?;
    conn.execute("DELETE FROM versions WHERE page_id = ?1", [id])?;
    Ok(())
}

pub async fn delete_page(state: &AppState, id: String) -> AppResult<()> {
    let conn = state.conn()?;
    let tx = begin(&conn)?;
    remove(&tx, &id)?;
    crate::files::sweep(&tx, &state.files_dir())?;
    tx.commit()?;
    Ok(())
}

pub async fn empty_trash(state: &AppState, space_id: String) -> AppResult<()> {
    let conn = state.conn()?;
    let tx = begin(&conn)?;
    for page in list_pages(&tx, Some(space_id), true)? {
        remove(&tx, &page.id)?;
    }
    crate::files::sweep(&tx, &state.files_dir())?;
    tx.commit()?;
    Ok(())
}

pub fn list_versions(conn: &Connection, page_id: String) -> AppResult<Vec<Version>> {
    let own = device(conn)?;
    Ok(conn
        .prepare(
            "SELECT id, markdown, origin, written_at FROM versions WHERE page_id = ?1 ORDER BY id DESC",
        )?
        .query_map([page_id], |r| {
            let origin: String = r.get(2)?;
            Ok(Version {
                id: r.get(0)?,
                markdown: r.get(1)?,
                origin: match origin.as_str() {
                    id if id.starts_with("mcp") => "assistant",
                    id if id == own => "this_device",
                    _ => "other_device",
                },
                written_at: r.get(3)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

pub fn keep_version(conn: &Connection, page_id: String, markdown: String) -> AppResult<()> {
    let now = mid_core::records::stamp(None);
    conn.execute(
        "INSERT INTO versions (page_id, markdown, origin, written_at, kept_at)
         SELECT ?1, ?2, ?3, ?4, ?4
         WHERE ?2 <> '' AND ?2 IS NOT (SELECT markdown FROM versions WHERE page_id = ?1 ORDER BY id DESC LIMIT 1)",
        [&page_id, &markdown, &origin(conn)?, &now],
    )?;
    Ok(())
}

pub fn restore_version(conn: &Connection, id: i64) -> AppResult<()> {
    let (page_id, markdown): (String, String) = conn
        .query_row(
            "SELECT page_id, markdown FROM versions WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| {
            msg(tr!(
                "This version does not exist",
                "Diese Fassung gibt es nicht"
            ))
        })?;
    let current = body(conn, &page_id)?;
    if let Some((text, _)) = &current {
        keep_version(conn, page_id.clone(), text.clone())?;
    }
    save_body(conn, page_id, markdown, current.map(|(_, version)| version))?;
    Ok(())
}

pub fn data_version(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row("PRAGMA data_version", [], |r| r.get(0))?)
}

#[cfg(test)]
mod tests {
    use tauri::async_runtime::block_on;

    use super::*;
    use crate::testing::{conn, page, text_of};

    fn save(conn: &Connection, id: &str, markdown: &str, origin: &str) {
        let base = body(conn, id).unwrap().map(|(_, version)| version);
        assert!(
            write_body(conn, id, markdown.into(), base.as_deref(), origin)
                .unwrap()
                .saved
        );
    }

    fn kept(conn: &Connection, id: &str) -> Vec<String> {
        list_versions(conn, id.into())
            .unwrap()
            .into_iter()
            .map(|v| v.markdown)
            .collect()
    }

    #[test]
    fn a_narrow_page_stays_narrow_until_it_is_switched_off() {
        let conn = conn();
        let id = page(&conn, "Garden", "Beds");
        let set = |title: Option<&str>, narrow| {
            let change = PageChange {
                id: id.clone(),
                title: title.map(Into::into),
                narrow,
                ..Default::default()
            };
            update_page(&conn, change).unwrap();
            find(&conn, &id).unwrap().unwrap().narrow
        };
        assert!(!set(None, None));
        assert!(set(None, Some(true)));
        assert!(set(Some("Yard"), None));
        assert!(!set(None, Some(false)));
    }

    #[test]
    fn a_copy_gets_its_own_databases_and_keeps_the_rest() {
        let conn = conn();
        let id = create_page(
            &conn,
            NewPage {
                title: "Garden".into(),
                icon: Some("sprout:pos".into()),
                type_id: Some("task".into()),
                markdown: Some("Beds\n\n[A](midashi://database/block-1)\n\n[B](midashi://database/block-10)\n\n[C](midashi://page/block-1)\n".into()),
                values: Some([("status".to_string(), serde_json::json!("done"))].into()),
                ..Default::default()
            },
        )
        .unwrap();
        update_page(
            &conn,
            PageChange {
                id: id.clone(),
                unlisted: Some(true),
                narrow: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        for (block, name) in [("block-1", "One"), ("block-1", "Two"), ("block-10", "Ten")] {
            let input = serde_json::json!({
                "id": null, "type_id": "task", "block_id": block, "name": name, "layout": "table",
                "config": { "filters": [{ "property": "project", "op": "is", "value": ["this"] }] }
            });
            views::save_view(&conn, serde_json::from_value(input).unwrap()).unwrap();
        }
        let copy = duplicate_page(&conn, id.clone()).unwrap();
        let (old, new) = (
            get_page(&conn, id.clone()).unwrap(),
            get_page(&conn, copy).unwrap(),
        );
        assert_eq!(new.summary.title, "Garden (copy)");
        assert_eq!(new.summary.icon, old.summary.icon);
        assert_eq!(new.summary.type_id, old.summary.type_id);
        assert!(new.summary.unlisted && new.summary.narrow);
        assert_eq!(new.values[0].value, "done");
        assert!(new.markdown.ends_with("[C](midashi://page/block-1)\n"));
        let blocks = crate::search::targets(&new.markdown, DATABASE);
        assert_eq!(blocks.len(), 2);
        trash_page(&conn, new.summary.id.clone()).unwrap();
        assert!(duplicate_page(&conn, new.summary.id.clone()).is_err());
        let names = |block: &str| -> Vec<String> {
            let views = views::list_views(&conn, None, Some(block.into())).unwrap();
            assert!(views.iter().all(|v| v.config.filters.len() == 1));
            views.into_iter().map(|v| v.name).collect()
        };
        assert_eq!(names(&blocks[0]), ["One", "Two"]);
        assert_eq!(names(&blocks[1]), ["Ten"]);
        assert_eq!(names("block-1"), ["One", "Two"]);
        assert!(duplicate_page(&conn, "gone".into()).is_err());
    }

    #[test]
    fn a_page_keeps_its_text_and_details() {
        let conn = conn();
        let id = create_page(
            &conn,
            NewPage {
                title: "  Garden \n plan ".into(),
                markdown: Some("Seeds\n".into()),
                ..Default::default()
            },
        )
        .unwrap();
        update_page(
            &conn,
            PageChange {
                id: id.clone(),
                icon: Some("sprout:pos".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let page = get_page(&conn, id.clone()).unwrap();
        assert_eq!(page.summary.title, "Garden plan");
        assert_eq!(page.summary.icon.as_deref(), Some("sprout:pos"));
        assert_eq!(page.markdown, "Seeds\n");
        update_page(
            &conn,
            PageChange {
                id: id.clone(),
                icon: Some(String::new()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(get_page(&conn, id).unwrap().summary.icon, None);
    }

    #[test]
    fn a_change_made_elsewhere_is_never_overwritten() {
        let conn = conn();
        let id = page(&conn, "A", "one");
        let opened = get_page(&conn, id.clone()).unwrap().version;
        append_page(&conn, id.clone(), "two".into()).unwrap();
        let saved = save_body(&conn, id.clone(), "mine".into(), opened).unwrap();
        assert!(!saved.saved);
        assert_eq!(saved.markdown.as_deref(), Some("one\n\ntwo\n"));
        assert_eq!(text_of(&conn, &id), "one\n\ntwo\n");
        assert!(
            save_body(&conn, id.clone(), "mine".into(), saved.version)
                .unwrap()
                .saved
        );
        assert_eq!(text_of(&conn, &id), "mine");
        assert!(!save_body(&conn, id, "other".into(), None).unwrap().saved);
    }

    #[test]
    fn the_history_keeps_a_text_per_session_and_every_change_of_hands() {
        let conn = conn();
        let id = page(&conn, "A", "");
        save(&conn, &id, "a", "one");
        save(&conn, &id, "ab", "one");
        save(&conn, &id, "abc", "one");
        assert_eq!(kept(&conn, &id), ["a"]);
        save(&conn, &id, "robot", "mcp");
        save(&conn, &id, "back", "one");
        assert_eq!(kept(&conn, &id), ["robot", "abc", "a"]);
        conn.execute("UPDATE versions SET kept_at = '2020'", [])
            .unwrap();
        save(&conn, &id, "later", "one");
        assert_eq!(kept(&conn, &id)[0], "back");
        for i in 0..70 {
            save(&conn, &id, &i.to_string(), ["one", "two"][i % 2]);
        }
        assert_eq!(kept(&conn, &id).len(), 50);
    }

    #[test]
    fn restoring_a_version_keeps_the_text_it_replaces() {
        let conn = conn();
        let id = page(&conn, "A", "");
        save(&conn, &id, "old", "one");
        save(&conn, &id, "new", "one");
        let version = list_versions(&conn, id.clone()).unwrap()[0].id;
        restore_version(&conn, version).unwrap();
        assert_eq!(text_of(&conn, &id), "old");
        assert_eq!(kept(&conn, &id)[0], "new");
        assert!(restore_version(&conn, 999).is_err());
    }

    #[test]
    fn the_trash_gives_back_or_deletes_for_good() {
        let state = crate::testing::state();
        let id = page(&state.conn().unwrap(), "A", "secret");

        assert!(block_on(delete_page(&state, id.clone())).is_err());
        {
            let conn = state.conn().unwrap();
            append_page(&conn, id.clone(), "x".into()).unwrap();
            trash_page(&conn, id.clone()).unwrap();
            assert!(list_pages(&conn, None, false).unwrap().is_empty());
            restore_page(&conn, id.clone()).unwrap();
            assert_eq!(list_pages(&conn, None, false).unwrap().len(), 1);
            trash_page(&conn, id.clone()).unwrap();
        }
        block_on(empty_trash(&state, "main".into())).unwrap();
        let conn = state.conn().unwrap();
        assert!(get_page(&conn, id).is_err());
        let left: i64 = conn
            .query_row(
                "SELECT (SELECT COUNT(*) FROM versions) + (SELECT COUNT(*) FROM bodies WHERE markdown <> '')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn an_icon_is_a_name_with_an_optional_color() {
        for right in ["book-open", "book-open:info", "circle-2"] {
            assert_eq!(
                clean_icon(Some(right.into())).unwrap().as_deref(),
                Some(right)
            );
        }
        assert_eq!(clean_icon(Some(" ".into())).unwrap(), None);
        for wrong in ["🌱", "Book", "a:", ":a", "a:b:c", "<svg>"] {
            assert!(clean_icon(Some(wrong.into())).is_err(), "{wrong}");
        }
    }

    #[test]
    fn a_page_follows_its_type_into_a_space_and_can_move() {
        let conn = conn();
        let work = crate::spaces::save_space(
            &conn,
            crate::spaces::SpaceInput {
                name: "Work".into(),
                ..Default::default()
            },
        )
        .unwrap();
        let dig = create_page(
            &conn,
            NewPage {
                title: "Dig".into(),
                type_id: Some("task".into()),
                space_id: Some(work.clone()),
                values: Some([("status".to_string(), serde_json::json!("Done"))].into()),
                ..Default::default()
            },
        )
        .unwrap();
        let page = get_page(&conn, dig.clone()).unwrap();
        assert_eq!(page.summary.space_id, "main");
        assert_eq!(page.values[0].value, "done");
        update_page(
            &conn,
            PageChange {
                id: dig.clone(),
                space_id: Some(work.clone()),
                ..Default::default()
            },
        )
        .unwrap();
        let page = get_page(&conn, dig).unwrap();
        assert_eq!(
            (page.summary.space_id, page.summary.type_id),
            (work.clone(), None)
        );
        assert_eq!(list_pages(&conn, Some(work), false).unwrap().len(), 1);
        assert!(list_pages(&conn, Some("main".into()), false)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn a_new_page_starts_with_the_template_of_its_type() {
        let conn = conn();
        conn.execute(
            "UPDATE types SET template = '## Goal' WHERE id = 'project'",
            [],
        )
        .unwrap();
        let new = |type_id: &str| {
            create_page(
                &conn,
                NewPage {
                    title: "P".into(),
                    type_id: Some(type_id.into()),
                    ..Default::default()
                },
            )
        };
        assert_eq!(text_of(&conn, &new("project").unwrap()), "## Goal");
        assert!(new("missing").is_err());
    }

    #[test]
    fn texts_changed_on_two_devices_both_survive() {
        use mid_core::sync::{Local, Records};
        crate::init();
        let mid_core::SyncKind::Records { tables, .. } = crate::CONFIG.sync else {
            panic!("Midashi syncs records");
        };
        let root = std::env::temp_dir().join(format!("midashi-{}", new_id()));
        let [mac, phone] =
            ["mac", "phone"].map(|name| mid_core::AppState::open(&root.join(name)).unwrap());
        let local = |state| Records { state, tables };
        let id = page(&mac.conn().unwrap(), "A", "start");
        let send = |from, to| {
            let snapshot = local(from).export().unwrap();
            local(to).merge(&snapshot).unwrap();
        };
        send(&mac, &phone);
        for (state, text) in [(&mac, "from the mac"), (&phone, "from the phone")] {
            let conn = state.conn().unwrap();
            let version = get_page(&conn, id.clone()).unwrap().version;
            assert!(
                save_body(&conn, id.clone(), text.into(), version)
                    .unwrap()
                    .saved
            );
        }
        send(&phone, &mac);
        send(&mac, &phone);
        for state in [&mac, &phone] {
            assert_eq!(text_of(&state.conn().unwrap(), &id), "from the phone");
        }
        let kept = list_versions(&mac.conn().unwrap(), id).unwrap();
        assert_eq!(kept[0].markdown, "from the mac");
        assert_eq!(kept[0].origin, "this_device");
        drop((mac, phone));
        std::fs::remove_dir_all(root).unwrap();
    }
}
