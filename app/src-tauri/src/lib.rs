mod commands;
mod notes;

pub use mid_core::settings;

use mid_core::{Config, Hooks, McpConfig, McpHooks, Migration, SyncKind, UpdaterConfig};

const MCP_INSTRUCTIONS: &str = "Mid App is a local notes app. \
save_* tools create a record without id and update it with id; before changing a record, read it and send it back in full. \
Times are UTC in RFC 3339.";

pub static CONFIG: Config = Config {
    name: "Mid App",
    slug: "mid-app",
    identifier: "app.mid.template",
    version: env!("CARGO_PKG_VERSION"),
    migrations: &[Migration::sql(include_str!("../migrations/0.1.0.sql"))],
    sync: SyncKind::Database,
    mcp: McpConfig {
        instructions: MCP_INSTRUCTIONS,
        tools: commands::TOOLS,
        dispatch: commands::dispatch,
        full_writes: &[("save_note", "input")],
        hooks: McpHooks {
            hidden: None,
            before: None,
            after: None,
            note: None,
        },
    },
    updater: UpdaterConfig {
        latest: "https://github.com/OWNER/REPO/releases/latest/download/latest.json",
        apk: "https://github.com/OWNER/REPO/releases/download/v{version}/Mid-App_{version}_android_aarch64.apk",
        changelog: include_str!("../../../CHANGELOG.md"),
    },
    hooks: Hooks {
        after_open: None,
        after_restore: None,
    },
};

pub fn init() {
    mid_core::init(&CONFIG);
}

pub fn run_mcp() {
    mid_core::mcp::run(&CONFIG)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init();
    let builder = mid_core::builder();
    #[cfg(all(desktop, not(debug_assertions)))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        mid_core::desktop::focus_main(app)
    }));
    builder
        .setup(mid_core::setup)
        .on_page_load(|webview, payload| {
            #[cfg(desktop)]
            if webview.label() == "main"
                && payload.event() == tauri::webview::PageLoadEvent::Finished
            {
                mid_core::desktop::page_loaded(tauri::Manager::app_handle(webview));
            }
            #[cfg(mobile)]
            let _ = (webview, payload);
        })
        .invoke_handler(commands::handler())
        .build(tauri::generate_context!())
        .expect("error while running Mid App")
        .run(|app, event| mid_core::on_event(app, &event));
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_config_matches_tauri_conf() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], super::CONFIG.identifier);
        assert_eq!(conf["productName"], super::CONFIG.name);
        assert_eq!(conf["version"], super::CONFIG.version);
    }
}
