use mid_core::settings::{CoreSettings, McpAccess};

mid_core::commands! {
    read settings::get_settings() -> CoreSettings, "Returns the app settings: language, update checks and whether onboarding is done.";
    app settings::save_settings(settings: CoreSettings) -> CoreSettings, "Saves the app settings.";
    app settings::get_mcp_access() -> McpAccess, "Returns the MCP access settings.";
    app settings::save_mcp_access(access: McpAccess) -> McpAccess, "Saves the MCP access settings.";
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
    fn the_mcp_server_offers_the_settings() {
        let s = state();
        let init = rpc(&s, "initialize", json!({}));
        assert_eq!(init["serverInfo"]["name"], "mid-app");
        let names: Vec<String> = rpc(&s, "tools/list", json!({}))["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(names, ["get_settings"]);
    }
}
