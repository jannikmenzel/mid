use std::io::{BufRead, Write};
use std::path::PathBuf;

use serde_json::{json, Map, Value};

use crate::commands::{unstring_json_args, Access, ToolSpec};
use crate::config::config;
use crate::db::AppState;
use crate::error::{msg, AppResult};
use crate::settings::{self, McpAccess};
use crate::{i18n, tr};

const PROTOCOL_VERSIONS: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];

pub fn data_dir() -> AppResult<PathBuf> {
    let config = config();
    if let Some(dir) = std::env::var_os(config.data_dir_env()) {
        return Ok(PathBuf::from(dir));
    }
    let base = if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Application Support"))
    } else if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
    };
    let env = config.data_dir_env();
    Ok(base
        .ok_or_else(|| {
            msg(tr!(
                "Cannot determine the data directory, set {env}",
                "Datenverzeichnis nicht ermittelbar, {env} setzen"
            ))
        })?
        .join(config.identifier))
}

fn open_state() -> AppResult<AppState> {
    let dir = data_dir()?;
    let db_path = dir.join(config().db_file());
    if !db_path.exists() {
        let app = config().name;
        return Err(msg(tr!(
            "No {app} database found at {}. Please start the app once.",
            "Keine Datenbank von {app} unter {} gefunden. Bitte die App einmal starten.",
            db_path.display()
        )));
    }
    let state = AppState::open(&dir)?;
    i18n::set_language(&settings::language(&*state.conn()?)?);
    Ok(state)
}

fn tools() -> &'static [ToolSpec] {
    config().mcp.tools
}

pub fn access(state: &AppState) -> McpAccess {
    state
        .conn()
        .ok()
        .and_then(|conn| settings::get_mcp_access(&conn).ok())
        .unwrap_or_else(McpAccess::locked)
}

fn refusal(read_only: bool, tool: &ToolSpec) -> Option<String> {
    (read_only && !matches!(tool.access, Access::Read | Access::AppOnly)).then(|| {
        let app = config().name;
        tr!(
            "{app} only allows read-only access over MCP. The user can allow changes in the settings under MCP server.",
            "{app} erlaubt über MCP nur Lesezugriff. Änderungen lassen sich in den Einstellungen unter MCP-Server erlauben."
        )
    })
}

fn blocked(state: &AppState, tool: &ToolSpec) -> Option<String> {
    refusal(access(state).read_only, tool).or_else(|| {
        config()
            .mcp
            .hooks
            .hidden
            .and_then(|hide| hide(state, tool.name))
    })
}

fn hidden(state: &AppState, tool: &ToolSpec) -> bool {
    tool.access == Access::AppOnly || blocked(state, tool).is_some()
}

fn tool_list(state: &AppState) -> Value {
    let tools: Vec<Value> = tools()
        .iter()
        .filter(|t| !hidden(state, t))
        .map(|t| {
            let mut schema = (t.input_schema)();
            if let Some(obj) = schema.as_object_mut() {
                obj.remove("$schema");
                obj.remove("title");
            }
            json!({
                "name": t.name,
                "description": t.description,
                "inputSchema": schema,
                "annotations": {
                    "readOnlyHint": t.access == Access::Read,
                    "destructiveHint": matches!(t.access, Access::Write | Access::Delete),
                    "openWorldHint": false,
                },
            })
        })
        .collect();
    json!({ "tools": tools })
}

fn missing_fields(schema: &Value, record: &Map<String, Value>, optional: &[&str]) -> Vec<String> {
    let Some(fields) = schema["properties"].as_object() else {
        return Vec::new();
    };
    fields
        .iter()
        .filter(|(field, _)| !optional.contains(&field.as_str()))
        .flat_map(|(field, nested)| match record.get(field) {
            None => vec![field.clone()],
            Some(Value::Object(inner)) => missing_fields(nested, inner, &[])
                .into_iter()
                .map(|f| format!("{field}.{f}"))
                .collect(),
            Some(_) => Vec::new(),
        })
        .collect()
}

