use mid_core::commands::unstring_json_args;
use mid_core::util::clean;
use mid_core::{msg, tr, AppError, AppResult, AppState};
use rusqlite::Connection;
use serde_json::{json, Value};

use crate::formula::{checked, checked_text, Column};
use crate::spaces::{self, NavInput, NavKind};
use crate::types::{self, Choice, Kind, Property};
use crate::values;
use crate::views::{self, Filter, Op, ViewConfig, ViewInput, THIS};

const BUILT_IN: [&str; 3] = ["title", "created_at", "changed_at"];
const COLORS: [&str; 9] = [
    "", "neutral", "info", "pos", "warn", "neg", "violet", "teal", "pink",
];
const CHARTS: [&str; 4] = ["", "bar", "line", "donut"];
const FORMATS: [&str; 3] = ["", "number", "percent"];

pub fn before_call(state: &AppState, tool: &str, args: &mut Value) -> Option<String> {
    let check = match tool {
        "save_view" => save_view,
        "save_type" => save_type,
        "save_property" => save_property,
        "save_nav" => save_nav,
        _ => return None,
    };
    *args = unstring_json_args(args.take());
    state
        .conn()
        .and_then(|conn| check(&conn, &mut args["input"]))
        .err()
        .map(|e| e.to_string())
}

fn save_view(conn: &Connection, sent: &mut Value) -> AppResult<()> {
    let Ok(input) = serde_json::from_value::<ViewInput>(sent.clone()) else {
        return Ok(());
    };
    let config = check_view(conn, input)?;
    fill(&mut sent["config"], &config)
}

fn save_type(conn: &Connection, sent: &mut Value) -> AppResult<()> {
    let properties = sent.get_mut("properties").and_then(Value::as_array_mut);
    for property in properties.into_iter().flatten() {
        let known = property["id"].as_str().is_some_and(|id| !id.is_empty());
        for field in ["options", "target"] {
            if known && property.get(field).is_none() {
                return Err(wrong(
                    "properties",
                    tr!(
                        "{field} is missing. Read the type first and send every field of its properties.",
                        "{field} fehlt. Den Typ zuerst lesen und alle Felder seiner Eigenschaften mitschicken."
                    ),
                ));
            }
        }
        save_property(conn, property)?;
    }
    Ok(())
}

fn save_property(conn: &Connection, sent: &mut Value) -> AppResult<()> {
    if let Some(target) = sent["target"].as_str().filter(|id| !id.is_empty()) {
        types::space_of(conn, target).map_err(|e| wrong("target", e))?;
    }
    let Some(options) = sent.get("options").and_then(Value::as_array) else {
        return Ok(());
    };
    let Ok(mut options) = options
        .iter()
        .map(|option| serde_json::from_value(option.clone()))
        .collect::<Result<Vec<Choice>, _>>()
    else {
        return Ok(());
    };
    let current = match sent["id"].as_str().filter(|id| !id.is_empty()) {
        Some(id) => types::property(conn, id)?.options,
        None => Vec::new(),
    };
    let mut taken: Vec<String> = Vec::new();
    for option in options.iter().filter(|option| !option.id.is_empty()) {
        if taken.contains(&option.id) {
            let id = &option.id;
            return Err(wrong(
                "options",
                tr!("The id {id} is there twice", "Die id {id} ist doppelt"),
            ));
        }
        taken.push(option.id.clone());
    }
    for option in &mut options {
        one_of("color", &option.color, &COLORS)?;
        let same = current
            .iter()
            .find(|known| known.name == option.name && !taken.contains(&known.id));
        if let Some(known) = same.filter(|_| option.id.is_empty()) {
            option.id = known.id.clone();
            taken.push(known.id.clone());
        }
    }
    for gone in &current {
        if options.iter().any(|option| option.id == gone.id) {
            continue;
        }
        let pages: i64 = conn.query_row(
            "SELECT COUNT(*) FROM page_values v JOIN pages p ON p.id = v.page_id AND p.deleted = 0
             WHERE v.property_id = ?1 AND v.deleted = 0 AND json_valid(v.value)
                AND EXISTS (SELECT 1 FROM json_each(v.value) j WHERE j.value = ?2)",
            [sent["id"].as_str().unwrap_or_default(), &gone.id],
            |r| r.get(0),
        )?;
        if pages > 0 {
            let name = &gone.name;
            return Err(wrong(
                "options",
                tr!(
                    "{name} is still used by {pages} pages",
                    "{name} steht noch auf {pages} Seiten"
                ),
            ));
        }
    }
    sent["options"] = serde_json::to_value(options)?;
    Ok(())
}

