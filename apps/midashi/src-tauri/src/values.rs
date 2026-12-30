use std::collections::HashMap;

use mid_core::records::tombstone;
use mid_core::util::{date_arg, iso};
use mid_core::{msg, tr, AppError, AppResult};
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;

use crate::pages::find;
use crate::rows::{begin, missing_page, put};
use crate::types::{self, Kind, Property};

const MAX_VALUE: usize = 10_000;
const MAX_ITEMS: usize = 500;

#[derive(Debug, Clone, Serialize)]
pub struct PageValue {
    pub property: Property,
    pub value: Value,
}

pub type Values = HashMap<String, Value>;

fn read(raw: Option<String>) -> Value {
    raw.and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or(Value::Null)
}

pub fn raw_of(conn: &Connection, page_id: &str) -> AppResult<Values> {
    Ok(conn
        .prepare("SELECT property_id, value FROM page_values WHERE page_id = ?1 AND deleted = 0")?
        .query_map([page_id], |r| Ok((r.get(0)?, read(r.get(1)?))))?
        .collect::<Result<_, _>>()?)
}

pub fn of_page(
    conn: &Connection,
    page_id: &str,
    type_id: Option<&str>,
) -> AppResult<Vec<PageValue>> {
    let mut values = raw_of(conn, page_id)?;
    let mut out: Vec<PageValue> = Vec::new();
    if let Some(type_id) = type_id {
        for property in types::properties_of(conn, type_id)? {
            let value = values.remove(&property.id).unwrap_or(Value::Null);
            out.push(PageValue { property, value });
        }
    }
    for property in types::list_properties(conn, None)? {
        if let Some(value) = values.remove(&property.id).filter(|v| !v.is_null()) {
            out.push(PageValue { property, value });
        }
    }
    Ok(out)
}

pub fn of_type(conn: &Connection, type_id: Option<&str>) -> AppResult<HashMap<String, Values>> {
    let mut out: HashMap<String, Values> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT v.page_id, v.property_id, v.value FROM page_values v
         JOIN pages p ON p.id = v.page_id
         WHERE (?1 IS NULL OR p.type_id = ?1) AND p.deleted = 0 AND v.deleted = 0 AND v.value IS NOT NULL",
    )?;
    let mut rows = stmt.query([type_id])?;
    while let Some(row) = rows.next()? {
        out.entry(row.get(0)?)
            .or_default()
            .insert(row.get(1)?, read(row.get(2)?));
    }
    Ok(out)
}

fn invalid(property: &Property) -> AppError {
    let name = &property.name;
    msg(tr!(
        "This value does not fit {name}",
        "Dieser Wert passt nicht zu {name}"
    ))
}

fn items(value: &Value) -> Option<Vec<String>> {
    let list = match value {
        Value::String(one) => vec![one.clone()],
        Value::Array(many) => many
            .iter()
            .map(|v| v.as_str().map(String::from))
            .collect::<Option<_>>()?,
        _ => return None,
    };
    let mut seen: Vec<String> = Vec::new();
    for item in list {
        if !seen.contains(&item) {
            seen.push(item);
        }
    }
    (seen.len() <= MAX_ITEMS).then_some(seen)
}

pub fn option_id(property: &Property, wanted: &str) -> Option<String> {
    property
        .options
        .iter()
        .find(|o| o.id == wanted)
        .or_else(|| {
            property
                .options
                .iter()
                .find(|o| o.name.eq_ignore_ascii_case(wanted))
        })
        .map(|o| o.id.clone())
}

fn moment(text: &str) -> Option<String> {
    let text = text.trim();
    let (date, time) = text.split_once(['T', ' ']).unwrap_or((text, ""));
    let date = iso(date_arg(date).ok()?);
    if time.is_empty() {
        return Some(date);
    }
    let (hour, minute) = time.get(..5)?.split_once(':')?;
    let two = |part: &str, limit: u8| -> Option<u8> {
        let digits = part.len() == 2 && part.bytes().all(|b| b.is_ascii_digit());
        part.parse().ok().filter(|n| digits && *n < limit)
    };
    Some(format!(
        "{date}T{:02}:{:02}",
        two(hour, 24)?,
        two(minute, 60)?
    ))
}

