use std::time::{Duration, SystemTime};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

#[cfg(any(debug_assertions, mobile))]
use crate::config::config;
use crate::db::AppState;
use crate::error::{msg, AppResult};

const INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const RETRY: Duration = Duration::from_secs(15 * 60);
const TICK: Duration = Duration::from_secs(60);
const FAKE_UPDATE: &str = "MID_FAKE_UPDATE";
#[cfg(debug_assertions)]
const FAKE_INSTALLED: &str = "MID_FAKE_INSTALLED";
const AVAILABLE_EVENT: &str = "update-available";
#[cfg(all(target_os = "android", not(debug_assertions)))]
const APK_FILE: &str = "update.apk";
#[cfg(all(any(desktop, target_os = "android"), not(debug_assertions)))]
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(10 * 60);

#[derive(Default)]
pub struct UpdateState {
    running: tauri::async_runtime::Mutex<()>,
    available: std::sync::Mutex<Option<Release>>,
}

impl UpdateState {
    fn available(&self) -> Option<Release> {
        self.available
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn set_available(&self, release: Option<Release>) {
        *self.available.lock().unwrap_or_else(|e| e.into_inner()) = release;
    }

    fn offer(&self, release: Release) -> bool {
        let mut available = self.available.lock().unwrap_or_else(|e| e.into_inner());
        let new = is_new(available.as_ref(), &release.version);
        *available = Some(release);
        new
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Release {
    pub version: String,
    pub notes: Vec<NoteSection>,
    #[serde(skip)]
    pub download: Option<Apk>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Apk {
    pub url: String,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NoteSection {
    pub title: String,
    pub items: Vec<String>,
}

#[derive(Serialize)]
pub struct UpdateStatus {
    pub current: String,
    pub available: Option<Release>,
    pub restarts: bool,
}

pub fn parse_notes(markdown: &str) -> Vec<NoteSection> {
    let mut sections: Vec<NoteSection> = Vec::new();
    for line in markdown.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('#') {
            let title = trimmed.trim_start_matches('#').trim().to_string();
            sections.push(NoteSection {
                title,
                items: Vec::new(),
            });
            continue;
        }
        let item = trimmed
            .strip_prefix("- ")
            .or_else(|| trimmed.strip_prefix("* "));
        if item.is_none() && trimmed.is_empty() {
            continue;
        }
        if sections.is_empty() {
            sections.push(NoteSection {
                title: String::new(),
                items: Vec::new(),
            });
        }
        let Some(section) = sections.last_mut() else {
            continue;
        };
        if let Some(item) = item {
            section.items.push(item.trim().to_string());
        } else if let Some(last) = section.items.last_mut() {
            last.push(' ');
            last.push_str(trimmed);
        }
    }
    sections.retain(|s| !s.items.is_empty());
    sections
}

#[cfg(any(debug_assertions, test))]
fn latest_changelog_notes(changelog: &str) -> &str {
    changelog
        .split("\n## ")
        .skip(1)
        .map(|section| section.split_once('\n').map_or("", |(_, body)| body).trim())
        .find(|body| !body.is_empty())
        .unwrap_or_default()
}

#[cfg(any(all(mobile, not(debug_assertions)), test))]
fn newer(candidate: &str, current: &str) -> bool {
    let parts = |v: &str| -> Vec<u64> {
        v.trim_start_matches('v')
            .split(['.', '-', '+'])
            .map_while(|p| p.parse().ok())
            .collect()
    };
    parts(candidate) > parts(current)
}

#[cfg(any(all(mobile, not(debug_assertions)), test))]
fn apk_url(download: Option<&Apk>, template: &str, version: &str) -> String {
    download.map_or_else(
        || template.replace("{version}", version),
        |apk| apk.url.clone(),
    )
}

#[cfg(any(all(mobile, not(debug_assertions)), test))]
fn android_download(latest: &serde_json::Value) -> Option<Apk> {
    let platform = &latest["platforms"]["android-aarch64"];
    let url = platform["url"]
        .as_str()
        .filter(|url| url.starts_with("https://"))?;
    let sha256 = platform["sha256"]
        .as_str()
        .map(|hash| hash.trim().to_ascii_lowercase())
        .filter(|hash| !hash.is_empty());
    Some(Apk {
        url: url.to_string(),
        sha256,
    })
}

#[cfg(any(all(target_os = "android", not(debug_assertions)), test))]
fn copy_checked(
    mut reader: impl std::io::Read,
    mut writer: impl std::io::Write,
    sha256: Option<&str>,
) -> AppResult<()> {
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    let mut buf = vec![0; 64 * 1024];
    loop {
        let n = reader.read(&mut buf).map_err(|e| msg(e.to_string()))?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        writer
            .write_all(&buf[..n])
            .map_err(|e| msg(e.to_string()))?;
    }
    writer.flush().map_err(|e| msg(e.to_string()))?;
    match sha256 {
        Some(expected) if format!("{:x}", hash.finalize()) != expected => Err(msg(crate::tr!(
            "The download is damaged. Please try again.",
            "Der Download ist beschädigt. Bitte versuch es noch mal."
        ))),
        _ => Ok(()),
    }
}

fn is_new(announced: Option<&Release>, version: &str) -> bool {
    announced.is_none_or(|r| r.version != version)
}

fn next_check(now: SystemTime, succeeded: bool) -> SystemTime {
    now + if succeeded { INTERVAL } else { RETRY }
}

fn no_update() -> crate::error::AppError {
    msg(crate::tr!("No update available", "Kein Update verfügbar"))
}

#[cfg(debug_assertions)]
fn fake_version() -> Option<String> {
    std::env::var(FAKE_UPDATE)
        .ok()
        .filter(|_| std::env::var_os(FAKE_INSTALLED).is_none())
}

#[cfg(debug_assertions)]
fn current_version(app: &AppHandle) -> String {
    std::env::var(FAKE_INSTALLED).unwrap_or_else(|_| app.package_info().version.to_string())
}

#[cfg(not(debug_assertions))]
fn current_version(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}

#[cfg(debug_assertions)]
async fn pause() -> AppResult<()> {
    tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_secs(2)))
        .await
        .map_err(|e| msg(e.to_string()))
}

#[cfg(debug_assertions)]
async fn fetch(_app: &AppHandle) -> AppResult<Option<Release>> {
    let Some(version) = fake_version() else {
        return Ok(None);
    };
    pause().await?;
    Ok(Some(Release {
        version,
        notes: parse_notes(latest_changelog_notes(config().updater.changelog)),
        download: None,
    }))
}

#[cfg(debug_assertions)]
async fn install(_app: &AppHandle) -> AppResult<()> {
    let Some(version) = fake_version() else {
        return Err(no_update());
    };
    pause().await?;
    std::env::set_var(FAKE_INSTALLED, version);
    Ok(())
}

#[cfg(all(desktop, not(debug_assertions)))]
async fn fetch(app: &AppHandle) -> AppResult<Option<Release>> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app
        .updater()
        .map_err(|e| msg(e.to_string()))?
        .check()
        .await
        .map_err(|e| msg(e.to_string()))?;
    Ok(update.map(|u| Release {
        notes: parse_notes(u.body.as_deref().unwrap_or_default()),
        version: u.version,
        download: None,
    }))
}

#[cfg(all(desktop, not(debug_assertions)))]
async fn install(app: &AppHandle) -> AppResult<()> {
    use tauri_plugin_updater::UpdaterExt;
    let updater = app
        .updater_builder()
        .timeout(DOWNLOAD_TIMEOUT)
        .build()
        .map_err(|e| msg(e.to_string()))?;
    let Some(update) = updater.check().await.map_err(|e| msg(e.to_string()))? else {
        return Err(no_update());
    };
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| msg(e.to_string()))
}

