use std::path::Path;

use serde::Serialize;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, Wry};

use crate::error::{msg, AppError, AppResult};

pub struct Installer(PluginHandle<Wry>);

#[derive(Serialize)]
struct InstallArgs<'a> {
    path: &'a Path,
}

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("mid")
        .setup(|app, api| {
            match api.register_android_plugin("app.mid.core", "UpdaterPlugin") {
                Ok(handle) => {
                    app.manage(Installer(handle));
                }
                Err(e) => eprintln!("[updater] {e}"),
            }
            Ok(())
        })
        .build()
}

impl Installer {
    pub fn install(&self, path: &Path) -> AppResult<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("install", InstallArgs { path })
            .map(|_| ())
            .map_err(install_error)
    }
}

fn install_error(e: tauri::plugin::mobile::PluginInvokeError) -> AppError {
    use tauri::plugin::mobile::PluginInvokeError;
    let PluginInvokeError::InvokeRejected(response) = &e else {
        return msg(e.to_string());
    };
    match response.code.as_deref() {
        Some("permission") => msg(crate::tr!(
            "Installing apps is not allowed. Allow it in the Android settings and try again.",
            "Das Installieren von Apps ist nicht erlaubt. Erlaube es in den Android-Einstellungen und versuch es noch mal."
        )),
        Some("aborted") => msg(crate::tr!("Update canceled", "Update abgebrochen")),
        _ => {
            let reason = response.message.clone().unwrap_or_else(|| e.to_string());
            msg(crate::tr!(
                "The update could not be installed: {reason}",
                "Das Update konnte nicht installiert werden: {reason}"
            ))
        }
    }
}
