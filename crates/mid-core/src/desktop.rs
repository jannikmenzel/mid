use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager};

static REVEAL: Mutex<(bool, bool)> = Mutex::new((false, false));

fn reveal(app: &AppHandle, loaded: bool, requested: bool) {
    let mut state = REVEAL.lock().unwrap_or_else(|e| e.into_inner());
    state.0 |= loaded;
    state.1 |= requested;
    if state.0 && state.1 {
        state.1 = false;
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.show();
        }
    }
}

pub fn show_when_loaded(app: &AppHandle) {
    reveal(app, false, true);
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        reveal(&handle, true, false);
    });
}

pub fn keep_hidden() {
    REVEAL.lock().unwrap_or_else(|e| e.into_inner()).1 = false;
}

pub fn page_loaded(app: &AppHandle) {
    reveal(app, true, false);
}

pub fn focus_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[cfg(target_os = "macos")]
pub fn app_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use crate::config::config;
    use crate::tr;
    use tauri::menu::{AboutMetadata, Menu, PredefinedMenuItem as P, Submenu};
    let info = app.package_info();
    let about = AboutMetadata {
        name: Some(config().name.into()),
        version: Some(info.version.to_string()),
        ..Default::default()
    };
    let name = config().name;
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                name,
                true,
                &[
                    &P::about(app, None, Some(about))?,
                    &P::separator(app)?,
                    &P::services(app, None)?,
                    &P::separator(app)?,
                    &P::hide(app, None)?,
                    &P::hide_others(app, None)?,
                    &P::separator(app)?,
                    &P::quit(app, Some(&tr!("Quit {name}", "{name} beenden")))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                tr!("File", "Ablage"),
                true,
                &[&P::close_window(app, None)?],
            )?,
            &Submenu::with_items(
                app,
                tr!("Edit", "Bearbeiten"),
                true,
                &[
                    &P::undo(app, None)?,
                    &P::redo(app, None)?,
                    &P::separator(app)?,
                    &P::cut(app, None)?,
                    &P::copy(app, None)?,
                    &P::paste(app, None)?,
                    &P::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                tr!("View", "Darstellung"),
                true,
                &[&P::fullscreen(app, None)?],
            )?,
            &Submenu::with_items(
                app,
                tr!("Window", "Fenster"),
                true,
                &[
                    &P::minimize(app, None)?,
                    &P::maximize(app, None)?,
                    &P::separator(app)?,
                    &P::close_window(app, None)?,
                ],
            )?,
        ],
    )
}