#[cfg(all(mobile, not(debug_assertions)))]
async fn fetch(app: &AppHandle) -> AppResult<Option<Release>> {
    let current = current_version(app);
    tauri::async_runtime::spawn_blocking(move || {
        let latest: serde_json::Value = ureq::get(config().updater.latest)
            .timeout(Duration::from_secs(20))
            .call()
            .map_err(|e| msg(e.to_string()))?
            .into_string()
            .map_err(|e| msg(e.to_string()))
            .and_then(|body| serde_json::from_str(&body).map_err(|e| msg(e.to_string())))?;
        let version = latest["version"]
            .as_str()
            .unwrap_or_default()
            .trim_start_matches('v')
            .to_string();
        Ok(newer(&version, &current).then(|| Release {
            notes: parse_notes(latest["notes"].as_str().unwrap_or_default()),
            download: android_download(&latest),
            version,
        }))
    })
    .await
    .map_err(|e| msg(e.to_string()))?
}

#[cfg(all(mobile, not(debug_assertions)))]
async fn install(app: &AppHandle) -> AppResult<()> {
    let Some(release) = app.state::<UpdateState>().available() else {
        return Err(no_update());
    };
    let url = apk_url(
        release.download.as_ref(),
        config().updater.apk,
        &release.version,
    );
    #[cfg(target_os = "android")]
    if app.try_state::<crate::android::Installer>().is_some() {
        let sha256 = release.download.and_then(|apk| apk.sha256);
        let path = apk_path(app)?;
        let app = app.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            download_apk(&url, &path, sha256.as_deref())?;
            app.state::<crate::android::Installer>().install(&path)
        })
        .await
        .map_err(|e| msg(e.to_string()))?;
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| msg(e.to_string()))
}