fn save_nav(conn: &Connection, sent: &mut Value) -> AppResult<()> {
    let Ok(input) = serde_json::from_value::<NavInput>(sent.clone()) else {
        return Ok(());
    };
    let target = clean(input.target).unwrap_or_default();
    let space = match input.kind {
        NavKind::Group => input.space_id.clone(),
        NavKind::Type => types::space_of(conn, &target)?,
        NavKind::View => types::space_of(conn, &views::view(conn, &target)?.type_id)?,
        NavKind::Page => {
            crate::pages::find(conn, &target)?
                .filter(|page| page.trashed_at.is_none())
                .ok_or_else(crate::rows::missing_page)?
                .space_id
        }
    };
    if space != input.space_id {
        return Err(wrong(
            "target",
            tr!(
                "This is in another space",
                "Das liegt in einem anderen Space"
            ),
        ));
    }
    if let Some(parent) = clean(input.parent) {
        let groups = spaces::list_nav(conn, input.space_id)?;
        if !groups
            .iter()
            .any(|n| n.id == parent && n.kind == NavKind::Group)
        {
            return Err(wrong(
                "parent",
                tr!("This is not a group", "Das ist keine Gruppe"),
            ));
        }
    }
    Ok(())
}

fn fill(sent: &mut Value, config: &ViewConfig) -> AppResult<()> {
    let config = serde_json::to_value(config)?;
    for (key, value) in sent.as_object_mut().into_iter().flatten() {
        *value = config.get(key).cloned().ok_or_else(|| {
            msg(tr!(
                "config has no field {key}",
                "config hat kein Feld {key}"
            ))
        })?;
    }
    Ok(())
}

fn wrong(field: &str, reason: impl std::fmt::Display) -> AppError {
    msg(format!("{field}: {reason}"))
}

fn one_of(field: &str, value: &str, known: &[&str]) -> AppResult<()> {
    if known.contains(&value) {
        return Ok(());
    }
    let known = known[1..].join(", ");
    Err(wrong(
        field,
        tr!(
            "{value} is not known. Possible are {known}.",
            "{value} ist nicht bekannt. Möglich sind {known}."
        ),
    ))
}

struct Fields {
    type_name: String,
    properties: Vec<Property>,
}

impl Fields {
    fn find(&self, field: &str, id: &str) -> AppResult<&Property> {
        self.properties.iter().find(|p| p.id == id).ok_or_else(|| {
            let name = &self.type_name;
            wrong(
                field,
                tr!(
                    "{name} has no property with the id {id}. list_types shows the ids.",
                    "{name} hat keine Eigenschaft mit der id {id}. list_types zeigt die ids."
                ),
            )
        })
    }

    fn known<'a>(
        &self,
        field: &str,
        ids: impl IntoIterator<Item = &'a String>,
        built_in: &[&str],
    ) -> AppResult<()> {
        for id in ids {
            if !built_in.contains(&id.as_str()) {
                self.find(field, id)?;
            }
        }
        Ok(())
    }

    fn of_kind(&self, field: &str, id: Option<&String>, kinds: &[Kind]) -> AppResult<()> {
        let Some(id) = id else {
            return Ok(());
        };
        let property = self.find(field, id)?;
        if kinds.contains(&property.kind) {
            return Ok(());
        }
        let name = &property.name;
        Err(wrong(
            field,
            tr!(
                "{name} has the wrong kind for this",
                "{name} hat dafür die falsche Art"
            ),
        ))
    }
}

