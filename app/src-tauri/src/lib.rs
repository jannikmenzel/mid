mod commands;

pub use mid_core::settings;

use mid_core::{Config, Hooks, McpConfig, McpHooks, SyncKind, UpdaterConfig};

const MCP_INSTRUCTIONS: &str =
    "Mid App is the template for new Mid apps and has no data of its own yet.";

pub static CONFIG: Config = Config {
    name: "Mid App",
    slug: "mid-app",
    identifier: "app.mid.template",
    version: env!("CARGO_PKG_VERSION"),
    migrations: &[],
    sync: SyncKind::Database { untracked: &[] },
    mcp: McpConfig {
        instructions: MCP_INSTRUCTIONS,
        tools: commands::TOOLS,
        dispatch: commands::dispatch,
        full_writes: &[],
        access_options: &[],
        hooks: McpHooks {
            hidden: None,
            before: None,
            after: None,
            note: None,
        },
    },
    updater: UpdaterConfig {
        latest: "https://mid.jannikmenzel.me/mid-app/latest.json",
        apk: "https://github.com/jannikmenzel/mid/releases/download/mid-app-v{version}/Mid-App_{version}_android_aarch64.apk",
        changelog: include_str!("../../../CHANGELOG.md"),
    },
    hooks: Hooks {
        after_open: None,
        after_restore: None,
        before_sync: None,
        after_sync: None,
        quit: None,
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