fn incomplete_update(name: &str, args: &Value) -> Option<String> {
    let rule = config()
        .mcp
        .full_writes
        .iter()
        .find(|rule| rule.tool == name)?;
    let record = args[rule.arg].as_object()?;
    if rule
        .key
        .is_some_and(|key| record.get(key).is_none_or(Value::is_null))
    {
        return None;
    }
    let schema = (tools().iter().find(|t| t.name == name)?.input_schema)();
    let missing = missing_fields(&schema["properties"][rule.arg], record, rule.optional).join(", ");
    (!missing.is_empty()).then(|| {
        tr!(
            "Incomplete update, missing fields: {missing}. Read the record first and send every field, null clears one.",
            "Unvollständiges Update, es fehlen: {missing}. Den Datensatz zuerst lesen und alle Felder mitschicken, null leert ein Feld."
        )
    })
}

fn list_for_record(schema: &Value, value: &Value) -> bool {
    if let Some(options) = schema["anyOf"].as_array() {
        return options.iter().any(|option| list_for_record(option, value));
    }
    match value {
        Value::Array(items) => {
            schema.get("properties").is_some()
                || items
                    .iter()
                    .any(|item| list_for_record(&schema["items"], item))
        }
        Value::Object(map) => map
            .iter()
            .any(|(key, field)| list_for_record(&schema["properties"][key], field)),
        _ => false,
    }
}

fn run_tool(state: &AppState, name: &str, args: Value) -> Result<Value, String> {
    let hooks = &config().mcp.hooks;
    let tool = tools()
        .iter()
        .find(|t| t.name == name && t.access != Access::AppOnly)
        .ok_or_else(|| crate::commands::unknown_tool(name))?;
    let mut args = args;
    let parsed = unstring_json_args(args.clone());
    if !parsed.is_object() || list_for_record(&(tool.input_schema)(), &parsed) {
        return Err(tr!(
            "Arguments and records must be objects with named fields, not lists.",
            "Argumente und Datensätze müssen Objekte mit benannten Feldern sein, keine Listen."
        ));
    }
    if let Some(reason) = blocked(state, tool)
        .or_else(|| {
            hooks
                .before
                .and_then(|before| before(state, name, &mut args))
        })
        .or_else(|| incomplete_update(name, &unstring_json_args(args.clone())))
    {
        return Err(reason);
    }
    let mut result = (config().mcp.dispatch)(state, name, args.clone())?;
    if let Some(after) = hooks.after {
        after(state, name, &args, &mut result)?;
    }
    Ok(result)
}

fn call_tool(state: &AppState, params: &Value) -> Value {
    let name = params["name"].as_str().unwrap_or_default();
    let args = match &params["arguments"] {
        Value::Null => json!({}),
        other => other.clone(),
    };
    match run_tool(state, name, args) {
        Ok(result) => json!({
            "content": [{ "type": "text", "text": serde_json::to_string(&result).unwrap_or_default() }],
            "isError": false,
        }),
        Err(e) => json!({
            "content": [{ "type": "text", "text": e }],
            "isError": true,
        }),
    }
}

fn instructions(state: &AppState) -> String {
    let mut text = config().mcp.instructions.to_string();
    if access(state).read_only {
        let app = config().name;
        text.push_str(&format!(
            " Access is read-only: the user turned off changes in the settings of {app}."
        ));
    }
    if let Some(note) = config().mcp.hooks.note.and_then(|note| note(state)) {
        text.push(' ');
        text.push_str(&note);
    }
    text
}

