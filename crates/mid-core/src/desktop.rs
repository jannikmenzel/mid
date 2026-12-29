use std::sync::Mutex;
use std::time::Duration;

use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_window_state::StateFlags;

static REVEAL: Mutex<(bool, bool)> = Mutex::new((false, false));

pub fn window_state() -> TauriPlugin<Wry> {
    tauri_plugin_window_state::Builder::new()
        .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
        .with_filter(|label| label == "main")
        .build()
}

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
    #[cfg(target_os = "macos")]
    {
        use std::sync::atomic::{AtomicBool, Ordering};
        static MENU_IS_DE: AtomicBool = AtomicBool::new(false);
        let german = crate::i18n::is_de();
        if MENU_IS_DE.swap(german, Ordering::SeqCst) != german {
            if let Ok(menu) = app_menu(app) {
                let _ = app.set_menu(menu);
            }
        }
    }
}

#[cfg(target_os = "macos")]
const QUIT: &str = "app-quit";
#[cfg(target_os = "macos")]
const QUIT_ALL: &str = "app-quit-all";

pub fn quit(app: &AppHandle) {
    match crate::config::config().hooks.quit {
        Some(quit) => quit(app),
        None => app.exit(0),
    }
}

pub fn on_menu_event(app: &AppHandle, event: tauri::menu::MenuEvent) {
    #[cfg(target_os = "macos")]
    match event.id().as_ref() {
        QUIT => quit(app),
        QUIT_ALL => app.exit(0),
        _ => {}
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, event);
}

pub fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        if window.label() == "main" && crate::config::config().hooks.quit.is_some() {
            api.prevent_close();
            quit(window.app_handle());
        }
    }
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
    use tauri::menu::{
        AboutMetadata, IsMenuItem, Menu, MenuItem, PredefinedMenuItem as P, Submenu,
    };
    let info = app.package_info();
    let about = AboutMetadata {
        name: Some(config().name.into()),
        version: Some(info.version.to_string()),
        ..Default::default()
    };
    let name = config().name;
    let quit_label = tr!("Quit {name}", "{name} beenden");
    let mut quit = vec![MenuItem::with_id(
        app,
        QUIT,
        quit_label,
        true,
        Some("CmdOrCtrl+Q"),
    )?];
    if config().hooks.quit.is_some() {
        quit.push(MenuItem::with_id(
            app,
            QUIT_ALL,
            tr!("Quit Completely", "Vollständig beenden"),
            true,
            Some("Alt+CmdOrCtrl+Q"),
        )?);
    }
    let separator = P::separator(app)?;
    let about = P::about(app, None, Some(about))?;
    let services = P::services(app, None)?;
    let hide = P::hide(app, None)?;
    let hide_others = P::hide_others(app, None)?;
    let mut first: Vec<&dyn IsMenuItem<tauri::Wry>> = vec![
        &about,
        &separator,
        &services,
        &separator,
        &hide,
        &hide_others,
        &separator,
    ];
    first.extend(quit.iter().map(|item| item as &dyn IsMenuItem<tauri::Wry>));
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(app, name, true, &first)?,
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
