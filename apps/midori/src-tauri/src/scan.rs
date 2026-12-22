use mid_core::error::AppResult;

#[cfg(any(target_os = "android", test))]
#[derive(serde::Deserialize)]
struct Scanned {
    code: Option<String>,
}

#[cfg(any(target_os = "android", test))]
fn scan_error(code: Option<&str>, message: String) -> mid_core::error::AppError {
    use mid_core::{error::msg, tr};
    match code {
        Some("permission") => msg(tr!(
            "Midori needs the camera to scan. Allow it in the Android settings.",
            "Zum Scannen braucht Midori die Kamera. Erlaube sie in den Android-Einstellungen."
        )),
        Some("camera") => msg(tr!(
            "The camera could not be opened",
            "Die Kamera ließ sich nicht öffnen"
        )),
        _ => msg(message),
    }
}

#[cfg(target_os = "android")]
mod android {
    use super::*;
    use mid_core::error::msg;
    use tauri::plugin::mobile::PluginInvokeError;
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{AppHandle, Manager, Wry};

    struct Scanner(PluginHandle<Wry>);

    pub fn init() -> TauriPlugin<Wry> {
        Builder::new("scan")
            .setup(|app, api| {
                let handle = api.register_android_plugin(crate::CONFIG.identifier, "ScanPlugin")?;
                app.manage(Scanner(handle));
                Ok(())
            })
            .build()
    }

    pub async fn scan(app: &AppHandle) -> AppResult<Option<String>> {
        app.state::<Scanner>()
            .0
            .run_mobile_plugin_async::<Scanned>("scan", ())
            .await
            .map(|scanned| scanned.code)
            .map_err(|e| match e {
                PluginInvokeError::InvokeRejected(rejected) => scan_error(
                    rejected.code.as_deref(),
                    rejected.message.unwrap_or_default(),
                ),
                other => msg(other.to_string()),
            })
    }
}

#[cfg(target_os = "android")]
pub use android::init;

#[tauri::command]
pub async fn scan_barcode(app: tauri::AppHandle) -> AppResult<Option<String>> {
    #[cfg(target_os = "android")]
    return android::scan(&app).await;
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_closed_scanner_gives_no_code() {
        let code = |json: &str| serde_json::from_str::<Scanned>(json).unwrap().code;
        assert_eq!(code("{}"), None);
        assert_eq!(code(r#"{"code":"96385074"}"#).as_deref(), Some("96385074"));
    }

    #[test]
    fn a_refused_camera_is_explained() {
        let text = |code| scan_error(code, "raw".into()).to_string();
        assert!(text(Some("permission")).contains("Android"));
        assert_ne!(text(Some("camera")), "raw");
        assert_eq!(text(None), "raw");
    }
}
