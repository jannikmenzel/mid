use std::path::Path;
use std::time::Duration;

use serde::Serialize;

use crate::db::{load_settings, lock, AppState, Db};
use crate::error::AppResult;
use crate::i18n::tr;
use crate::{activities, expense_recurring, invoices, midas, tracker, vault};

const INTERVAL: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Serialize, Default)]
pub struct JobReport {
    pub overdue: Vec<String>,
    pub expenses_created: Vec<String>,
    pub midas_imported: Vec<String>,
    pub midas_paid: Vec<String>,
}

pub fn run_once(db: &Db, dir: &Path) -> AppResult<JobReport> {
    let files_dir = dir.join("files");
    let conn = lock(db)?;
    let notify = load_settings(&conn)?.notify_overdue;
    let overdue = invoices::mark_overdue(&conn).and_then(|numbers| {
        if notify {
            for number in &numbers {
                activities::log(
                    &conn,
                    "invoice_overdue",
                    &tr!(
                        "Invoice {number} is overdue",
                        "Rechnung {number} ist überfällig"
                    ),
                    None,
                )?;
            }
        }
        Ok(numbers)
    });
    let expenses_created = expense_recurring::run_due(&conn);
    if let Err(e) = tracker::check_weekly_limits(&conn) {
        eprintln!("[jobs] weekly limit: {e}");
    }
    let midas = midas::sync(&conn, dir).unwrap_or_else(|e| {
        eprintln!("[jobs] midas: {e}");
        midas::MidasSynced::default()
    });
    drop(conn);
    for id in &midas.paid {
        invoices::sync_vault(db, &files_dir, id, false);
    }
    if let Err(e) = vault::backfill(db, &files_dir) {
        eprintln!("[jobs] vault sync: {e}");
    }
    Ok(JobReport {
        overdue: overdue?,
        expenses_created: expenses_created?,
        midas_imported: midas.expenses,
        midas_paid: midas.invoices,
    })
}

pub fn spawn(state: AppState) {
    std::thread::spawn(move || {
        mid_core::sync::wait_for_first_sync(&state.dir);
        loop {
            if let Err(e) = run_once(&state.db, &state.dir) {
                eprintln!("[jobs] {e}");
            }
            std::thread::sleep(INTERVAL);
        }
    });
}

pub async fn run_jobs_now(state: &AppState) -> AppResult<JobReport> {
    run_once(&state.db, &state.dir)
}