#[cfg(all(target_os = "android", not(debug_assertions)))]
fn apk_path(app: &AppHandle) -> AppResult<std::path::PathBuf> {
    let dir = app.path().app_cache_dir().map_err(|e| msg(e.to_string()))?;
    std::fs::create_dir_all(&dir).map_err(|e| msg(e.to_string()))?;
    Ok(dir.join(APK_FILE))
}

#[cfg(all(target_os = "android", not(debug_assertions)))]
pub fn remove_apk(app: &AppHandle) {
    if let Ok(path) = apk_path(app) {
        let _ = std::fs::remove_file(path);
    }
}

#[cfg(all(target_os = "android", not(debug_assertions)))]
fn download_apk(url: &str, path: &std::path::Path, sha256: Option<&str>) -> AppResult<()> {
    let response = ureq::get(url)
        .timeout(DOWNLOAD_TIMEOUT)
        .call()
        .map_err(|e| msg(e.to_string()))?;
    let file = std::fs::File::create(path).map_err(|e| msg(e.to_string()))?;
    copy_checked(
        response.into_reader(),
        std::io::BufWriter::new(file),
        sha256,
    )
    .inspect_err(|_| {
        let _ = std::fs::remove_file(path);
    })
}

#[cfg(debug_assertions)]
fn relaunch(app: &AppHandle) {
    app.state::<UpdateState>().set_available(None);
    for window in app.webview_windows().values() {
        let _ = window.eval("location.reload()");
    }
}

#[cfg(all(desktop, not(debug_assertions)))]
fn relaunch(app: &AppHandle) {
    app.restart()
}

#[cfg(all(mobile, not(debug_assertions)))]
fn relaunch(_app: &AppHandle) {}

async fn check(app: &AppHandle) -> AppResult<Option<Release>> {
    let state = app.state::<UpdateState>();
    let _running = state.running.lock().await;
    let Some(release) = fetch(app).await? else {
        state.set_available(None);
        return Ok(None);
    };
    if state.offer(release.clone()) {
        let _ = app.emit(AVAILABLE_EVENT, &release);
    }
    Ok(Some(release))
}

fn enabled(app: &AppHandle) -> bool {
    app.state::<AppState>()
        .conn()
        .ok()
        .and_then(|conn| crate::settings::flag(&conn, "check_updates", true).ok())
        .unwrap_or(false)
}

pub fn spawn(app: AppHandle) {
    if cfg!(debug_assertions) && std::env::var_os(FAKE_UPDATE).is_none() {
        return;
    }
    std::thread::spawn(move || {
        let mut due = SystemTime::UNIX_EPOCH;
        loop {
            let now = SystemTime::now();
            if now >= due && enabled(&app) {
                let result = tauri::async_runtime::block_on(check(&app));
                if let Err(e) = &result {
                    eprintln!("[updater] {e}");
                }
                due = next_check(now, result.is_ok());
            }
            std::thread::sleep(TICK);
        }
    });
}