pub fn checked(conn: &Connection, property: &Property, value: Value) -> AppResult<Option<Value>> {
    let wrong = || invalid(property);
    let empty = match &value {
        Value::Null => true,
        Value::String(text) => text.trim().is_empty(),
        Value::Array(list) => list.is_empty(),
        _ => false,
    };
    if empty {
        return Ok(None);
    }
    let checked = match property.kind {
        Kind::Text | Kind::Url => {
            let text = value.as_str().ok_or_else(wrong)?.trim().to_string();
            if text.len() > MAX_VALUE {
                return Err(wrong());
            }
            Value::String(text)
        }
        Kind::Number => match &value {
            Value::Number(number) if number.as_f64().is_some_and(f64::is_finite) => value,
            _ => return Err(wrong()),
        },
        Kind::Date => Value::String(moment(value.as_str().ok_or_else(wrong)?).ok_or_else(wrong)?),
        Kind::Checkbox => match value {
            Value::Bool(false) => return Ok(None),
            Value::Bool(true) => value,
            _ => return Err(wrong()),
        },
        Kind::Select => {
            Value::String(option_id(property, value.as_str().ok_or_else(wrong)?).ok_or_else(wrong)?)
        }
        Kind::MultiSelect => items(&value)
            .ok_or_else(wrong)?
            .iter()
            .map(|item| option_id(property, item).map(Value::String))
            .collect::<Option<Value>>()
            .ok_or_else(wrong)?,
        Kind::Relation => {
            let pages = items(&value).ok_or_else(wrong)?;
            for page in &pages {
                find(conn, page)?.ok_or_else(missing_page)?;
            }
            Value::from(pages)
        }
        Kind::Files => {
            let files = items(&value).ok_or_else(wrong)?;
            for file in &files {
                crate::files::get_file(conn, file.clone())?;
            }
            Value::from(files)
        }
    };
    Ok(Some(checked))
}

pub fn value_id(page_id: &str, property_id: &str) -> String {
    format!("{page_id}/{property_id}")
}

pub fn write(
    conn: &Connection,
    page_id: &str,
    property_id: &str,
    value: Option<&Value>,
) -> AppResult<()> {
    let id = value_id(page_id, property_id);
    let Some(value) = value else {
        tombstone(conn, "page_values", &id, &["page_id", "property_id"])?;
        return Ok(());
    };
    let json = value.to_string();
    let current: Option<Option<String>> = conn
        .query_row(
            "SELECT value FROM page_values WHERE id = ?1 AND deleted = 0",
            [&id],
            |r| r.get(0),
        )
        .optional()?;
    if current.flatten().as_ref() == Some(&json) {
        return Ok(());
    }
    put(
        conn,
        "page_values",
        &id,
        &[
            ("page_id", &page_id),
            ("property_id", &property_id),
            ("value", &json),
        ],
    )?;
    Ok(())
}

pub fn set_value(
    conn: &Connection,
    page_id: String,
    property_id: String,
    value: Value,
) -> AppResult<()> {
    let tx = begin(conn)?;
    set(&tx, &page_id, &property_id, value)?;
    tx.commit()?;
    Ok(())
}

fn without_lost(
    conn: &Connection,
    property: &Property,
    page_id: &str,
    value: Value,
) -> AppResult<Value> {
    let Value::Array(list) = value else {
        return Ok(value);
    };
    let stored = raw_of(conn, page_id)?.remove(&property.id);
    let stored = stored.as_ref().and_then(Value::as_array);
    let mut kept = Vec::new();
    for item in list {
        let old = stored.is_some_and(|stored| stored.contains(&item));
        let id = item.as_str().unwrap_or_default();
        let lost = old
            && match property.kind {
                Kind::Relation => find(conn, id)?.is_none(),
                Kind::MultiSelect => option_id(property, id).is_none(),
                Kind::Files => crate::files::get_file(conn, id.into()).is_err(),
                _ => false,
            };
        if !lost {
            kept.push(item);
        }
    }
    Ok(Value::Array(kept))
}

