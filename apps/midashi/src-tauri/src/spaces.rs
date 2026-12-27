use std::collections::HashMap;

use mid_core::records::tombstone;
use mid_core::util::{clean, new_id, required};
use mid_core::{msg, tr, AppError, AppResult, AppState};
use rusqlite::{Connection, OptionalExtension};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::pages;
use crate::rows::{begin, ids, put};
use crate::types;

#[cfg(test)]
pub const MAIN: &str = "main";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Space {
    pub id: String,
    pub name: String,
    pub icon: Option<String>,
    pub home: Option<String>,
    pub pages: i64,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
pub struct SpaceInput {
    pub id: Option<String>,
    pub name: String,
    pub icon: Option<String>,
    pub home: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum NavKind {
    Page,
    Type,
    View,
    Group,
}

impl NavKind {
    fn key(self) -> &'static str {
        match self {
            NavKind::Page => "page",
            NavKind::Type => "type",
            NavKind::View => "view",
            NavKind::Group => "group",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NavItem {
    pub id: String,
    pub parent: Option<String>,
    pub kind: NavKind,
    pub target: Option<String>,
    pub name: String,
    pub icon: Option<String>,
    pub type_id: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct NavInput {
    pub id: Option<String>,
    pub space_id: String,
    pub parent: Option<String>,
    pub kind: NavKind,
    pub target: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct NavSpot {
    pub id: String,
    pub parent: Option<String>,
}

const ALIVE: &str = "(s.deleted = 0
    OR EXISTS (SELECT 1 FROM pages x WHERE x.space_id = s.id AND x.deleted = 0)
    OR EXISTS (SELECT 1 FROM types x WHERE x.space_id = s.id AND x.deleted = 0)
    OR (s.id = (SELECT MIN(id) FROM spaces) AND NOT EXISTS (SELECT 1 FROM spaces x WHERE x.deleted = 0)))";

pub fn list_spaces(conn: &Connection) -> AppResult<Vec<Space>> {
    Ok(conn
        .prepare(&format!(
            "SELECT s.id, s.name, s.icon,
                (SELECT p.id FROM pages p WHERE p.id = s.home AND p.space_id = s.id AND p.deleted = 0 AND p.trashed_at IS NULL),
                (SELECT COUNT(*) FROM pages p WHERE p.space_id = s.id AND p.deleted = 0 AND p.trashed_at IS NULL)
             FROM spaces s WHERE {ALIVE} ORDER BY s.position, s.updated_at, s.id"
        ))?
        .query_map([], |r| {
            let name: String = r.get(1)?;
            Ok(Space {
                id: r.get(0)?,
                name: if name.is_empty() {
                    tr!("My space", "Mein Space")
                } else {
                    name
                },
                icon: r.get(2)?,
                home: r.get(3)?,
                pages: r.get(4)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

fn missing() -> AppError {
    msg(tr!(
        "This space does not exist",
        "Diesen Space gibt es nicht"
    ))
}

pub fn check(conn: &Connection, id: &str) -> AppResult<()> {
    let known: bool = conn.query_row(
        &format!("SELECT COUNT(*) > 0 FROM spaces s WHERE s.id = ?1 AND {ALIVE}"),
        [id],
        |r| r.get(0),
    )?;
    known.then_some(()).ok_or_else(missing)
}

pub fn or_first(conn: &Connection, id: Option<String>) -> AppResult<String> {
    match clean(id) {
        Some(id) => check(conn, &id).map(|()| id),
        None => list_spaces(conn)?
            .into_iter()
            .next()
            .map(|space| space.id)
            .ok_or_else(missing),
    }
}

pub fn save_space(conn: &Connection, input: SpaceInput) -> AppResult<String> {
    let name = required(&input.name, &tr!("Name", "Name"))?;
    let icon = pages::clean_icon(input.icon)?;
    let home = clean(input.home);
    let spaces = list_spaces(conn)?;
    let current = match clean(input.id) {
        Some(id) => Some(spaces.iter().find(|s| s.id == id).ok_or_else(missing)?),
        None => None,
    };
    let id = current.map_or_else(new_id, |space| space.id.clone());
    if let Some(home) = &home {
        let page = pages::find(conn, home)?.ok_or_else(crate::rows::missing_page)?;
        if page.space_id != id {
            return Err(crate::rows::missing_page());
        }
    }
    let position = spaces
        .iter()
        .position(|s| s.id == id)
        .unwrap_or(spaces.len()) as i64;
    put(
        conn,
        "spaces",
        &id,
        &[
            ("name", &name),
            ("icon", &icon),
            ("home", &home),
            ("position", &position),
        ],
    )?;
    Ok(id)
}

pub fn arrange_spaces(conn: &Connection, ids: Vec<String>) -> AppResult<()> {
    let tx = begin(conn)?;
    let current: HashMap<String, i64> = tx
        .prepare(&format!(
            "SELECT s.id, s.position FROM spaces s WHERE {ALIVE}"
        ))?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (position, id) in (0i64..).zip(&ids) {
        match current.get(id) {
            Some(at) if *at == position => {}
            Some(_) => {
                move_row(&tx, "spaces", id, position, None)?;
            }
            None => return Err(missing()),
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn move_row(
    conn: &Connection,
    table: &str,
    id: &str,
    position: i64,
    parent: Option<Option<&str>>,
) -> AppResult<()> {
    let previous: String = conn.query_row(
        &format!("SELECT updated_at FROM {table} WHERE id = ?1"),
        [id],
        |r| r.get(0),
    )?;
    let updated_at = mid_core::records::stamp(Some(&previous));
    conn.execute(
        &format!("UPDATE {table} SET position = ?2, updated_at = ?3 WHERE id = ?1"),
        (id, position, &updated_at),
    )?;
    if let Some(parent) = parent {
        conn.execute(
            &format!("UPDATE {table} SET parent = ?2 WHERE id = ?1"),
            (id, parent),
        )?;
    }
    Ok(())
}

pub fn move_to(conn: &Connection, table: &str, id: &str, space: &str) -> AppResult<()> {
    let previous: String = conn.query_row(
        &format!("SELECT updated_at FROM {table} WHERE id = ?1"),
        [id],
        |r| r.get(0),
    )?;
    conn.execute(
        &format!("UPDATE {table} SET space_id = ?2, updated_at = ?3 WHERE id = ?1"),
        (id, space, mid_core::records::stamp(Some(&previous))),
    )?;
    Ok(())
}

pub async fn delete_space(state: &AppState, id: String) -> AppResult<()> {
    let conn = state.conn()?;
    let tx = begin(&conn)?;
    check(&tx, &id)?;
    let spaces = list_spaces(&tx)?;
    if spaces.len() < 2 {
        return Err(msg(tr!(
            "The last space cannot be deleted",
            "Der letzte Space lässt sich nicht löschen"
        )));
    }
    if spaces.iter().any(|space| space.id == id && space.pages > 0) {
        return Err(msg(tr!(
            "There are still pages in this space",
            "In diesem Space sind noch Seiten"
        )));
    }
    if !pages::list_pages(&tx, Some(id.clone()), true)?.is_empty() {
        return Err(msg(tr!(
            "There are still pages in the trash of this space",
            "Im Papierkorb dieses Space sind noch Seiten"
        )));
    }
    for kind in ids(
        &tx,
        "SELECT id FROM types WHERE space_id = ?1 AND deleted = 0",
        &id,
    )? {
        types::remove_type(&tx, &kind)?;
    }
    for property in ids(
        &tx,
        "SELECT id FROM properties WHERE space_id = ?1 AND deleted = 0",
        &id,
    )? {
        let user: Option<String> = tx
            .query_row(
                "SELECT p.space_id FROM page_values v JOIN pages p ON p.id = v.page_id
                 WHERE v.property_id = ?1 AND v.deleted = 0 AND p.deleted = 0 ORDER BY p.id LIMIT 1",
                [&property],
                |r| r.get(0),
            )
            .optional()?;
        match user {
            Some(space) => move_to(&tx, "properties", &property, &space)?,
            None => types::remove_property(&tx, &property)?,
        }
    }
    for item in ids(
        &tx,
        "SELECT id FROM nav WHERE space_id = ?1 AND deleted = 0",
        &id,
    )? {
        tombstone(&tx, "nav", &item, &["space_id"])?;
    }
    tombstone(&tx, "spaces", &id, &[])?;
    crate::files::sweep(&tx, &state.files_dir())?;
    tx.commit()?;
    Ok(())
}

pub fn list_nav(conn: &Connection, space_id: String) -> AppResult<Vec<NavItem>> {
    let mut items: Vec<NavItem> = conn
        .prepare(
            "SELECT n.id, n.parent, n.kind, n.target,
                COALESCE(n.name, p.title, v.name, t.name, ''),
                COALESCE(p.icon, t.icon),
                t.id
             FROM nav n
             LEFT JOIN pages p ON n.kind = 'page' AND p.id = n.target AND p.deleted = 0 AND p.trashed_at IS NULL AND p.space_id = n.space_id
             LEFT JOIN views v ON n.kind = 'view' AND v.id = n.target AND v.deleted = 0
             LEFT JOIN types t ON t.id = CASE n.kind WHEN 'page' THEN p.type_id WHEN 'view' THEN v.type_id WHEN 'type' THEN n.target END AND t.deleted = 0
             WHERE n.space_id = ?1 AND n.deleted = 0
                AND CASE n.kind WHEN 'page' THEN p.id WHEN 'view' THEN v.id AND t.id WHEN 'type' THEN t.id ELSE n.kind = 'group' END IS NOT NULL
             ORDER BY n.position, n.updated_at, n.id",
        )?
        .query_map([&space_id], |r| {
            let kind: String = r.get(2)?;
            Ok(NavItem {
                id: r.get(0)?,
                parent: r.get(1)?,
                kind: match kind.as_str() {
                    "page" => NavKind::Page,
                    "type" => NavKind::Type,
                    "view" => NavKind::View,
                    _ => NavKind::Group,
                },
                target: r.get(3)?,
                name: r.get(4)?,
                icon: r.get(5)?,
                type_id: r.get(6)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    let groups: Vec<String> = items
        .iter()
        .filter(|item| item.kind == NavKind::Group)
        .map(|item| item.id.clone())
        .collect();
    for item in &mut items {
        item.parent = item
            .parent
            .take()
            .filter(|parent| item.kind != NavKind::Group && groups.contains(parent));
    }
    Ok(items)
}

pub fn save_nav(conn: &Connection, input: NavInput) -> AppResult<String> {
    check(conn, &input.space_id)?;
    let name = clean(input.name);
    let target = clean(input.target);
    if input.kind == NavKind::Group {
        required(name.as_deref().unwrap_or_default(), &tr!("Name", "Name"))?;
    }
    let items = list_nav(conn, input.space_id.clone())?;
    let current = match clean(input.id) {
        Some(id) => Some(items.iter().find(|n| n.id == id).ok_or_else(gone)?),
        None => items
            .iter()
            .find(|n| n.kind == input.kind && n.kind != NavKind::Group && n.target == target),
    };
    if let Some(item) = current.filter(|item| item.kind != NavKind::Group) {
        return Ok(item.id.clone());
    }
    let id = current.map_or_else(new_id, |item| item.id.clone());
    let position: i64 = conn
        .query_row("SELECT position FROM nav WHERE id = ?1", [&id], |r| {
            r.get(0)
        })
        .optional()?
        .unwrap_or(items.len() as i64);
    put(
        conn,
        "nav",
        &id,
        &[
            ("space_id", &input.space_id),
            ("parent", &clean(input.parent)),
            ("kind", &input.kind.key()),
            ("target", &target),
            ("name", &name),
            ("position", &position),
        ],
    )?;
    Ok(id)
}

fn gone() -> AppError {
    msg(tr!(
        "This entry does not exist",
        "Diesen Eintrag gibt es nicht"
    ))
}

pub fn arrange_nav(conn: &Connection, space_id: String, items: Vec<NavSpot>) -> AppResult<()> {
    let tx = begin(conn)?;
    let current: HashMap<String, (i64, Option<String>)> = tx
        .prepare("SELECT id, position, parent FROM nav WHERE space_id = ?1 AND deleted = 0")?
        .query_map([&space_id], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?
        .collect::<Result<_, _>>()?;
    for (position, item) in (0i64..).zip(&items) {
        let (at, parent) = current.get(&item.id).ok_or_else(gone)?;
        if *at != position || *parent != item.parent {
            move_row(&tx, "nav", &item.id, position, Some(item.parent.as_deref()))?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn delete_nav(conn: &Connection, id: String) -> AppResult<()> {
    if tombstone(conn, "nav", &id, &["space_id"])? {
        return Ok(());
    }
    Err(gone())
}

#[cfg(test)]
mod tests {
    use tauri::async_runtime::block_on;

    use super::*;
    use crate::testing::{conn, page, state};

    fn space(conn: &Connection, name: &str) -> String {
        save_space(
            conn,
            SpaceInput {
                name: name.into(),
                ..Default::default()
            },
        )
        .unwrap()
    }

    fn item(conn: &Connection, kind: NavKind, target: Option<&str>, name: Option<&str>) -> String {
        save_nav(
            conn,
            NavInput {
                id: None,
                space_id: MAIN.into(),
                parent: None,
                kind,
                target: target.map(Into::into),
                name: name.map(Into::into),
            },
        )
        .unwrap()
    }

    fn names(conn: &Connection) -> Vec<String> {
        list_nav(conn, MAIN.into())
            .unwrap()
            .into_iter()
            .map(|n| n.name)
            .collect()
    }

    #[test]
    fn a_new_app_starts_with_one_empty_space() {
        let conn = crate::testing::empty();
        let spaces = list_spaces(&conn).unwrap();
        assert_eq!(spaces.len(), 1);
        assert_eq!(spaces[0].id, MAIN);
        assert!(types::list_types(&conn, None).unwrap().is_empty());
        assert!(types::list_properties(&conn, None).unwrap().is_empty());
        assert!(list_nav(&conn, MAIN.into()).unwrap().is_empty());
    }

    #[test]
    fn spaces_can_be_arranged_and_have_a_home() {
        let conn = conn();
        let work = space(&conn, "Work");
        let garden = page(&conn, "Garden", "");
        let main = |home: Option<String>| SpaceInput {
            id: Some(MAIN.into()),
            name: "Home".into(),
            icon: Some("house:info".into()),
            home,
        };
        save_space(&conn, main(Some(garden.clone()))).unwrap();
        arrange_spaces(&conn, vec![work.clone(), MAIN.into()]).unwrap();
        let spaces = list_spaces(&conn).unwrap();
        assert_eq!(spaces[0].id, work);
        assert_eq!(spaces[1].home.as_deref(), Some(garden.as_str()));
        pages::trash_page(&conn, garden.clone()).unwrap();
        assert_eq!(list_spaces(&conn).unwrap()[1].home, None);
        let foreign = SpaceInput {
            id: Some(work),
            name: "Work".into(),
            home: Some(garden),
            ..Default::default()
        };
        assert!(save_space(&conn, foreign).is_err());
    }

    #[test]
    fn the_navigation_keeps_its_order_and_groups() {
        let conn = conn();
        let garden = page(&conn, "Garden", "");
        let task = "task".to_string();
        let group = item(&conn, NavKind::Group, None, Some("Plans"));
        let first = item(&conn, NavKind::Page, Some(&garden), None);
        let second = item(&conn, NavKind::Type, Some(&task), None);
        assert_eq!(item(&conn, NavKind::Page, Some(&garden), None), first);
        assert_eq!(names(&conn), ["Plans", "Garden", "Task"]);
        let spot = |id: &str, parent: Option<&str>| NavSpot {
            id: id.into(),
            parent: parent.map(Into::into),
        };
        arrange_nav(
            &conn,
            MAIN.into(),
            vec![
                spot(&second, None),
                spot(&group, None),
                spot(&first, Some(&group)),
            ],
        )
        .unwrap();
        assert_eq!(names(&conn), ["Task", "Plans", "Garden"]);
        assert_eq!(
            list_nav(&conn, MAIN.into()).unwrap()[2].parent,
            Some(group.clone())
        );
        delete_nav(&conn, group).unwrap();
        assert_eq!(list_nav(&conn, MAIN.into()).unwrap()[1].parent, None);
        pages::trash_page(&conn, garden.clone()).unwrap();
        assert_eq!(names(&conn), ["Task"]);
        pages::restore_page(&conn, garden).unwrap();
        assert_eq!(names(&conn), ["Task", "Garden"]);
    }

    #[test]
    fn a_view_in_the_navigation_shows_its_name() {
        let conn = conn();
        let task = "task".to_string();
        let view = crate::views::save_view(
            &conn,
            crate::views::ViewInput {
                id: None,
                type_id: task.clone(),
                block_id: None,
                name: "Open".into(),
                layout: crate::views::Layout::Table,
                config: Default::default(),
            },
        )
        .unwrap();
        item(&conn, NavKind::View, Some(&view), None);
        let nav = list_nav(&conn, MAIN.into()).unwrap();
        assert_eq!(
            (nav[0].name.as_str(), nav[0].type_id.clone()),
            ("Open", Some(task.clone()))
        );
        types::delete_type(&conn, task).unwrap();
        assert!(list_nav(&conn, MAIN.into()).unwrap().is_empty());
    }

    #[test]
    fn only_an_empty_space_can_be_deleted() {
        let state = state();
        let work = space(&state.conn().unwrap(), "Work");
        let note = pages::create_page(
            &state.conn().unwrap(),
            pages::NewPage {
                title: "Note".into(),
                space_id: Some(work.clone()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(block_on(delete_space(&state, work.clone())).is_err());
        pages::trash_page(&state.conn().unwrap(), note.clone()).unwrap();
        assert!(block_on(delete_space(&state, work.clone())).is_err());
        pages::remove(&state.conn().unwrap(), &note).unwrap();
        block_on(delete_space(&state, work.clone())).unwrap();
        assert_eq!(list_spaces(&state.conn().unwrap()).unwrap().len(), 1);
        assert!(block_on(delete_space(&state, MAIN.into())).is_err());
    }

    #[test]
    fn values_of_moved_pages_survive_the_deletion_of_their_old_space() {
        let state = state();
        let conn = state.conn().unwrap();
        let work = space(&conn, "Work");
        for table in ["types", "properties"] {
            conn.execute(&format!("UPDATE {table} SET space_id = ?1"), [&work])
                .unwrap();
        }
        let note = page(&conn, "Note", "");
        let value = serde_json::json!("2026-12-27");
        crate::values::set_value(&conn, note.clone(), "due".into(), value).unwrap();
        drop(conn);
        block_on(delete_space(&state, work)).unwrap();
        let conn = state.conn().unwrap();
        let left: Vec<String> = types::list_properties(&conn, None)
            .unwrap()
            .into_iter()
            .map(|p| p.id)
            .collect();
        assert_eq!(left, ["due"]);
        let kept: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM page_values WHERE page_id = ?1 AND deleted = 0",
                [&note],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(kept, 1);
    }

    #[test]
    fn a_space_deleted_elsewhere_stays_while_it_has_pages() {
        let conn = conn();
        let work = space(&conn, "Work");
        page(&conn, "Garden", "");
        tombstone(&conn, "spaces", MAIN, &[]).unwrap();
        assert_eq!(list_spaces(&conn).unwrap().len(), 2);
        conn.execute("UPDATE pages SET deleted = 1", []).unwrap();
        conn.execute("UPDATE types SET deleted = 1", []).unwrap();
        assert_eq!(list_spaces(&conn).unwrap().len(), 1);
        tombstone(&conn, "spaces", &work, &[]).unwrap();
        let left = list_spaces(&conn).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(or_first(&conn, None).unwrap(), left[0].id);
    }
}
