use tauri::{AppHandle, Manager, RunEvent};

use crate::db::AppState;
use crate::{i18n, settings, updater};

pub fn builder() -> tauri::Builder<tauri::Wry> {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_biometric::init());
    #[cfg(all(target_os = "android", not(debug_assertions)))]
    let builder = builder.plugin(crate::android::init());
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(crate::desktop::window_state())
        .on_menu_event(crate::desktop::on_menu_event)
        .on_window_event(crate::desktop::on_window_event);
    builder
}

pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let dir = app.path().app_data_dir()?;
    crate::sync::remove_leftovers(&dir, &crate::config::config().sync);
    let state = AppState::open(&dir)?;
    i18n::set_language(&settings::language(&*state.conn()?)?);
    app.manage(state);
    app.manage(updater::UpdateState::default());
    #[cfg(all(target_os = "android", not(debug_assertions)))]
    updater::remove_apk(app.handle());
    updater::spawn(app.handle().clone());
    #[cfg(desktop)]
    {
        #[cfg(target_os = "macos")]
        app.set_menu(crate::desktop::app_menu(app.handle())?)?;
        crate::desktop::show_when_loaded(app.handle());
    }
    Ok(())
}

pub fn on_event(app: &AppHandle, event: &RunEvent) {
    #[cfg(desktop)]
    if let RunEvent::ExitRequested { api, code, .. } = event {
        use std::sync::atomic::{AtomicBool, Ordering};
        static SYNCING: AtomicBool = AtomicBool::new(false);
        if *code == Some(tauri::RESTART_EXIT_CODE) || SYNCING.load(Ordering::SeqCst) {
            return;
        }
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        if crate::sync::has_changes(&state) {
            SYNCING.store(true, Ordering::SeqCst);
            api.prevent_exit();
            let app = app.clone();
            let code = code.unwrap_or(0);
            std::thread::spawn(move || {
                let _ = crate::sync::run(&app.state::<AppState>(), crate::sync::Mode::Auto);
                app.exit(code);
            });
        }
    }
    #[cfg(mobile)]
    if let RunEvent::WindowEvent { event, .. } = event {
        crate::lock::on_window_event(app, event);
    }
}