pub fn set(conn: &Connection, page_id: &str, property_id: &str, value: Value) -> AppResult<()> {
    let property = types::property(conn, property_id)?;
    let value = without_lost(conn, &property, page_id, value)?;
    let value = checked(conn, &property, value)?;
    find(conn, page_id)?.ok_or_else(missing_page)?;
    write(conn, page_id, property_id, value.as_ref())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::pages::get_page;
    use crate::testing::{conn, page, typed};

    fn set(conn: &Connection, page: &str, property: &str, value: Value) -> AppResult<()> {
        set_value(conn, page.into(), property.into(), value)
    }

    fn value(conn: &Connection, page: &str, property: &str) -> Value {
        get_page(conn, page.into())
            .unwrap()
            .values
            .into_iter()
            .find(|v| v.property.id == property)
            .map_or(Value::Null, |v| v.value)
    }

    #[test]
    fn a_page_shows_the_properties_of_its_type_and_keeps_others_that_have_a_value() {
        let conn = conn();
        let task = typed(&conn, "Water plants", "task");
        set(&conn, &task, "status", json!("done")).unwrap();
        set(&conn, &task, "email", json!("a@example.org")).unwrap();
        let ids: Vec<String> = get_page(&conn, task)
            .unwrap()
            .values
            .into_iter()
            .map(|v| v.property.id)
            .collect();
        assert_eq!(ids, ["status", "due", "project", "email"]);
    }

    #[test]
    fn values_are_checked_against_the_kind() {
        let conn = conn();
        let task = typed(&conn, "Water plants", "task");
        let garden = typed(&conn, "Garden", "project");
        for (property, given, kept) in [
            ("status", json!("In progress"), json!("doing")),
            ("due", json!("2026-03-01"), json!("2026-03-01")),
            ("project", json!(garden), json!([garden])),
            ("email", json!(" a@b.c "), json!("a@b.c")),
        ] {
            set(&conn, &task, property, given).unwrap();
            assert_eq!(value(&conn, &task, property), kept);
        }
        for (property, wrong) in [
            ("status", json!("nope")),
            ("due", json!("soon")),
            ("project", json!(["missing"])),
            ("email", json!(3)),
            ("missing", json!("x")),
        ] {
            assert!(set(&conn, &task, property, wrong).is_err(), "{property}");
        }
        set(&conn, &task, "status", Value::Null).unwrap();
        assert_eq!(value(&conn, &task, "status"), Value::Null);
        set(&conn, &task, "status", json!("todo")).unwrap();
        assert_eq!(value(&conn, &task, "status"), json!("todo"));
    }

    #[test]
    fn a_date_can_have_a_time_and_files_have_to_exist() {
        let state = crate::testing::state();
        let conn = state.conn().unwrap();
        let task = typed(&conn, "Dig", "task");
        for (given, kept) in [
            ("2026-03-01T09:20", "2026-03-01T09:20"),
            ("2026-03-01 09:20:30", "2026-03-01T09:20"),
        ] {
            set(&conn, &task, "due", json!(given)).unwrap();
            assert_eq!(value(&conn, &task, "due"), json!(kept));
        }
        for wrong in [
            "2026-03-01T24:00",
            "2026-03-01T9:20",
            "2026-03-01T",
            "T09:20",
        ] {
            let result = set(&conn, &task, "due", json!(wrong));
            assert!(
                result.is_err() || value(&conn, &task, "due") == json!("2026-03-01"),
                "{wrong}"
            );
        }
        let plan = crate::types::save_property(
            &conn,
            Some("task".into()),
            crate::types::PropertyInput {
                id: None,
                name: "Plan".into(),
                kind: Kind::Files,
                options: vec![],
                target: None,
            },
        )
        .unwrap();
        let file = crate::files::add(&conn, &state.files_dir(), "plan.pdf", b"x").unwrap();
        assert!(set(&conn, &task, &plan, json!(["missing"])).is_err());
        set(&conn, &task, &plan, json!([file.id])).unwrap();
        conn.execute(
            "UPDATE files SET updated_at = '2020-01-01T00:00:00.000Z'",
            [],
        )
        .unwrap();
        crate::files::sweep(&conn, &state.files_dir()).unwrap();
        assert!(crate::files::get_file(&conn, file.id.clone()).is_ok());
        set(&conn, &task, &plan, Value::Null).unwrap();
        crate::files::sweep(&conn, &state.files_dir()).unwrap();
        assert!(crate::files::get_file(&conn, file.id).is_err());
        let _ = page(&conn, "A", "");
        assert!(set(&conn, "nope", "email", json!("x")).is_err());
        std::fs::remove_dir_all(&state.dir).unwrap();
    }

    #[test]
    fn a_deleted_page_does_not_block_a_relation() {
        let conn = conn();
        let task = typed(&conn, "Dig", "task");
        let (garden, shed) = (page(&conn, "Garden", ""), page(&conn, "Shed", ""));
        let yard = page(&conn, "Yard", "");
        set(&conn, &task, "project", serde_json::json!([&garden, &shed])).unwrap();
        crate::pages::trash_page(&conn, shed.clone()).unwrap();
        crate::pages::remove(&conn, &shed).unwrap();
        let next = json!([&garden, &shed, &yard]);
        set(&conn, &task, "project", next).unwrap();
        assert_eq!(value(&conn, &task, "project"), json!([garden, yard]));
        assert!(set(&conn, &task, "project", json!(["unknown"])).is_err());
    }
}
