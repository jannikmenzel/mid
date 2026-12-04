use mid_core::settings::{CoreSettings, McpAccess};

use crate::notes::{Note, NoteInput};

mid_core::commands! {
    read settings::get_settings() -> CoreSettings, "Returns the app settings: language, update checks and whether onboarding is done.";
    app settings::save_settings(settings: CoreSettings) -> CoreSettings, "Saves the app settings.";
    app settings::get_mcp_access() -> McpAccess, "Returns the MCP access settings.";
    app settings::save_mcp_access(access: McpAccess) -> McpAccess, "Saves the MCP access settings.";

    read notes::list_notes(search: Option<String>) -> Vec<Note>, "Lists notes, most recently changed first. search matches title and text.";
    read notes::get_note(id: i64) -> Note, "Returns one note.";
    write notes::save_note(input: NoteInput) -> i64, "Creates a note (without id) or updates it (with id) and returns its id. title is required.";
    delete notes::delete_note(id: i64) -> (), "Deletes a note.";
}

#[cfg(test)]
mod tests {
    use mid_core::AppState;
    use serde_json::{json, Value};

    fn state() -> AppState {
        crate::init();
        AppState::new(
            mid_core::db::open_in_memory().unwrap(),
            std::env::temp_dir(),
        )
    }

    fn rpc(state: &AppState, method: &str, params: Value) -> Value {
        let request = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
        mid_core::mcp::handle(state, &request).unwrap()["result"].clone()
    }

    #[test]
    fn the_mcp_server_offers_the_notes_tools() {
        let s = state();
        let init = rpc(&s, "initialize", json!({}));
        assert_eq!(init["serverInfo"]["name"], "mid-app");
        let names: Vec<String> = rpc(&s, "tools/list", json!({}))["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(
            names,
            [
                "get_settings",
                "list_notes",
                "get_note",
                "save_note",
                "delete_note"
            ]
        );
    }

    #[test]
    fn notes_can_be_written_and_read_over_mcp() {
        let s = state();
        let call = |name: &str, arguments: Value| {
            let r = rpc(
                &s,
                "tools/call",
                json!({ "name": name, "arguments": arguments }),
            );
            assert_eq!(r["isError"], false, "{name}: {}", r["content"][0]["text"]);
            serde_json::from_str::<Value>(r["content"][0]["text"].as_str().unwrap()).unwrap()
        };
        let id = call(
            "save_note",
            json!({ "input": { "id": null, "title": "Ideas", "body": "" } }),
        );
        let note = call("get_note", json!({ "id": id }));
        assert_eq!(note["title"], "Ideas");
        let incomplete = rpc(
            &s,
            "tools/call",
            json!({ "name": "save_note", "arguments": { "input": { "id": id, "title": "New" } } }),
        );
        assert_eq!(incomplete["isError"], true);
        assert_eq!(
            call("list_notes", json!({ "search": "idea" }))
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }
}