fn check_place(conn: &Connection, input: &ViewInput) -> AppResult<()> {
    let block_id = clean(input.block_id.clone());
    if let Some(id) = clean(input.id.clone()) {
        let here = views::list_views(conn, Some(input.type_id.clone()), block_id)?;
        if here.iter().any(|view| view.id == id) {
            return Ok(());
        }
        views::view(conn, &id)?;
        return Err(msg(tr!(
            "type_id and block_id of a view cannot be changed",
            "type_id und block_id einer Ansicht lassen sich nicht ändern"
        )));
    }
    let valid = block_id.is_none_or(|id| {
        id.len() <= 64
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_:".contains(&b))
    });
    if valid {
        return Ok(());
    }
    Err(msg(tr!(
        "block_id may only have up to 64 letters, digits, - and _",
        "block_id darf nur bis zu 64 Buchstaben, Ziffern, - und _ haben"
    )))
}

fn check_option(property: &Property, wanted: &Value) -> AppResult<Value> {
    if let Some(id) = wanted
        .as_str()
        .and_then(|wanted| values::option_id(property, wanted))
    {
        return Ok(json!(id));
    }
    let wanted = wanted
        .as_str()
        .map_or_else(|| wanted.to_string(), Into::into);
    let name = &property.name;
    let known = property
        .options
        .iter()
        .map(|o| o.name.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    Err(msg(tr!(
        "{name} has no option {wanted}. Possible are {known}.",
        "{name} hat keine Option {wanted}. Möglich sind {known}."
    )))
}

fn check_value(conn: &Connection, property: &Property, value: Value) -> AppResult<Value> {
    match (property.kind, &value) {
        (_, Value::Null) => Ok(value),
        (Kind::Text | Kind::Url, Value::String(_) | Value::Number(_)) => Ok(value),
        (Kind::Date, Value::String(text)) if views::day(text).is_some() => Ok(value),
        (Kind::Checkbox, Value::Bool(_)) => Ok(value),
        (Kind::Select | Kind::MultiSelect, Value::Array(list)) => {
            list.iter().map(|one| check_option(property, one)).collect()
        }
        (Kind::Select | Kind::MultiSelect, _) => check_option(property, &value),
        (Kind::Relation, Value::Array(list)) => {
            let pages: Vec<Value> = list.iter().filter(|page| *page != THIS).cloned().collect();
            values::checked(conn, property, pages.into())?;
            Ok(value)
        }
        (Kind::Relation, Value::String(page)) if page == THIS => Ok(value),
        _ => Ok(values::checked(conn, property, value)?.unwrap_or(Value::Null)),
    }
}

fn check_filter(conn: &Connection, fields: &Fields, filter: Filter) -> AppResult<Filter> {
    let built_in = BUILT_IN.contains(&filter.property.as_str());
    let property = if built_in {
        Property {
            id: filter.property.clone(),
            space_id: String::new(),
            name: filter.property.clone(),
            kind: if filter.property == "title" {
                Kind::Text
            } else {
                Kind::Date
            },
            options: Vec::new(),
            target: None,
        }
    } else {
        fields.find("filters", &filter.property)?.clone()
    };
    if matches!(filter.op, Op::Empty | Op::NotEmpty) {
        return Ok(filter);
    }
    let value =
        check_value(conn, &property, filter.value.clone()).map_err(|e| wrong("filters", e))?;
    Ok(Filter { value, ..filter })
}

fn check_view(conn: &Connection, input: ViewInput) -> AppResult<ViewConfig> {
    let kind = types::list_types(conn, None)?
        .into_iter()
        .find(|kind| kind.id == input.type_id)
        .ok_or_else(types::missing_type)?;
    check_place(conn, &input)?;
    let mut config = input.config;
    let fields = Fields {
        type_name: kind.name,
        properties: kind.properties,
    };
    config.filters = config
        .filters
        .into_iter()
        .map(|filter| check_filter(conn, &fields, filter))
        .collect::<AppResult<_>>()?;
    fields.known("sorts", config.sorts.iter().map(|s| &s.property), &BUILT_IN)?;
    fields.known("hidden", &config.hidden, &[])?;
    fields.known("order", &config.order, &[])?;
    fields.known("widths", config.widths.keys(), &["title"])?;
    fields.known("totals", config.totals.keys(), &["title"])?;
    fields.of_kind(
        "group",
        config.group.as_ref(),
        &[
            Kind::Select,
            Kind::MultiSelect,
            Kind::Checkbox,
            Kind::Relation,
            Kind::Date,
        ],
    )?;
    fields.of_kind("date", config.date.as_ref(), &[Kind::Date])?;
    fields.of_kind("end", config.end.as_ref(), &[Kind::Date])?;
    fields.of_kind("nest", config.nest.as_ref(), &[Kind::Relation])?;
    let own =
        |p: &Property| config.nest.as_ref() != Some(&p.id) || p.target == Some(kind.id.clone());
    if !fields.properties.iter().all(own) {
        return Err(wrong(
            "nest",
            tr!(
                "This relation does not lead to pages of the same type",
                "Diese Verknüpfung führt nicht zu Seiten desselben Typs"
            ),
        ));
    }
    one_of("chart", &config.chart, &CHARTS)?;
    one_of("format", &config.format, &FORMATS)?;
    one_of("color", &config.color, &COLORS)?;
    let mut columns = vec![Column {
        id: "title".into(),
        name: tr!("Title", "Titel"),
    }];
    columns.extend(fields.properties.into_iter().map(|p| Column {
        id: p.id,
        name: p.name,
    }));
    for total in config.totals.values_mut() {
        *total = checked(total, &columns).map_err(|e| wrong("totals", e))?;
    }
    if !config.measure.trim().is_empty() {
        config.measure = checked(&config.measure, &columns).map_err(|e| wrong("measure", e))?;
    }
    config.note = checked_text(&config.note, &columns).map_err(|e| wrong("note", e))?;
    Ok(config)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::state;
    use crate::types::{save_property, PropertyInput};

    fn call(state: &AppState, name: &str, arguments: Value) -> Result<Value, String> {
        let request = json!({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": { "name": name, "arguments": arguments }
        });
        let result = mid_core::mcp::handle(state, &request).unwrap()["result"].clone();
        let text = result["content"][0]["text"].as_str().unwrap();
        if result["isError"] == json!(true) {
            return Err(text.into());
        }
        Ok(serde_json::from_str(text).unwrap())
    }

    fn save(state: &AppState, input: Value) -> Result<Value, String> {
        call(state, "save_view", json!({ "input": input }))
    }

    fn metric(config: Value) -> Value {
        json!({ "type_id": "task", "block_id": "kpi-1", "name": "Open", "layout": "metric", "config": config })
    }

    #[test]
    fn an_assistant_creates_and_changes_views_of_types_and_blocks() {
        let s = state();
        let id = save(
            &s,
            metric(json!({
                "filters": [{ "property": "status", "op": "is_not", "value": ["Done"] }],
                "measure": "COUNTIF([Status]; \"To do\") / ROWS()",
                "note": "of {ROWS()} tasks, {COUNT([due])} dated",
                "format": "percent",
                "color": "info"
            })),
        )
        .unwrap();
        let mut view = call(&s, "list_views", json!({ "block_id": "kpi-1" })).unwrap()[0].clone();
        assert_eq!(view["id"], id);
        assert_eq!(view["config"]["filters"][0]["value"], json!(["done"]));
        assert_eq!(
            view["config"]["measure"],
            "COUNTIF([status]; \"To do\") / ROWS()"
        );
        view["name"] = json!("Still open");
        view["config"]["color"] = json!("warn");
        assert_eq!(save(&s, view.clone()).unwrap(), id);
        let views = call(&s, "list_views", json!({ "block_id": "kpi-1" })).unwrap();
        assert_eq!(views, json!([view]));

        let mut table = call(&s, "list_views", json!({ "type_id": "person" })).unwrap()[0].clone();
        assert_eq!(table["id"], "person/all");
        table["name"] = json!("People");
        save(&s, table).unwrap();
        save(&s, json!({ "type_id": "person", "name": "List", "layout": "list", "config": { "hidden": ["email"] } })).unwrap();
        let views = call(&s, "list_views", json!({ "type_id": "person" })).unwrap();
        let names: Vec<_> = views
            .as_array()
            .unwrap()
            .iter()
            .map(|v| &v["name"])
            .collect();
        assert_eq!(names, ["People", "List"]);
        assert!(call(&s, "delete_view", json!({ "id": id })).is_ok());
    }

    #[test]
    fn a_change_has_to_be_complete_and_stay_in_place() {
        let s = state();
        save(&s, metric(json!({}))).unwrap();
        let view = call(&s, "list_views", json!({ "block_id": "kpi-1" })).unwrap()[0].clone();
        for (field, inside) in [
            ("block_id", false),
            ("name", false),
            ("measure", true),
            ("note", true),
        ] {
            let mut part = view.clone();
            let from = if inside {
                &mut part["config"]
            } else {
                &mut part
            };
            from.as_object_mut().unwrap().remove(field);
            let error = save(&s, part).unwrap_err();
            assert!(error.contains(field), "{error}");
        }
        for (field, value, part) in [
            ("type_id", "project", "cannot be changed"),
            ("block_id", "kpi-2", "cannot be changed"),
            ("id", "nope", "does not exist"),
        ] {
            let mut moved = view.clone();
            moved[field] = json!(value);
            let error = save(&s, moved).unwrap_err();
            assert!(error.contains(part), "{field}: {error}");
        }
        assert_eq!(
            call(&s, "list_views", json!({ "block_id": "kpi-1" })).unwrap(),
            json!([view])
        );
    }

    #[test]
    fn mistakes_in_a_view_are_named() {
        let s = state();
        let filter = |property: &str, value: Value| json!({ "filters": [{ "property": property, "op": "is", "value": value }] });
        for (config, part) in [
            (filter("nope", json!("x")), "no property with the id nope"),
            (filter("email", json!("x")), "no property with the id email"),
            (filter("status", json!(["Later"])), "no option Later"),
            (filter("status", json!(3)), "To do, In progress, Done"),
            (filter("due", json!("soon")), "does not fit Due"),
            (
                filter("project", json!(["gone"])),
                "This page does not exist",
            ),
            (json!({ "sorts": [{ "property": "nope" }] }), "sorts"),
            (json!({ "hidden": ["nope"] }), "hidden"),
            (json!({ "widths": { "nope": 100 } }), "widths"),
            (json!({ "group": "nope" }), "group"),
            (json!({ "date": "status" }), "Status has the wrong kind"),
            (json!({ "nest": "status" }), "Status has the wrong kind"),
            (json!({ "nest": "project" }), "pages of the same type"),
            (json!({ "totals": { "due": "MAX([nope])" } }), "[nope]"),
            (json!({ "measure": "SUM([nope])" }), "[nope]"),
            (json!({ "measure": "[status]" }), "Sum up"),
            (json!({ "note": "of {ROWS(}" }), "note"),
            (json!({ "format": "euro" }), "number, percent"),
            (json!({ "color": "red" }), "neutral, info"),
            (json!({ "chart": "pie" }), "bar, line, donut"),
            (json!({ "formula": "ROWS()" }), "no field formula"),
        ] {
            let error = save(&s, metric(config.clone())).unwrap_err();
            assert!(error.contains(part), "{config}: {error}");
        }
        let mut input = metric(json!({}));
        input["type_id"] = json!("nope");
        assert!(save(&s, input).unwrap_err().contains("type"));
        let mut input = metric(json!({}));
        input["block_id"] = json!("a b)");
        assert!(save(&s, input).unwrap_err().contains("block_id"));
        assert_eq!(
            call(&s, "list_views", json!({ "block_id": "kpi-1" })).unwrap(),
            json!([])
        );
    }

    #[test]
    fn an_assistant_builds_a_space_with_types_navigation_and_files() {
        let s = state();
        let space = call(&s, "save_space", json!({ "input": { "name": "Study" } })).unwrap();
        let input = json!({ "space_id": space, "name": "Course", "template": "", "properties": [
            { "name": "State", "kind": "select", "options": [{ "name": "Open", "color": "info" }, { "name": "Done" }] }
        ] });
        let kind = call(&s, "save_type", json!({ "input": input })).unwrap();
        let part = json!({ "name": "Part of", "kind": "relation", "target": kind });
        let part = call(
            &s,
            "save_property",
            json!({ "type_id": kind, "input": part }),
        )
        .unwrap();
        let main = json!({ "title": "Maths", "type_id": kind });
        let main = call(&s, "create_page", json!({ "input": main })).unwrap();
        let sub = json!({ "title": "Algebra", "type_id": kind, "values": { part.as_str().unwrap(): [main] } });
        call(&s, "create_page", json!({ "input": sub })).unwrap();
        let group = json!({ "space_id": space, "kind": "group", "name": "Semester" });
        let group = call(&s, "save_nav", json!({ "input": group })).unwrap();
        let entry = json!({ "space_id": space, "kind": "type", "target": kind, "parent": group });
        call(&s, "save_nav", json!({ "input": entry })).unwrap();
        let nav = call(&s, "list_nav", json!({ "space_id": space })).unwrap();
        assert_eq!(nav[1]["parent"], group);

        let source = std::env::temp_dir().join(format!("{}.txt", mid_core::util::new_id()));
        std::fs::write(&source, "notes").unwrap();
        let file = call(&s, "import_file", json!({ "path": source })).unwrap();
        std::fs::remove_file(&source).unwrap();
        let copy = call(&s, "locate_file", json!({ "id": file["id"] })).unwrap();
        assert_eq!(std::fs::read(copy.as_str().unwrap()).unwrap(), b"notes");
        assert!(call(&s, "import_file", json!({ "path": "notes.txt" })).is_err());
    }

    #[test]
    fn changing_a_property_keeps_the_options_pages_use() {
        let s = state();
        let task = json!({ "title": "Dig", "type_id": "task", "values": { "status": "done" } });
        call(&s, "create_page", json!({ "input": task })).unwrap();
        let change = |options: Value| {
            let input = json!({ "id": "status", "name": "Status", "kind": "select", "target": null, "options": options });
            call(
                &s,
                "save_property",
                json!({ "type_id": null, "input": input }),
            )
        };
        let error = change(json!([{ "name": "To do" }])).unwrap_err();
        assert!(error.contains("Done is still used by 1 pages"), "{error}");
        change(json!([{ "name": "Later" }, { "name": "Done", "color": "pos" }])).unwrap();
        let status = types::property(&s.conn().unwrap(), "status").unwrap();
        assert_eq!(status.options.len(), 2);
        assert_eq!(status.options[1].id, "done");
        assert!(change(json!([{ "name": "Done", "color": "gold" }])).is_err());
        change(
            json!([{ "id": "done", "name": "Finished" }, { "name": "Done" }, { "name": "Done" }]),
        )
        .unwrap();
        let status = types::property(&s.conn().unwrap(), "status").unwrap();
        let ids: std::collections::HashSet<_> = status.options.iter().map(|o| &o.id).collect();
        assert_eq!(ids.len(), 3);
        let twice = json!([{ "id": "done", "name": "Done" }, { "id": "done", "name": "Finished" }]);
        assert!(change(twice).unwrap_err().contains("there twice"));
        let lost = json!({ "id": "status", "name": "Status", "kind": "select" });
        assert!(call(&s, "save_property", json!({ "input": lost })).is_err());

        let mut task = call(&s, "list_types", json!({})).unwrap()[0].clone();
        task["name"] = json!("Job");
        call(&s, "save_type", json!({ "input": task })).unwrap();
        let same = call(&s, "list_types", json!({})).unwrap()[0].clone();
        assert_eq!(same["properties"], task["properties"]);
        task["properties"][0]
            .as_object_mut()
            .unwrap()
            .remove("options");
        assert!(call(&s, "save_type", json!({ "input": task })).is_err());
    }

    #[test]
    fn input_that_is_no_object_is_an_error() {
        let s = state();
        for tool in [
            "save_view",
            "save_type",
            "save_property",
            "save_space",
            "save_nav",
        ] {
            assert!(
                call(&s, tool, json!({ "input": "Course" })).is_err(),
                "{tool}"
            );
        }
        let gone = json!({ "type_id": "gone", "property_id": "status" });
        assert!(call(&s, "unlink_property", gone).is_err());
    }

    #[test]
    fn relations_and_navigation_need_something_that_exists() {
        let s = state();
        let relation = json!({ "name": "Part of", "kind": "relation", "target": "gone" });
        assert!(call(
            &s,
            "save_property",
            json!({ "type_id": "task", "input": relation })
        )
        .is_err());
        for (kind, target, parent) in [
            ("page", "gone", None),
            ("type", "gone", None),
            ("view", "gone", None),
            ("type", "task", Some("gone")),
        ] {
            let input = json!({ "space_id": spaces::MAIN, "kind": kind, "target": target, "parent": parent });
            assert!(
                call(&s, "save_nav", json!({ "input": input })).is_err(),
                "{kind}"
            );
        }
    }

    #[test]
    fn rows_may_nest_by_a_relation_to_the_same_type() {
        let s = state();
        let part = save_property(
            &s.conn().unwrap(),
            Some("task".into()),
            PropertyInput {
                id: None,
                name: "Part of".into(),
                kind: Kind::Relation,
                options: Vec::new(),
                target: Some("task".into()),
            },
        )
        .unwrap();
        let input = json!({ "type_id": "task", "name": "Tree", "layout": "table", "config": { "nest": part } });
        let id = save(&s, input).unwrap();
        let views = call(&s, "list_views", json!({ "type_id": "task" })).unwrap();
        let view = views.as_array().unwrap().iter().find(|v| v["id"] == id);
        assert_eq!(view.unwrap()["config"]["nest"], json!(part));
    }

    #[test]
    fn filters_may_use_what_the_app_offers() {
        let s = state();
        save_property(
            &s.conn().unwrap(),
            Some("task".into()),
            PropertyInput {
                id: None,
                name: "Fixed".into(),
                kind: Kind::Checkbox,
                options: Vec::new(),
                target: None,
            },
        )
        .unwrap();
        let types = call(&s, "list_types", json!({})).unwrap();
        let fixed = types[0]["properties"][3]["id"].clone();
        let filters = json!([
            { "property": "status", "op": "is", "value": null },
            { "property": "status", "op": "empty", "value": null },
            { "property": "due", "op": "less", "value": "today+7" },
            { "property": "created_at", "op": "greater", "value": "2026-01-01" },
            { "property": "title", "op": "contains", "value": 2026 },
            { "property": "project", "op": "is", "value": ["this"] },
            { "property": fixed, "op": "is", "value": false }
        ]);
        save(&s, metric(json!({ "filters": filters }))).unwrap();
        let views = call(&s, "list_views", json!({ "block_id": "kpi-1" })).unwrap();
        assert_eq!(views[0]["config"]["filters"], filters);
    }
}
