use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap};

use mid_core::records::tombstone;
use mid_core::util::{clean, fold, new_id, required};
use mid_core::{msg, tr, AppError, AppResult};
use rusqlite::{Connection, OptionalExtension, Row};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::pages::{self, PageSummary, SUMMARY};
use crate::rows::{begin, ids, put};
use crate::search::{targets, DATABASE};
use crate::types::{self, Kind, Property};
use crate::values::{of_type, Values};

pub const THIS: &str = "this";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Layout {
    Table,
    List,
    Board,
    Calendar,
    Gallery,
    Timeline,
    Chart,
    Metric,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Op {
    Is,
    IsNot,
    Contains,
    Less,
    Greater,
    Empty,
    NotEmpty,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Filter {
    pub property: String,
    pub op: Op,
    #[serde(default)]
    pub value: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Sort {
    pub property: String,
    #[serde(default)]
    pub descending: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Size {
    Small,
    #[default]
    Medium,
    Large,
    Auto,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(default)]
pub struct ViewConfig {
    pub filters: Vec<Filter>,
    pub any: bool,
    pub sorts: Vec<Sort>,
    pub group: Option<String>,
    pub date: Option<String>,
    pub hidden: Vec<String>,
    pub order: Vec<String>,
    pub widths: BTreeMap<String, u32>,
    pub size: Size,
    pub totals: BTreeMap<String, String>,
    pub end: Option<String>,
    pub chart: String,
    pub measure: String,
    pub note: String,
    pub format: String,
    pub color: String,
    pub nest: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct View {
    pub id: String,
    pub type_id: String,
    pub block_id: Option<String>,
    pub name: String,
    pub layout: Layout,
    pub config: ViewConfig,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct ViewInput {
    pub id: Option<String>,
    pub type_id: String,
    pub block_id: Option<String>,
    pub name: String,
    pub layout: Layout,
    pub config: ViewConfig,
}

#[derive(Debug, Serialize)]
pub struct PageRow {
    #[serde(flatten)]
    pub page: PageSummary,
    pub values: Values,
}

fn layout(key: &str) -> Layout {
    serde_json::from_value(json!(key)).unwrap_or(Layout::Table)
}

fn default_view(type_id: &str) -> View {
    View {
        id: format!("{type_id}/all"),
        type_id: type_id.into(),
        block_id: None,
        name: tr!("All", "Alle"),
        layout: Layout::Table,
        config: ViewConfig::default(),
    }
}

const VIEW: &str = "SELECT v.id, v.type_id, v.block_id, v.name, v.layout, v.config FROM views v
    JOIN types t ON t.id = v.type_id AND t.deleted = 0 WHERE v.deleted = 0";

fn to_view(r: &Row) -> rusqlite::Result<View> {
    Ok(View {
        id: r.get(0)?,
        type_id: r.get(1)?,
        block_id: r.get(2)?,
        name: r.get(3)?,
        layout: layout(&r.get::<_, String>(4)?),
        config: serde_json::from_str(&r.get::<_, String>(5)?).unwrap_or_default(),
    })
}

pub fn list_views(
    conn: &Connection,
    type_id: Option<String>,
    block_id: Option<String>,
) -> AppResult<Vec<View>> {
    let views: Vec<View> = conn
        .prepare(&format!(
            "{VIEW} AND (?1 IS NULL OR v.type_id = ?1) AND v.block_id IS ?2
             ORDER BY v.position, v.updated_at, v.id"
        ))?
        .query_map([&type_id, &block_id], to_view)?
        .collect::<Result<_, _>>()?;
    Ok(match (type_id, block_id) {
        (Some(type_id), None) if views.is_empty() => vec![default_view(&type_id)],
        _ => views,
    })
}

pub fn view(conn: &Connection, id: &str) -> AppResult<View> {
    conn.query_row(&format!("{VIEW} AND v.id = ?1"), [id], to_view)
        .optional()?
        .ok_or_else(missing_view)
}

pub fn query_view(
    conn: &Connection,
    id: String,
    page_id: Option<String>,
) -> AppResult<Vec<PageRow>> {
    let view = view(conn, &id)?;
    let ViewConfig {
        filters,
        any,
        sorts,
        ..
    } = view.config;
    query_pages(
        conn,
        Some(view.type_id),
        Some(filters),
        Some(any),
        Some(sorts),
        page_id,
        None,
    )
}

fn missing_view() -> AppError {
    msg(tr!(
        "This view does not exist",
        "Diese Ansicht gibt es nicht"
    ))
}

pub fn save_view(conn: &Connection, input: ViewInput) -> AppResult<String> {
    let tx = begin(conn)?;
    let id = store_view(&tx, input)?;
    tx.commit()?;
    Ok(id)
}

fn store_view(conn: &Connection, input: ViewInput) -> AppResult<String> {
    let name = required(&input.name, &tr!("Name", "Name"))?;
    types::space_of(conn, &input.type_id)?;
    let block_id = clean(input.block_id);
    let id = clean(input.id).unwrap_or_else(new_id);
    if block_id.is_none() {
        let first = default_view(&input.type_id);
        let shown = list_views(conn, Some(input.type_id.clone()), None)?;
        if id != first.id && shown.len() == 1 && shown[0].id == first.id {
            let known: bool = conn.query_row(
                "SELECT COUNT(*) > 0 FROM views WHERE id = ?1 AND deleted = 0",
                [&first.id],
                |r| r.get(0),
            )?;
            if !known {
                write_view(conn, &first, 0)?;
            }
        }
    }
    let position: Option<i64> = conn
        .query_row(
            "SELECT position FROM views WHERE id = ?1 AND deleted = 0",
            [&id],
            |r| r.get(0),
        )
        .optional()?;
    let position = match position {
        Some(position) => position,
        None => conn.query_row(
            "SELECT COALESCE(MAX(position) + 1, 0) FROM views
             WHERE deleted = 0 AND block_id IS ?2 AND (?2 IS NOT NULL OR type_id = ?1)",
            [Some(&input.type_id), block_id.as_ref()],
            |r| r.get(0),
        )?,
    };
    let view = View {
        id,
        type_id: input.type_id,
        block_id,
        name,
        layout: input.layout,
        config: input.config,
    };
    write_view(conn, &view, position)?;
    Ok(view.id)
}

fn write_view(conn: &Connection, view: &View, position: i64) -> AppResult<()> {
    let layout = json!(view.layout);
    put(
        conn,
        "views",
        &view.id,
        &[
            ("type_id", &view.type_id),
            ("block_id", &view.block_id),
            ("name", &view.name),
            ("layout", &layout.as_str().unwrap_or_default()),
            ("config", &serde_json::to_string(&view.config)?),
            ("position", &position),
        ],
    )?;
    Ok(())
}

pub fn copy_block(conn: &Connection, from: &str, to: &str) -> AppResult<()> {
    for (position, view) in (0i64..).zip(list_views(conn, None, Some(from.into()))?) {
        let copy = View {
            id: new_id(),
            block_id: Some(to.into()),
            ..view
        };
        write_view(conn, &copy, position)?;
    }
    Ok(())
}

pub fn arrange_views(conn: &Connection, ids: Vec<String>) -> AppResult<()> {
    let tx = begin(conn)?;
    for (position, id) in (0i64..).zip(&ids) {
        let at: Option<i64> = tx
            .query_row(
                "SELECT position FROM views WHERE id = ?1 AND deleted = 0",
                [id],
                |r| r.get(0),
            )
            .optional()?;
        if at.ok_or_else(missing_view)? != position {
            crate::spaces::move_row(&tx, "views", id, position, None)?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn delete_view(conn: &Connection, id: String) -> AppResult<()> {
    if tombstone(conn, "views", &id, &["type_id", "block_id"])? {
        return Ok(());
    }
    Err(missing_view())
}

pub fn drop_blocks(conn: &Connection, markdown: &str) -> AppResult<()> {
    for block in targets(markdown, DATABASE) {
        let used: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM bodies WHERE deleted = 0 AND instr(markdown, ?1))
                OR EXISTS (SELECT 1 FROM types WHERE deleted = 0 AND instr(template, ?1))",
            [format!("{DATABASE}{block}")],
            |r| r.get(0),
        )?;
        if used {
            continue;
        }
        for view in ids(
            conn,
            "SELECT id FROM views WHERE block_id = ?1 AND deleted = 0",
            &block,
        )? {
            tombstone(conn, "views", &view, &["type_id", "block_id"])?;
        }
    }
    Ok(())
}

fn field(row: &PageRow, property: &str) -> Value {
    match property {
        "title" => json!(row.page.title),
        "created_at" => json!(row.page.created_at),
        "changed_at" => json!(row.page.changed_at),
        id => row.values.get(id).cloned().unwrap_or(Value::Null),
    }
}

fn number(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .or_else(|| value.as_str()?.trim().replace(',', ".").parse().ok())
}

fn compare(a: &Value, b: &Value) -> Ordering {
    match (a, b) {
        (Value::Number(_), _) | (_, Value::Number(_)) => match (number(a), number(b)) {
            (Some(a), Some(b)) => a.total_cmp(&b),
            _ => Ordering::Equal,
        },
        (Value::String(a), Value::String(b)) => fold(a).cmp(&fold(b)).then_with(|| a.cmp(b)),
        _ => a.to_string().cmp(&b.to_string()),
    }
}

fn same(have: &Value, wanted: &Value) -> bool {
    match (have, wanted) {
        (Value::Array(list), Value::Array(any)) => any.iter().any(|v| list.contains(v)),
        (Value::Array(list), one) => list.contains(one),
        (one, Value::Array(any)) => any.contains(one),
        (Value::Null, Value::Bool(false)) => true,
        (Value::Null, _) | (_, Value::Null) => false,
        (a, b)
            if a.is_number() != b.is_number() && (number(a).is_none() || number(b).is_none()) =>
        {
            false
        }
        (a, b) => compare(a, b) == Ordering::Equal,
    }
}

fn local(moment: &str) -> Option<String> {
    let moment = chrono::DateTime::parse_from_rfc3339(moment).ok()?;
    let moment = moment.with_timezone(&chrono::Local);
    Some(moment.format("%Y-%m-%dT%H:%M").to_string())
}

fn contains(text: &str, wanted: &Value) -> bool {
    let wanted = match wanted {
        Value::String(text) => text.to_lowercase(),
        Value::Number(number) => number.to_string(),
        _ => return false,
    };
    let folded = fold(&wanted);
    text.to_lowercase().contains(&wanted) || (!folded.is_empty() && fold(text).contains(&folded))
}

fn blank(value: &Value) -> bool {
    match value {
        Value::Null => true,
        Value::String(text) => text.is_empty(),
        Value::Array(list) => list.is_empty(),
        _ => false,
    }
}

fn matches(row: &PageRow, filter: &Filter) -> bool {
    let mut have = field(row, &filter.property);
    if ["created_at", "changed_at"].contains(&filter.property.as_str()) {
        if let Some(moment) = have.as_str().and_then(local) {
            have = json!(moment);
        }
    }
    if let (Value::String(moment), Value::String(day)) = (&mut have, &filter.value) {
        if is_day(day) && moment.get(..10).is_some_and(is_day) && moment[10..].starts_with('T') {
            moment.truncate(10);
        }
    }
    match filter.op {
        Op::Empty => return blank(&have),
        Op::NotEmpty => return !blank(&have),
        _ if blank(&filter.value) => return true,
        _ => {}
    }
    match filter.op {
        Op::Is => same(&have, &filter.value),
        Op::IsNot => !same(&have, &filter.value),
        Op::Contains => match &have {
            Value::String(text) => contains(text, &filter.value),
            other => same(other, &filter.value),
        },
        Op::Less => !blank(&have) && compare(&have, &filter.value) == Ordering::Less,
        Op::Greater => !blank(&have) && compare(&have, &filter.value) == Ordering::Greater,
        Op::Empty | Op::NotEmpty => true,
    }
}

fn is_day(text: &str) -> bool {
    text.len() == 10
        && text.bytes().enumerate().all(|(at, b)| {
            if at == 4 || at == 7 {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
}

pub fn day(text: &str) -> Option<String> {
    let days = match text.strip_prefix("today")? {
        "" => 0,
        shift => shift
            .parse::<i64>()
            .ok()
            .filter(|n| n.unsigned_abs() < 100_000)?,
    };
    let date = mid_core::util::today() + chrono::TimeDelta::days(days);
    Some(mid_core::util::iso(date))
}

fn settle(filter: Filter, page_id: Option<&str>, properties: &[Property]) -> Option<Filter> {
    if matches!(filter.op, Op::Empty | Op::NotEmpty) {
        return Some(filter);
    }
    let kind = properties
        .iter()
        .find(|p| p.id == filter.property)
        .map(|p| p.kind);
    let value = match (kind, filter.value) {
        (Some(Kind::Relation), value) if value == json!(THIS) || value == json!([THIS]) => {
            json!([page_id?])
        }
        (Some(Kind::Date) | None, Value::String(text)) if text.starts_with("today") => {
            day(&text).map_or(Value::String(text), Value::String)
        }
        (_, value) => value,
    };
    (!blank(&value)).then_some(Filter { value, ..filter })
}

fn sort_key(value: &Value, property: Option<&Property>, titles: &HashMap<String, String>) -> Value {
    match property {
        Some(p) if p.kind == Kind::Relation => value
            .as_array()
            .and_then(|list| titles.get(list.first()?.as_str()?))
            .map_or(Value::Null, |title| json!(title)),
        Some(p) if p.kind == Kind::Select => p
            .options
            .iter()
            .position(|o| value.as_str() == Some(&o.id))
            .map_or(Value::Null, |at| json!(at)),
        Some(p) if p.kind == Kind::MultiSelect => p
            .options
            .iter()
            .position(|o| same(value, &json!(o.id)))
            .map_or(Value::Null, |at| json!(at)),
        Some(p) if p.kind == Kind::Checkbox => json!(i64::from(value == &json!(true))),
        _ => value.clone(),
    }
}

fn usable(conn: &Connection, all: &[Property], id: &str) -> AppResult<bool> {
    if ["title", "created_at", "changed_at"].contains(&id) || all.iter().any(|p| p.id == id) {
        return Ok(true);
    }
    let deleted: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM properties WHERE id = ?1 AND deleted = 1)",
        [id],
        |r| r.get(0),
    )?;
    if !deleted {
        types::property(conn, id)?;
    }
    Ok(!deleted)
}

pub fn query_pages(
    conn: &Connection,
    type_id: Option<String>,
    filters: Option<Vec<Filter>>,
    any: Option<bool>,
    sorts: Option<Vec<Sort>>,
    page_id: Option<String>,
    space_id: Option<String>,
) -> AppResult<Vec<PageRow>> {
    let properties = types::list_properties(conn, None)?;
    let mut known = Vec::new();
    for filter in filters.unwrap_or_default() {
        if usable(conn, &properties, &filter.property)? {
            known.push(filter);
        }
    }
    let filters = known;
    let mut known = Vec::new();
    for sort in sorts.unwrap_or_default() {
        if usable(conn, &properties, &sort.property)? {
            known.push(sort);
        }
    }
    let sorts = known;
    let filters: Vec<Filter> = filters
        .into_iter()
        .filter_map(|filter| settle(filter, page_id.as_deref(), &properties))
        .collect();
    let any = any.unwrap_or(false) && !filters.is_empty();
    let mut values = of_type(conn, type_id.as_deref())?;
    let pages: Vec<PageSummary> = conn
        .prepare(&format!(
            "{SUMMARY} AND p.trashed_at IS NULL AND (?1 IS NULL OR p.type_id = ?1)
             AND (?2 IS NULL OR p.space_id = ?2)
             ORDER BY changed_at DESC, p.id"
        ))?
        .query_map([&type_id, &space_id], pages::summary)?
        .collect::<Result<_, _>>()?;
    let mut rows = Vec::new();
    for page in pages {
        let values = values.remove(&page.id).unwrap_or_default();
        let row = PageRow { page, values };
        let fits = if any {
            filters.iter().any(|f| matches(&row, f))
        } else {
            filters.iter().all(|f| matches(&row, f))
        };
        if fits {
            rows.push(row);
        }
    }
    let by_property: Vec<(&Sort, Option<&Property>)> = sorts
        .iter()
        .map(|sort| (sort, properties.iter().find(|p| p.id == sort.property)))
        .collect();
    let related = by_property
        .iter()
        .any(|(_, p)| p.is_some_and(|p| p.kind == Kind::Relation));
    let titles: HashMap<String, String> = if related {
        conn.prepare("SELECT id, title FROM pages WHERE deleted = 0")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?
    } else {
        HashMap::new()
    };
    let mut keyed: Vec<(Vec<Value>, PageRow)> = rows
        .into_iter()
        .map(|row| {
            let keys = by_property
                .iter()
                .map(|(sort, property)| sort_key(&field(&row, &sort.property), *property, &titles))
                .collect();
            (keys, row)
        })
        .collect();
    keyed.sort_by(|(a, _), (b, _)| {
        by_property
            .iter()
            .zip(a.iter().zip(b))
            .map(|((sort, _), (a, b))| match (blank(a), blank(b)) {
                (false, false) if sort.descending => compare(b, a),
                (false, false) => compare(a, b),
                (a, b) => a.cmp(&b),
            })
            .find(|order| order.is_ne())
            .unwrap_or(Ordering::Equal)
    });
    Ok(keyed.into_iter().map(|(_, row)| row).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{conn, typed};
    use crate::values::set_value;

    fn tasks(conn: &Connection) {
        for (title, status, due) in [
            ("Dig", json!("done"), json!("2026-03-03")),
            ("Buy soil", json!("todo"), json!("2026-03-01")),
            ("Water", json!("doing"), Value::Null),
        ] {
            let id = typed(conn, title, "task");
            set_value(conn, id.clone(), "status".into(), status).unwrap();
            set_value(conn, id, "due".into(), due).unwrap();
        }
    }

    fn query(
        conn: &Connection,
        filters: Vec<Filter>,
        any: bool,
        sorts: Vec<Sort>,
        page: Option<&str>,
    ) -> AppResult<Vec<PageRow>> {
        query_pages(
            conn,
            Some("task".into()),
            Some(filters),
            Some(any),
            Some(sorts),
            page.map(Into::into),
            None,
        )
    }

    fn titles(conn: &Connection, filters: Vec<Filter>, sort: Option<Sort>) -> Vec<String> {
        query(conn, filters, false, sort.into_iter().collect(), None)
            .unwrap()
            .into_iter()
            .map(|r| r.page.title)
            .collect()
    }

    fn by(property: &str, descending: bool) -> Option<Sort> {
        Some(Sort {
            property: property.into(),
            descending,
        })
    }

    fn filter(property: &str, op: Op, value: Value) -> Vec<Filter> {
        vec![Filter {
            property: property.into(),
            op,
            value,
        }]
    }

    #[test]
    fn rows_are_sorted_with_empty_values_last() {
        let conn = conn();
        tasks(&conn);
        assert_eq!(
            titles(&conn, vec![], by("due", false)),
            ["Buy soil", "Dig", "Water"]
        );
        assert_eq!(
            titles(&conn, vec![], by("due", true)),
            ["Dig", "Buy soil", "Water"]
        );
        assert_eq!(
            titles(&conn, vec![], by("status", false)),
            ["Buy soil", "Water", "Dig"]
        );
        assert_eq!(
            titles(&conn, vec![], by("title", false)),
            ["Buy soil", "Dig", "Water"]
        );
    }

    #[test]
    fn filters_leave_out_what_does_not_match() {
        let conn = conn();
        tasks(&conn);
        for (filters, expected) in [
            (
                filter("status", Op::IsNot, json!("done")),
                vec!["Buy soil", "Water"],
            ),
            (
                filter("status", Op::Is, json!(["done", "todo"])),
                vec!["Buy soil", "Dig"],
            ),
            (
                filter("due", Op::Less, json!("2026-03-02")),
                vec!["Buy soil"],
            ),
            (filter("due", Op::Greater, json!("2026-03-02")), vec!["Dig"]),
            (filter("due", Op::Empty, Value::Null), vec!["Water"]),
            (
                filter("due", Op::NotEmpty, Value::Null),
                vec!["Buy soil", "Dig"],
            ),
            (
                filter("title", Op::Contains, json!("SOIL")),
                vec!["Buy soil"],
            ),
            (
                filter("status", Op::Is, Value::Null),
                vec!["Buy soil", "Dig", "Water"],
            ),
        ] {
            assert_eq!(
                titles(&conn, filters.clone(), by("title", false)),
                expected,
                "{filters:?}"
            );
        }
        assert!(query(
            &conn,
            filter("nope", Op::Empty, Value::Null),
            false,
            vec![],
            None
        )
        .is_err());
        let all = |space: &str| {
            query_pages(&conn, None, None, None, None, None, Some(space.into()))
                .unwrap()
                .len()
        };
        assert_eq!((all("main"), all("other")), (3, 0));
    }

    #[test]
    fn a_view_keeps_its_filters_and_sorting() {
        let conn = conn();
        let config = ViewConfig {
            filters: filter("status", Op::IsNot, json!("done")),
            sorts: by("due", true).into_iter().collect(),
            group: Some("status".into()),
            hidden: vec!["project".into()],
            size: Size::Large,
            ..Default::default()
        };
        let id = save_view(
            &conn,
            ViewInput {
                id: None,
                type_id: "task".into(),
                block_id: None,
                name: "Open".into(),
                layout: Layout::List,
                config: config.clone(),
            },
        )
        .unwrap();
        let views = list_views(&conn, Some("task".into()), None).unwrap();
        assert_eq!(views.len(), 2);
        assert_eq!(views[1].config, config);
        assert_eq!(query_view(&conn, id.clone(), None).unwrap().len(), 0);
        tasks(&conn);
        assert_eq!(query_view(&conn, id.clone(), None).unwrap().len(), 2);
        delete_view(&conn, id.clone()).unwrap();
        assert!(delete_view(&conn, id).is_err());
        assert_eq!(
            list_views(&conn, Some("task".into()), None).unwrap()[0].id,
            "task/all"
        );
    }

    #[test]
    fn an_older_view_still_loads() {
        let conn = conn();
        let config = r#"{"filters":[],"any":false,"sorts":[],"group":"status","chart":"line","measure":"SUM([pages])"}"#;
        conn.execute(
            "INSERT INTO views (id, type_id, name, layout, config, position, updated_at)
             VALUES ('old', 'task', 'Old', 'chart', ?1, 0, '2026-01-01T00:00:00.000Z')",
            [config],
        )
        .unwrap();
        let old = view(&conn, "old").unwrap();
        assert_eq!(old.layout, Layout::Chart);
        let expected = ViewConfig {
            group: Some("status".into()),
            chart: "line".into(),
            measure: "SUM([pages])".into(),
            ..Default::default()
        };
        assert_eq!(old.config, expected);
    }

    #[test]
    fn every_type_has_a_view() {
        let conn = conn();
        let view = list_views(&conn, Some("person".into()), None)
            .unwrap()
            .remove(0);
        assert_eq!(view.id, "person/all");
        save_view(
            &conn,
            ViewInput {
                id: Some(view.id),
                type_id: view.type_id,
                block_id: None,
                name: "People".into(),
                layout: Layout::List,
                config: ViewConfig::default(),
            },
        )
        .unwrap();
        let views = list_views(&conn, Some("person".into()), None).unwrap();
        assert_eq!(views.len(), 1);
        assert_eq!(views[0].name, "People");
    }

    #[test]
    fn several_sortings_follow_each_other_and_relations_sort_by_title() {
        let conn = conn();
        tasks(&conn);
        for (title, garden) in [("Dig", "Zoo"), ("Water", "Allotment")] {
            let garden = typed(&conn, garden, "project");
            let id = query(
                &conn,
                filter("title", Op::Is, json!(title)),
                false,
                vec![],
                None,
            )
            .unwrap()
            .remove(0)
            .page
            .id;
            set_value(&conn, id.clone(), "project".into(), json!([garden])).unwrap();
            set_value(&conn, id, "status".into(), json!("todo")).unwrap();
        }
        let sorted = |sorts: Vec<Option<Sort>>| -> Vec<String> {
            query(
                &conn,
                vec![],
                false,
                sorts.into_iter().flatten().collect(),
                None,
            )
            .unwrap()
            .into_iter()
            .map(|r| r.page.title)
            .collect()
        };
        assert_eq!(
            sorted(vec![by("status", false), by("title", true)]),
            ["Water", "Dig", "Buy soil"]
        );
        assert_eq!(
            sorted(vec![by("project", false)]),
            ["Water", "Dig", "Buy soil"]
        );
    }

    #[test]
    fn a_filter_can_mean_this_page_today_or_any_of_several() {
        let conn = conn();
        tasks(&conn);
        let garden = typed(&conn, "Garden", "project");
        let id = typed(&conn, "Plant", "task");
        set_value(&conn, id.clone(), "project".into(), json!([garden])).unwrap();
        let today = mid_core::util::today_iso();
        set_value(&conn, id, "due".into(), json!(format!("{today}T10:30"))).unwrap();
        let names = |filters: Vec<Filter>, any: bool, page: Option<&str>| -> Vec<String> {
            query(
                &conn,
                filters,
                any,
                by("title", false).into_iter().collect(),
                page,
            )
            .unwrap()
            .into_iter()
            .map(|r| r.page.title)
            .collect()
        };
        let own = filter("project", Op::Is, json!([THIS]));
        assert_eq!(names(own.clone(), false, Some(&garden)), ["Plant"]);
        assert_eq!(names(own, false, None).len(), 4);
        assert_eq!(
            names(filter("due", Op::Is, json!("today")), false, None),
            ["Plant"]
        );
        assert_eq!(
            names(filter("due", Op::Greater, json!("today-1")), false, None),
            ["Plant"]
        );
        assert!(names(filter("due", Op::Greater, json!("today")), false, None).is_empty());
        let either = [
            filter("status", Op::Is, json!("done")),
            filter("due", Op::Is, json!("today")),
        ]
        .concat();
        assert_eq!(names(either.clone(), true, None), ["Dig", "Plant"]);
        assert!(names(either, false, None).is_empty());
    }

    #[test]
    fn views_of_a_block_belong_to_the_page_and_go_with_it() {
        let state = crate::testing::state();
        let view = |name: &str, type_id: &str| {
            save_view(
                &state.conn().unwrap(),
                ViewInput {
                    id: None,
                    type_id: type_id.into(),
                    block_id: Some("block-1".into()),
                    name: name.into(),
                    layout: Layout::Table,
                    config: ViewConfig::default(),
                },
            )
            .unwrap()
        };
        let (first, second) = (view("Tasks", "task"), view("Projects", "project"));
        let names = || -> Vec<String> {
            list_views(&state.conn().unwrap(), None, Some("block-1".into()))
                .unwrap()
                .into_iter()
                .map(|v| v.name)
                .collect()
        };
        assert_eq!(names(), ["Tasks", "Projects"]);
        arrange_views(&state.conn().unwrap(), vec![second, first]).unwrap();
        assert_eq!(names(), ["Projects", "Tasks"]);
        let text = format!("[Tasks]({DATABASE}block-1)");
        let (one, two) = {
            let conn = state.conn().unwrap();
            assert_eq!(
                list_views(&conn, Some("task".into()), None).unwrap()[0].id,
                "task/all"
            );
            let pages = ["A", "B"].map(|title| crate::testing::page(&conn, title, &text));
            for page in &pages {
                pages::trash_page(&conn, page.clone()).unwrap();
            }
            let [one, two] = pages;
            (one, two)
        };
        tauri::async_runtime::block_on(pages::delete_page(&state, one)).unwrap();
        assert_eq!(names().len(), 2);
        tauri::async_runtime::block_on(pages::delete_page(&state, two)).unwrap();
        assert!(names().is_empty());
    }

    #[test]
    fn a_first_own_view_leaves_the_table_in_place() {
        let conn = conn();
        conn.execute("UPDATE views SET deleted = 1", []).unwrap();
        let board = ViewInput {
            id: None,
            type_id: "task".into(),
            block_id: None,
            name: "Board".into(),
            layout: Layout::Board,
            config: ViewConfig::default(),
        };
        save_view(&conn, board).unwrap();
        let names: Vec<String> = list_views(&conn, Some("task".into()), None)
            .unwrap()
            .into_iter()
            .map(|v| v.name)
            .collect();
        assert_eq!(names, [default_view("task").name, "Board".into()]);
    }

    fn found(conn: &Connection, filter: Value) -> Vec<String> {
        let filter = serde_json::from_value(filter).unwrap();
        query_pages(conn, None, Some(vec![filter]), None, None, None, None)
            .unwrap()
            .into_iter()
            .map(|row| row.page.title)
            .collect()
    }

    #[test]
    fn a_deleted_property_leaves_the_views_working() {
        let conn = conn();
        tasks(&conn);
        crate::types::delete_property(&conn, "status".into()).unwrap();
        let ask = |property: &str| {
            let filter = json!({ "property": property, "op": "is", "value": "todo" });
            let sort = json!({ "property": property, "descending": false });
            query_pages(
                &conn,
                Some("task".into()),
                Some(vec![serde_json::from_value(filter).unwrap()]),
                None,
                Some(vec![serde_json::from_value(sort).unwrap()]),
                None,
                None,
            )
        };
        assert_eq!(ask("status").unwrap().len(), 3);
        assert!(ask("never").is_err());
    }

    #[test]
    fn contains_finds_parts_of_words_and_symbols() {
        let conn = conn();
        for title in ["Steuer", "Issue #4", "Plan 2026"] {
            crate::testing::page(&conn, title, "");
        }
        let ask = |value: Value| {
            found(
                &conn,
                json!({ "property": "title", "op": "contains", "value": value }),
            )
        };
        assert!(ask(json!("er")).contains(&"Steuer".to_string()));
        assert_eq!(ask(json!("#")), ["Issue #4"]);
        assert_eq!(ask(json!(2026)), ["Plan 2026"]);
        let is = json!({ "property": "title", "op": "is", "value": 2026 });
        assert!(found(&conn, is).is_empty());
    }

    #[test]
    fn created_is_compared_in_local_time() {
        let moment = "2026-07-01T22:30:00Z";
        let expected = chrono::DateTime::parse_from_rfc3339(moment)
            .unwrap()
            .with_timezone(&chrono::Local);
        let conn = conn();
        let id = crate::testing::page(&conn, "Late", "");
        conn.execute(
            "UPDATE pages SET created_at = ?1 WHERE id = ?2",
            [moment, &id],
        )
        .unwrap();
        let day = expected.format("%Y-%m-%d").to_string();
        let titles = found(
            &conn,
            json!({ "property": "created_at", "op": "is", "value": day }),
        );
        assert_eq!(titles, ["Late"]);
    }
}