pub fn handle(state: &AppState, request: &Value) -> Option<Value> {
    let id = request.get("id")?.clone();
    let params = &request["params"];
    let result = match request["method"].as_str().unwrap_or_default() {
        "initialize" => {
            let requested = params["protocolVersion"].as_str().unwrap_or_default();
            let version = PROTOCOL_VERSIONS
                .iter()
                .find(|v| **v == requested)
                .unwrap_or(&PROTOCOL_VERSIONS[0]);
            Ok(json!({
                "protocolVersion": version,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": config().slug, "version": config().version },
                "instructions": instructions(state),
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(tool_list(state)),
        "tools/call" => Ok(call_tool(state, params)),
        other => Err(json!({
            "code": -32601,
            "message": tr!("Method not supported: {other}", "Methode nicht unterstützt: {other}"),
        })),
    };
    Some(match result {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err(error) => json!({ "jsonrpc": "2.0", "id": id, "error": error }),
    })
}

pub fn serve(state: &AppState, input: impl BufRead, mut output: impl Write) -> AppResult<()> {
    for line in input.lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Value>(&line) {
            Ok(request) => handle(state, &request),
            Err(e) => Some(json!({
                "jsonrpc": "2.0",
                "id": null,
                "error": { "code": -32700, "message": e.to_string() },
            })),
        };
        if let Some(response) = response {
            writeln!(output, "{response}")?;
            output.flush()?;
        }
    }
    Ok(())
}

pub fn serve_stdio() -> AppResult<()> {
    let state = open_state()?;
    serve(&state, std::io::stdin().lock(), std::io::stdout())
}

pub fn run(config: &'static crate::Config) {
    crate::init(config);
    if let Err(e) = serve_stdio() {
        eprintln!("[mcp] {e}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing;

    fn request(method: &str, params: Value) -> Value {
        json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params })
    }

    fn call(state: &AppState, name: &str, arguments: Value) -> Value {
        handle(
            state,
            &request(
                "tools/call",
                json!({ "name": name, "arguments": arguments }),
            ),
        )
        .unwrap()["result"]
            .clone()
    }

    fn call_json(state: &AppState, name: &str, arguments: Value) -> Value {
        let r = call(state, name, arguments);
        assert_eq!(r["isError"], false, "{name}: {}", r["content"][0]["text"]);
        serde_json::from_str(r["content"][0]["text"].as_str().unwrap()).unwrap()
    }

    fn tools_of(state: &AppState) -> Vec<Value> {
        handle(state, &request("tools/list", json!({}))).unwrap()["result"]["tools"]
            .as_array()
            .unwrap()
            .clone()
    }

    fn names(state: &AppState) -> Vec<String> {
        tools_of(state)
            .iter()
            .map(|t| t["name"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn initialize_negotiates_version() {
        let s = testing::state();
        let r = handle(
            &s,
            &request("initialize", json!({ "protocolVersion": "2025-03-26" })),
        )
        .unwrap();
        assert_eq!(r["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(r["result"]["serverInfo"]["name"], "test-app");
        let r = handle(
            &s,
            &request("initialize", json!({ "protocolVersion": "1999-01-01" })),
        )
        .unwrap();
        assert_eq!(r["result"]["protocolVersion"], PROTOCOL_VERSIONS[0]);
    }

    #[test]
    fn notifications_get_no_response() {
        assert!(handle(
            &testing::state(),
            &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })
        )
        .is_none());
    }

    #[test]
    fn lists_tools_with_object_schemas_and_hides_app_only() {
        let s = testing::state();
        let names = names(&s);
        assert_eq!(
            names,
            [
                "list_items",
                "save_item",
                "delete_item",
                "count_items",
                "echo"
            ]
        );
        for t in tools_of(&s) {
            assert_eq!(t["inputSchema"]["type"], "object", "{}", t["name"]);
        }
        let tools = tools_of(&s);
        let by = |n: &str| tools.iter().find(|t| t["name"] == n).unwrap().clone();
        assert_eq!(by("list_items")["annotations"]["readOnlyHint"], true);
        assert_eq!(by("delete_item")["annotations"]["destructiveHint"], true);
        assert_eq!(by("echo")["annotations"]["destructiveHint"], false);
        assert!(
            by("save_item")["inputSchema"]["properties"]["input"]["properties"]["name"].is_object()
        );
    }

    #[test]
    fn app_only_tools_cannot_be_called() {
        let s = testing::state();
        let r = call(
            &s,
            "save_mcp_access",
            json!({ "access": { "read_only": false } }),
        );
        assert_eq!(r["isError"], true);
    }

    #[test]
    fn creates_reads_and_counts_through_every_module_style() {
        let s = testing::state();
        let id = call_json(
            &s,
            "save_item",
            json!({ "input": { "id": null, "name": "Giro", "tag": "a" } }),
        );
        assert_eq!(call_json(&s, "list_items", json!({})), json!(["Giro"]));
        assert_eq!(call_json(&s, "count_items", json!({})), json!(1));
        assert_eq!(call_json(&s, "echo", json!({ "text": "hi" })), json!("hi"));
        call_json(&s, "delete_item", json!({ "id": id }));
        assert_eq!(call_json(&s, "count_items", json!({})), json!(0));
    }

    #[test]
    fn accepts_stringified_object_arguments() {
        let s = testing::state();
        let input = json!({ "id": null, "name": "Kasse", "tag": "b" }).to_string();
        call_json(&s, "save_item", json!({ "input": input }));
        assert_eq!(call_json(&s, "list_items", json!({})), json!(["Kasse"]));
    }

    #[test]
    fn rejects_unknown_arguments_and_tools() {
        let s = testing::state();
        assert_eq!(
            call(&s, "list_items", json!({ "extra": 1 }))["isError"],
            true
        );
        assert_eq!(call(&s, "missing_tool", json!({}))["isError"], true);
    }

    #[test]
    fn rejects_incomplete_updates() {
        let s = testing::state();
        let id = call_json(
            &s,
            "save_item",
            json!({ "input": { "id": null, "name": "Giro", "tag": "a" } }),
        );
        let r = call(
            &s,
            "save_item",
            json!({ "input": { "id": id, "name": "Neu" } }),
        );
        assert_eq!(r["isError"], true);
        assert!(r["content"][0]["text"].as_str().unwrap().contains("tag"));
        call_json(
            &s,
            "save_item",
            json!({ "input": { "id": id, "name": "Neu", "tag": "a" } }),
        );
    }

    #[test]
    fn read_only_hides_and_refuses_changes() {
        let s = testing::state();
        settings::save_mcp_access(
            &s.conn().unwrap(),
            McpAccess {
                read_only: true,
                ..McpAccess::default()
            },
        )
        .unwrap();
        assert_eq!(names(&s), ["list_items", "count_items"]);
        let r = call(
            &s,
            "save_item",
            json!({ "input": { "id": null, "name": "Giro", "tag": "a" } }),
        );
        assert_eq!(r["isError"], true);
        assert!(r["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("read-only access"));
        assert_eq!(call_json(&s, "list_items", json!({})), json!([]));
        let init = handle(&s, &request("initialize", json!({}))).unwrap();
        assert!(init["result"]["instructions"]
            .as_str()
            .unwrap()
            .contains("read-only"));
    }

    #[test]
    fn a_hidden_tool_says_why() {
        let s = testing::state();
        assert!(names(&s).contains(&"count_items".to_string()));
        settings::set(&s.conn().unwrap(), "hide_count", "1").unwrap();
        assert!(!names(&s).contains(&"count_items".to_string()));
        let r = call(&s, "count_items", json!({}));
        assert_eq!(r["isError"], true);
        assert_eq!(r["content"][0]["text"], "Counting is turned off.");
        let r = call(
            &s,
            "save_mcp_access",
            json!({ "access": { "read_only": false } }),
        );
        assert_eq!(r["content"][0]["text"], "Unknown tool: save_mcp_access");
    }

    #[test]
    fn serves_json_lines() {
        let s = testing::state();
        let input = format!(
            "{}\n\nnot json\n{}\n",
            request("tools/list", json!({})),
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })
        );
        let mut out = Vec::new();
        serve(&s, input.as_bytes(), &mut out).unwrap();
        let lines: Vec<Value> = String::from_utf8(out)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(lines.len(), 2);
        assert!(lines[0]["result"]["tools"].is_array());
        assert_eq!(lines[1]["error"]["code"], -32700);
    }
}
