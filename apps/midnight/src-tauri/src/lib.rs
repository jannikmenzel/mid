mod activities;
mod categories;
mod commands;
mod customers;
mod db;
mod desktop;
mod einvoice;
mod error;
mod expense_recurring;
mod expenses;
mod extract;
mod files;
mod forecast;
mod i18n;
mod invoices;
mod jobs;
mod latex;
mod ledger;
mod mcp;
mod midas;
mod migrations;
mod places;
mod products;
mod reports;
mod retention;
mod schedule;
mod search;
mod security;
mod settings;
mod tax;
mod tax_export;
mod templates;
mod tracker;
#[cfg(any(target_os = "macos", test))]
mod tray;
mod units;
mod util;
mod vat;
mod vault;

use mid_core::{Config, Hooks, McpConfig, McpHooks, SyncKind, Untracked, UpdaterConfig};
use tauri::Manager;

const MCP_INSTRUCTIONS: &str = "Midnight is a local bookkeeping app for freelancers in Germany. \
Money amounts are always whole cents (€12.50 = 1250), dates are YYYY-MM-DD. \
save_* tools create a record without id and update it with id; before changing a record, always read it and write it back in full. \
Updates with missing fields are rejected. Only draft invoices can be changed or deleted. \
File paths must be absolute. Resetting all data is only possible inside the app.";

const UNTRACKED: &[Untracked] = &[
    Untracked::Rows("activities", "TRUE"),
    Untracked::Rows("documents_fts_data", "TRUE"),
    Untracked::Rows("documents_fts_idx", "TRUE"),
    Untracked::Columns("documents", &["path"]),
    Untracked::Columns("receipts", &["path"]),
    Untracked::Columns("invoices", &["file_path"]),
];

pub static CONFIG: Config = Config {
    name: "Midnight",
    slug: "midnight",
    identifier: "app.midnight",
    version: env!("CARGO_PKG_VERSION"),
    migrations: migrations::ALL,
    sync: SyncKind::Archive {
        skip: &["previews"],
        untracked: UNTRACKED,
    },
    mcp: McpConfig {
        instructions: MCP_INSTRUCTIONS,
        tools: commands::TOOLS,
        dispatch: mcp::dispatch,
        full_writes: mcp::FULL_WRITES,
        access_options: &[mcp::PRIVATE],
        hooks: McpHooks {
            hidden: Some(mcp::hidden),
            before: Some(mcp::before),
            after: Some(mcp::after),
            note: Some(mcp::note),
        },
    },
    updater: UpdaterConfig {
        latest: "https://mid.jannikmenzel.me/midnight/latest.json",
        apk: "",
        changelog: include_str!("../../CHANGELOG.md"),
    },
    hooks: Hooks {
        after_open: Some(db::after_open),
        after_restore: Some(db::after_restore),
        before_sync: None,
        after_sync: None,
        quit: Some(close_or_quit),
    },
};

pub fn init() {
    mid_core::init(&CONFIG);
}

pub fn run_mcp() {
    init();
    if let Ok(dir) = mid_core::mcp::data_dir() {
        let _ = files::move_legacy_data_dir(&dir);
    }
    mid_core::mcp::run(&CONFIG)
}

fn close_or_quit(app: &tauri::AppHandle) {
    let keep = desktop::settings_of(app).is_some_and(|s| desktop::keeps_running_on_close(&s));
    #[cfg(target_os = "macos")]
    if keep {
        return tray::hide_to_menu_bar(app);
    }
    let _ = keep;
    app.exit(0);
}

