use std::sync::atomic::{AtomicBool, Ordering};

use tauri::AppHandle;

#[cfg(desktop)]
pub use desktop::{on_event, on_window_event};

static SAVED: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn leave(app: AppHandle) {
    if !SAVED.swap(true, Ordering::SeqCst) {
        app.exit(0);
    }
}

#[cfg(desktop)]
mod desktop {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    use tauri::{AppHandle, Emitter, Manager, RunEvent, Window, WindowEvent};

    use super::{leave, SAVED};

    const PATIENCE: Duration = Duration::from_secs(3);

    static ASKED: AtomicBool = AtomicBool::new(false);

    fn hold(app: &AppHandle) -> bool {
        if SAVED.load(Ordering::SeqCst) || app.get_webview_window("main").is_none() {
            return false;
        }
        if !ASKED.swap(true, Ordering::SeqCst) {
            let _ = app.emit_to("main", "leaving", ());
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(PATIENCE);
                leave(app);
            });
        }
        true
    }

    pub fn on_window_event(window: &Window, event: &WindowEvent) {
        if let WindowEvent::CloseRequested { api, .. } = event {
            if window.label() == "main" && hold(window.app_handle()) {
                api.prevent_close();
            }
        }
    }

    pub fn on_event(app: &AppHandle, event: &RunEvent) -> bool {
        match event {
            RunEvent::ExitRequested { api, code, .. }
                if *code != Some(tauri::RESTART_EXIT_CODE) && hold(app) =>
            {
                api.prevent_exit();
                true
            }
            _ => false,
        }
    }
}
