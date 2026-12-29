use crate::db::{self, load_settings, store_settings, AppState, Settings};
use crate::error::AppResult;

pub use mid_core::settings::{get_mcp_access, save_mcp_access};

pub async fn reset_all_data(state: &AppState) -> AppResult<()> {
    let _sync = mid_core::sync::pause();
    let conn = state.conn()?;
    mid_core::sync::forget_state(&state.dir)?;
    let files_dir = state.files_dir();
    if files_dir.exists() {
        std::fs::remove_dir_all(&files_dir)?;
    }
    db::reset(&conn)
}

pub async fn get_settings(state: &AppState) -> AppResult<Settings> {
    let conn = state.conn()?;
    load_settings(&conn)
}

pub async fn save_settings(state: &AppState, mut settings: Settings) -> AppResult<Settings> {
    settings.company_country = crate::places::parse_country(Some(&settings.company_country))?
        .unwrap_or_else(|| crate::places::HOME_COUNTRY.into());
    let conn = state.conn()?;
    store_settings(&conn, &settings)?;
    db::localize_default_categories(&conn)?;
    crate::tracker::check_weekly_limits(&conn)?;
    Ok(settings)
}

pub async fn data_location(state: &AppState) -> AppResult<String> {
    Ok(state.dir.to_string_lossy().to_string())
}