pub fn run() {
    init();
    let builder = mid_core::builder();
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        desktop::open_main_window(app.clone())
    }));
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![desktop::BACKGROUND_ARG]),
        ))
        .setup(|app| {
            files::move_legacy_data_dir(&app.path().app_data_dir()?)?;
            mid_core::setup(app)?;
            let state = app.state::<db::AppState>().inner().clone();
            security::move_lock_to_file(&state)?;
            let settings = db::load_settings(&*state.conn()?)?;
            jobs::spawn(state.clone());
            #[cfg(target_os = "macos")]
            tray::init(app.handle(), state.db.clone())?;
            let args: Vec<String> = std::env::args().collect();
            if desktop::starts_in_background(&args, &settings) {
                mid_core::desktop::keep_hidden();
                #[cfg(target_os = "macos")]
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if webview.label() == "main"
                && payload.event() == tauri::webview::PageLoadEvent::Finished
            {
                mid_core::desktop::page_loaded(webview.app_handle());
            }
        })
        .invoke_handler(commands::handler())
        .build(tauri::generate_context!())
        .expect("error while running Midnight")
        .run(|app, event| {
            mid_core::on_event(app, &event);
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                tray::show_main(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use mid_core::SyncKind;
    use serde_json::Value;

    #[test]
    fn the_config_matches_tauri_conf() {
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], super::CONFIG.identifier);
        assert_eq!(conf["productName"], super::CONFIG.name);
        assert_eq!(conf["version"], super::CONFIG.version);
        assert_eq!(
            conf["plugins"]["updater"]["endpoints"][0],
            super::CONFIG.updater.latest
        );
    }

    #[test]
    fn data_keeps_the_names_of_earlier_versions() {
        crate::init();
        let config = mid_core::config();
        assert_eq!(config.db_file(), "midnight.db");
        assert_eq!(
            config.mcp_binary(),
            if cfg!(windows) {
                "midnight-mcp.exe"
            } else {
                "midnight-mcp"
            }
        );
        assert_eq!(config.data_dir_env(), "MIDNIGHT_DATA_DIR");
        assert!(matches!(
            config.sync,
            SyncKind::Archive {
                skip: ["previews"],
                untracked: super::UNTRACKED,
            }
        ));
    }

    #[test]
    fn only_notifications_file_locations_and_the_search_index_are_left_out_of_the_sync_comparison()
    {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::db::state(dir.path());
        let run = |sql: &str| state.conn().unwrap().execute_batch(sql).unwrap();
        let prints = || mid_core::sync::local(&state).prints().unwrap();
        run("PRAGMA foreign_keys = OFF;
             INSERT INTO documents (id, name, path) VALUES ('d', 'a.pdf', '/Users/a/a.pdf');
             INSERT INTO receipts (id, expense_id, name, path) VALUES ('r', 'e', 'b.pdf', '/Users/a/b.pdf');");
        let before = prints();
        run(
            "INSERT INTO activities (id, type, message) VALUES ('a', 'invoice_overdue', 'x');
             UPDATE documents SET path = '/Users/b/a.pdf';
             UPDATE receipts SET path = '/Users/b/b.pdf';",
        );
        let after = prints();
        assert_ne!(after.0, before.0);
        run("INSERT INTO documents_fts(documents_fts) VALUES ('rebuild')");
        assert_eq!(prints().1, before.1);
        assert_eq!(after.1, before.1);
        run("UPDATE documents SET name = 'c.pdf'");
        assert_ne!(prints().1, before.1);
    }

    #[test]
    fn opening_the_data_prepares_files_and_keeps_the_kit_settings() {
        let dir = tempfile::tempdir().unwrap();
        {
            let state = crate::db::state(dir.path());
            let conn = state.conn().unwrap();
            let mut settings = crate::db::load_settings(&conn).unwrap();
            settings.check_updates = false;
            settings.company_name = "Test GmbH".into();
            crate::db::store_settings(&conn, &settings).unwrap();
        }
        let state = crate::db::state(dir.path());
        let conn = state.conn().unwrap();
        assert!(!mid_core::settings::flag(&conn, "check_updates", true).unwrap());
        let settings = crate::db::load_settings(&conn).unwrap();
        assert!(!settings.check_updates);
        assert_eq!(settings.company_name, "Test GmbH");
        for sub in ["vault", "receipts", "invoices", "previews", "latex"] {
            assert!(state.files_dir().join(sub).is_dir(), "{sub}");
        }
    }
}