#[tauri::command]
pub fn update_status(app: AppHandle) -> UpdateStatus {
    UpdateStatus {
        current: current_version(&app),
        available: app.state::<UpdateState>().available(),
        restarts: cfg!(desktop),
    }
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> AppResult<Option<Release>> {
    check(&app).await
}

#[tauri::command]
pub async fn install_update(app: AppHandle) -> AppResult<()> {
    let state = app.state::<UpdateState>();
    let _running = state.running.lock().await;
    install(&app).await?;
    relaunch(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn section(title: &str, items: &[&str]) -> NoteSection {
        NoteSection {
            title: title.into(),
            items: items.iter().map(|s| s.to_string()).collect(),
        }
    }

    #[test]
    fn notes_are_grouped_by_heading() {
        let notes =
            "### Added\n\n- Order import\n- Automatic updates\n\n### Fixed\n\n- Duplicates\n";
        assert_eq!(
            parse_notes(notes),
            vec![
                section("Added", &["Order import", "Automatic updates"]),
                section("Fixed", &["Duplicates"])
            ]
        );
    }

    #[test]
    fn wrapped_lines_continue_the_previous_item() {
        let notes = "### Fixed\n- A long entry that\n  wraps onto the next line\n* Star bullet";
        assert_eq!(
            parse_notes(notes),
            vec![section(
                "Fixed",
                &["A long entry that wraps onto the next line", "Star bullet"]
            )]
        );
        assert!(parse_notes("See CHANGELOG.md for details.").is_empty());
    }

    #[test]
    fn fake_update_uses_the_first_filled_changelog_section() {
        let changelog = "# Changelog\n\n## [Unreleased]\n\n## [0.1.2] - 2026-10-18\n\n### Added\n\n- List view\n";
        assert_eq!(
            latest_changelog_notes(changelog),
            "### Added\n\n- List view"
        );
    }

    #[test]
    fn versions_compare_numerically() {
        assert!(newer("0.10.0", "0.9.3"));
        assert!(newer("v0.2.0", "0.1.0"));
        assert!(!newer("0.1.0", "0.1.0"));
        assert!(!newer("", "0.1.0"));
    }

    #[test]
    fn apk_links_name_the_version() {
        assert_eq!(
            apk_url(
                None,
                "https://example.com/v{version}/App_{version}.apk",
                "1.2.0"
            ),
            "https://example.com/v1.2.0/App_1.2.0.apk"
        );
    }

    #[test]
    fn apk_link_comes_from_the_release_file() {
        let latest = serde_json::json!({
            "version": "1.2.0",
            "platforms": { "android-aarch64": { "url": "https://example.com/App_1.2.0.apk" } }
        });
        let download = android_download(&latest);
        assert_eq!(
            apk_url(
                download.as_ref(),
                "https://old.example.com/{version}.apk",
                "1.2.0"
            ),
            "https://example.com/App_1.2.0.apk"
        );
        assert_eq!(download.and_then(|apk| apk.sha256), None);
        assert_eq!(
            android_download(&serde_json::json!({ "version": "1.2.0" })),
            None
        );
    }

    #[test]
    fn apk_links_without_https_are_ignored() {
        let latest = serde_json::json!({
            "version": "1.2.0",
            "platforms": { "android-aarch64": { "url": "http://example.com/App_1.2.0.apk" } }
        });
        assert_eq!(android_download(&latest), None);
    }

    #[test]
    fn apk_checksum_comes_from_the_release_file() {
        let latest = serde_json::json!({
            "version": "1.2.0",
            "platforms": { "android-aarch64": {
                "url": "https://example.com/App_1.2.0.apk",
                "sha256": " AB12cd "
            } }
        });
        assert_eq!(
            android_download(&latest),
            Some(Apk {
                url: "https://example.com/App_1.2.0.apk".into(),
                sha256: Some("ab12cd".into()),
            })
        );
    }

    const HELLO_SHA256: &str = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";

    #[test]
    fn apk_download_is_checked() {
        let mut out = Vec::new();
        copy_checked(&b"hello"[..], &mut out, Some(HELLO_SHA256)).unwrap();
        assert_eq!(out, b"hello");

        let mut out = Vec::new();
        copy_checked(&b"hello"[..], &mut out, None).unwrap();
        assert_eq!(out, b"hello");
    }

    #[test]
    fn broken_apk_download_is_refused() {
        let mut out = Vec::new();
        assert!(copy_checked(&b"hellO"[..], &mut out, Some(HELLO_SHA256)).is_err());
    }

    #[test]
    fn checks_back_off_and_announce_once() {
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        assert_eq!(next_check(now, true), now + INTERVAL);
        assert_eq!(next_check(now, false), now + RETRY);
        let announced = Release {
            version: "0.2.0".into(),
            notes: Vec::new(),
            download: None,
        };
        assert!(is_new(None, "0.2.0"));
        assert!(!is_new(Some(&announced), "0.2.0"));
        assert!(is_new(Some(&announced), "0.2.1"));
    }

    #[test]
    fn a_new_check_replaces_the_download_of_the_same_version() {
        let release = |sha256: &str| Release {
            version: "0.2.0".into(),
            notes: Vec::new(),
            download: Some(Apk {
                url: "https://example.com/App_0.2.0.apk".into(),
                sha256: Some(sha256.into()),
            }),
        };
        let state = UpdateState::default();
        assert!(state.offer(release("aa")));
        assert!(!state.offer(release("bb")));
        assert_eq!(state.available(), Some(release("bb")));
    }
}
