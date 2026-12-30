use mid_core::records::tombstone;
use mid_core::util::{clean, new_id, required};
use mid_core::{msg, tr, AppError, AppResult};
use rusqlite::{Connection, OptionalExtension, Row};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::rows::{begin, ids, position_of, put};
use crate::spaces;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Text,
    Number,
    Date,
    Checkbox,
    Select,
    MultiSelect,
    Url,
    Relation,
    Files,
}

impl Kind {
    pub fn key(self) -> &'static str {
        match self {
            Kind::Text => "text",
            Kind::Number => "number",
            Kind::Date => "date",
            Kind::Checkbox => "checkbox",
            Kind::Select => "select",
            Kind::MultiSelect => "multi_select",
            Kind::Url => "url",
            Kind::Relation => "relation",
            Kind::Files => "files",
        }
    }

    pub fn parse(key: &str) -> Self {
        serde_json::from_value(serde_json::Value::String(key.into())).unwrap_or(Kind::Text)
    }

    fn has_options(self) -> bool {
        matches!(self, Kind::Select | Kind::MultiSelect)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Choice {
    #[serde(default)]
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Property {
    pub id: String,
    pub space_id: String,
    pub name: String,
    pub kind: Kind,
    pub options: Vec<Choice>,
    pub target: Option<String>,
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
pub struct PropertyInput {
    pub id: Option<String>,
    pub name: String,
    pub kind: Kind,
    #[serde(default)]
    pub options: Vec<Choice>,
    pub target: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Type {
    pub id: String,
    pub space_id: String,
    pub name: String,
    pub icon: Option<String>,
    pub template: String,
    pub properties: Vec<Property>,
    pub pages: i64,
}

#[derive(Debug, Deserialize, JsonSchema)]
pub struct TypeInput {
    pub id: Option<String>,
    pub space_id: Option<String>,
    pub name: String,
    pub icon: Option<String>,
    pub template: String,
    pub properties: Vec<PropertyInput>,
}

const PROPERTY: &str = "SELECT p.id, p.name, p.kind, p.options, p.target, p.space_id
    FROM properties p";

fn to_property(r: &Row) -> rusqlite::Result<Property> {
    Ok(Property {
        id: r.get(0)?,
        name: r.get(1)?,
        kind: Kind::parse(&r.get::<_, String>(2)?),
        options: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(),
        target: r.get(4)?,
        space_id: r.get(5)?,
    })
}

pub fn list_properties(conn: &Connection, space_id: Option<String>) -> AppResult<Vec<Property>> {
    let mut all: Vec<Property> = conn
        .prepare(&format!(
            "{PROPERTY} WHERE p.deleted = 0 AND (?1 IS NULL OR p.space_id = ?1)"
        ))?
        .query_map([space_id], to_property)?
        .collect::<Result<_, _>>()?;
    all.sort_by_key(|p| (p.name.to_lowercase(), p.id.clone()));
    Ok(all)
}

pub fn property(conn: &Connection, id: &str) -> AppResult<Property> {
    list_properties(conn, None)?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(missing_property)
}

fn missing_property() -> AppError {
    msg(tr!(
        "This property does not exist",
        "Diese Eigenschaft gibt es nicht"
    ))
}

pub fn properties_of(conn: &Connection, type_id: &str) -> AppResult<Vec<Property>> {
    Ok(conn
        .prepare(&format!(
            "{PROPERTY} JOIN type_properties t ON t.property_id = p.id
             WHERE p.deleted = 0 AND t.deleted = 0 AND t.type_id = ?1
             ORDER BY t.position, t.id"
        ))?
        .query_map([type_id], to_property)?
        .collect::<Result<_, _>>()?)
}

pub fn list_types(conn: &Connection, space_id: Option<String>) -> AppResult<Vec<Type>> {
    let mut types: Vec<Type> = conn
        .prepare(
            "SELECT t.id, t.name, t.icon, t.template, t.space_id,
                (SELECT COUNT(*) FROM pages p WHERE p.type_id = t.id AND p.deleted = 0 AND p.trashed_at IS NULL)
             FROM types t WHERE t.deleted = 0 AND (?1 IS NULL OR t.space_id = ?1)
             ORDER BY t.position, t.name, t.id",
        )?
        .query_map([space_id], |r| {
            Ok(Type {
                id: r.get(0)?,
                name: r.get(1)?,
                icon: r.get(2)?,
                template: r.get(3)?,
                space_id: r.get(4)?,
                properties: Vec::new(),
                pages: r.get(5)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    for kind in &mut types {
        kind.properties = properties_of(conn, &kind.id)?;
    }
    Ok(types)
}

pub fn space_of(conn: &Connection, type_id: &str) -> AppResult<String> {
    conn.query_row(
        "SELECT space_id FROM types WHERE id = ?1 AND deleted = 0",
        [type_id],
        |r| r.get(0),
    )
    .optional()?
    .ok_or_else(missing_type)
}

pub fn missing_type() -> AppError {
    msg(tr!("This type does not exist", "Diesen Typ gibt es nicht"))
}

fn clean_options(options: Vec<Choice>) -> AppResult<Vec<Choice>> {
    options
        .into_iter()
        .map(|o| {
            Ok(Choice {
                name: required(&o.name, &tr!("Name", "Name"))?,
                id: clean(Some(o.id)).unwrap_or_else(new_id),
                color: clean(Some(o.color)).unwrap_or_else(|| "neutral".into()),
            })
        })
        .collect()
}

fn write_property(conn: &Connection, space_id: &str, input: PropertyInput) -> AppResult<String> {
    let name = required(&input.name, &tr!("Name", "Name"))?;
    let options = if input.kind.has_options() {
        clean_options(input.options)?
    } else {
        Vec::new()
    };
    let target = clean(input.target).filter(|_| input.kind == Kind::Relation);
    let id = match clean(input.id) {
        Some(id) => {
            let current = property(conn, &id)?;
            if current.space_id != space_id {
                return Err(missing_property());
            }
            if current.kind != input.kind {
                return Err(msg(tr!(
                    "The kind of {name} cannot be changed",
                    "Die Art von {name} lässt sich nicht ändern"
                )));
            }
            if (&current.name, &current.options, &current.target) == (&name, &options, &target) {
                return Ok(id);
            }
            id
        }
        None => new_id(),
    };
    put(
        conn,
        "properties",
        &id,
        &[
            ("name", &name),
            ("kind", &input.kind.key()),
            ("options", &serde_json::to_string(&options)?),
            ("target", &target),
            ("space_id", &space_id),
        ],
    )?;
    Ok(id)
}

pub fn save_type(conn: &Connection, input: TypeInput) -> AppResult<String> {
    let name = required(&input.name, &tr!("Name", "Name"))?;
    let icon = crate::pages::clean_icon(input.icon)?;
    let types = list_types(conn, None)?;
    let current = match clean(input.id) {
        Some(id) => Some(types.iter().find(|t| t.id == id).ok_or_else(missing_type)?),
        None => None,
    };
    let id = current.map_or_else(new_id, |t| t.id.clone());
    let space_id = match current {
        Some(kind) => kind.space_id.clone(),
        None => spaces::or_first(conn, input.space_id)?,
    };
    let tx = begin(conn)?;
    let same =
        current.is_some_and(|t| (&t.name, &t.icon, &t.template) == (&name, &icon, &input.template));
    if !same {
        let position = position_of(&tx, "types", &id)?;
        put(
            &tx,
            "types",
            &id,
            &[
                ("name", &name),
                ("icon", &icon),
                ("template", &input.template),
                ("position", &position),
                ("space_id", &space_id),
            ],
        )?;
    }
    let mut kept: Vec<String> = Vec::new();
    for property in input.properties {
        let property = write_property(&tx, &space_id, property)?;
        if !kept.contains(&property) {
            kept.push(property);
        }
    }
    link(&tx, &id, &kept)?;
    tx.commit()?;
    Ok(id)
}

pub fn save_property(
    conn: &Connection,
    type_id: Option<String>,
    input: PropertyInput,
) -> AppResult<String> {
    let space_id = match (&type_id, &input.id) {
        (Some(type_id), _) => space_of(conn, type_id)?,
        (None, Some(id)) => property(conn, id)?.space_id,
        (None, None) => return Err(missing_type()),
    };
    let tx = begin(conn)?;
    let id = write_property(&tx, &space_id, input)?;
    if let Some(type_id) = &type_id {
        let mut kept: Vec<String> = linked(&tx, type_id)?;
        if !kept.contains(&id) {
            kept.push(id.clone());
            link(&tx, type_id, &kept)?;
        }
    }
    tx.commit()?;
    Ok(id)
}

pub fn unlink_property(conn: &Connection, type_id: String, property_id: String) -> AppResult<()> {
    space_of(conn, &type_id)?;
    let tx = begin(conn)?;
    let mut kept = linked(&tx, &type_id)?;
    kept.retain(|id| *id != property_id);
    link(&tx, &type_id, &kept)?;
    tx.commit()?;
    Ok(())
}

fn linked(conn: &Connection, type_id: &str) -> AppResult<Vec<String>> {
    Ok(properties_of(conn, type_id)?
        .into_iter()
        .map(|p| p.id)
        .collect())
}

fn link(conn: &Connection, type_id: &str, properties: &[String]) -> AppResult<()> {
    let current: Vec<(String, String, i64)> = conn
        .prepare("SELECT id, property_id, position FROM type_properties WHERE type_id = ?1 AND deleted = 0")?
        .query_map([type_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    for (id, property, _) in &current {
        if !properties.contains(property) {
            tombstone(conn, "type_properties", id, &["type_id", "property_id"])?;
        }
    }
    for (position, property) in (0i64..).zip(properties) {
        if current
            .iter()
            .any(|(_, id, at)| id == property && *at == position)
        {
            continue;
        }
        put(
            conn,
            "type_properties",
            &format!("{type_id}/{property}"),
            &[
                ("type_id", &type_id),
                ("property_id", property),
                ("position", &position),
            ],
        )?;
    }
    Ok(())
}

pub fn delete_type(conn: &Connection, id: String) -> AppResult<()> {
    let tx = begin(conn)?;
    remove_type(&tx, &id)?;
    tx.commit()?;
    Ok(())
}

pub fn remove_type(conn: &Connection, id: &str) -> AppResult<()> {
    if !tombstone(conn, "types", id, &["space_id"])? {
        return Err(missing_type());
    }
    link(conn, id, &[])?;
    for view in ids(
        conn,
        "SELECT id FROM views WHERE type_id = ?1 AND deleted = 0",
        id,
    )? {
        tombstone(conn, "views", &view, &["type_id", "block_id"])?;
    }
    Ok(())
}

pub fn delete_property(conn: &Connection, id: String) -> AppResult<()> {
    let tx = begin(conn)?;
    remove_property(&tx, &id)?;
    tx.commit()?;
    Ok(())
}

pub fn remove_property(conn: &Connection, id: &str) -> AppResult<()> {
    property(conn, id)?;
    for link in ids(
        conn,
        "SELECT id FROM type_properties WHERE property_id = ?1 AND deleted = 0",
        id,
    )? {
        tombstone(conn, "type_properties", &link, &["type_id", "property_id"])?;
    }
    for value in ids(
        conn,
        "SELECT id FROM page_values WHERE property_id = ?1 AND deleted = 0",
        id,
    )? {
        tombstone(conn, "page_values", &value, &["page_id", "property_id"])?;
    }
    tombstone(conn, "properties", id, &["space_id"])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pages::{create_page, get_page, NewPage};
    use crate::testing::{conn, typed};
    use crate::values::set_value;
    use serde_json::json;

    fn field(name: &str, kind: Kind) -> PropertyInput {
        PropertyInput {
            id: None,
            name: name.into(),
            kind,
            options: Vec::new(),
            target: None,
        }
    }

    fn input_of(kind: &Type) -> TypeInput {
        TypeInput {
            id: Some(kind.id.clone()),
            space_id: None,
            name: kind.name.clone(),
            icon: kind.icon.clone(),
            template: kind.template.clone(),
            properties: kind
                .properties
                .iter()
                .map(|p| PropertyInput {
                    id: Some(p.id.clone()),
                    name: p.name.clone(),
                    kind: p.kind,
                    options: p.options.clone(),
                    target: p.target.clone(),
                })
                .collect(),
        }
    }

    fn find(conn: &Connection, id: &str) -> Type {
        list_types(conn, None)
            .unwrap()
            .into_iter()
            .find(|t| t.id == id)
            .unwrap()
    }

    fn stamps(conn: &Connection) -> Vec<String> {
        conn.prepare(
            "SELECT id || updated_at FROM types UNION ALL SELECT id || updated_at FROM properties
             UNION ALL SELECT id || updated_at FROM type_properties ORDER BY 1",
        )
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
    }

    #[test]
    fn an_own_type_can_be_created_and_used() {
        let conn = conn();
        let mut genre = field("Genre", Kind::Select);
        genre.options = vec![Choice {
            id: String::new(),
            name: "Crime".into(),
            color: String::new(),
        }];
        let book = save_type(
            &conn,
            TypeInput {
                id: None,
                space_id: None,
                name: " Book ".into(),
                icon: Some("book:info".into()),
                template: "## Notes".into(),
                properties: vec![field("Rating", Kind::Number), genre],
            },
        )
        .unwrap();
        let kind = find(&conn, &book);
        assert_eq!(kind.name, "Book");
        assert_eq!(kind.properties[1].options[0].name, "Crime");
        let page = create_page(
            &conn,
            NewPage {
                title: "Snow".into(),
                type_id: Some(book.clone()),
                ..Default::default()
            },
        )
        .unwrap();
        set_value(
            &conn,
            page.clone(),
            kind.properties[0].id.clone(),
            json!(4.5),
        )
        .unwrap();
        let page = get_page(&conn, page).unwrap();
        assert_eq!(page.markdown, "## Notes");
        assert_eq!(page.values[0].value, json!(4.5));
        assert_eq!(find(&conn, &book).pages, 1);
    }

    #[test]
    fn saving_a_type_unchanged_touches_nothing() {
        let conn = conn();
        let before = stamps(&conn);
        save_type(&conn, input_of(&find(&conn, "task"))).unwrap();
        assert_eq!(stamps(&conn), before);
    }

    #[test]
    fn properties_can_be_reordered_removed_and_taken_back() {
        let conn = conn();
        let task = typed(&conn, "Water plants", "task");
        set_value(&conn, task.clone(), "due".into(), json!("2026-03-01")).unwrap();
        let mut input = input_of(&find(&conn, "task"));
        input.properties.reverse();
        input.properties.remove(1);
        save_type(&conn, input).unwrap();
        let order = |conn: &Connection| -> Vec<String> {
            find(conn, "task")
                .properties
                .into_iter()
                .map(|p| p.id)
                .collect()
        };
        assert_eq!(order(&conn), ["project", "status"]);
        assert_eq!(
            get_page(&conn, task).unwrap().values[2].value,
            json!("2026-03-01")
        );
        let mut input = input_of(&find(&conn, "task"));
        let due = property(&conn, "due").unwrap();
        input.properties.push(PropertyInput {
            id: Some(due.id),
            ..field("Due", Kind::Date)
        });
        save_type(&conn, input).unwrap();
        assert_eq!(order(&conn), ["project", "status", "due"]);
    }

    #[test]
    fn the_kind_of_a_property_stays() {
        let conn = conn();
        let mut input = input_of(&find(&conn, "task"));
        input.properties[1].kind = Kind::Text;
        assert!(save_type(&conn, input).is_err());
    }

    #[test]
    fn deleting_a_type_keeps_its_pages() {
        let conn = conn();
        let task = typed(&conn, "Water plants", "task");
        delete_type(&conn, "task".into()).unwrap();
        assert_eq!(get_page(&conn, task).unwrap().summary.type_id, None);
        assert!(delete_type(&conn, "task".into()).is_err());
    }

    #[test]
    fn deleting_a_property_deletes_its_values() {
        let conn = conn();
        let task = typed(&conn, "Water plants", "task");
        set_value(&conn, task.clone(), "due".into(), json!("2026-03-01")).unwrap();
        delete_property(&conn, "due".into()).unwrap();
        assert_eq!(get_page(&conn, task).unwrap().values.len(), 2);
        assert!(property(&conn, "due").is_err());
    }

    #[test]
    fn a_column_can_be_added_renamed_and_taken_off() {
        let conn = conn();
        let place = save_property(&conn, Some("task".into()), field("Place", Kind::Text)).unwrap();
        let ids = |conn: &Connection| linked(conn, "task").unwrap();
        assert_eq!(ids(&conn), ["status", "due", "project", place.as_str()]);
        let renamed = PropertyInput {
            id: Some(place.clone()),
            ..field("Room", Kind::Text)
        };
        save_property(&conn, None, renamed).unwrap();
        assert_eq!(property(&conn, &place).unwrap().name, "Room");
        assert!(save_property(&conn, None, field("Lost", Kind::Text)).is_err());
        unlink_property(&conn, "task".into(), place.clone()).unwrap();
        assert_eq!(ids(&conn), ["status", "due", "project"]);
        assert!(property(&conn, &place).is_ok());
    }

    #[test]
    fn a_new_type_comes_last_after_one_was_deleted() {
        let conn = conn();
        let add = |name: &str| {
            let input = serde_json::json!({ "name": name, "template": "", "properties": [] });
            save_type(&conn, serde_json::from_value(input).unwrap()).unwrap()
        };
        let (a, _, _) = (add("A"), add("B"), add("C"));
        delete_type(&conn, a).unwrap();
        add("D");
        let names: Vec<String> = list_types(&conn, None)
            .unwrap()
            .into_iter()
            .map(|t| t.name)
            .collect();
        assert_eq!(names[names.len() - 3..], ["B", "C", "D"]);
    }
}
