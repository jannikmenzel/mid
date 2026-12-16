mod trade_republic;

use chrono::{DateTime, Utc};

use crate::depot_import::RawTrade;
use crate::error::{msg, AppResult};
use crate::i18n::tr;
use crate::import::{Parsed, RawTransaction, Skipped};

pub type Orders = (Vec<RawTrade>, Vec<Skipped>);

#[derive(Debug, Clone)]
pub struct Activity<'a> {
    pub at: DateTime<Utc>,
    pub amount_cents: i64,
    pub note: &'a str,
    pub isin: Option<&'a str>,
}

pub struct Adapter {
    pub id: &'static str,
    pub name: &'static str,
    pub detect: fn(&[Vec<String>]) -> bool,
    pub bookings: fn(&[Vec<String>], &str) -> Parsed,
    pub orders: fn(&[Vec<String>]) -> Orders,
    pub activity: fn(&Activity, &[Activity]) -> Option<RawTransaction>,
}

const ALL: &[Adapter] = &[trade_republic::ADAPTER];

pub fn detect(rows: &[Vec<String>]) -> Option<&'static Adapter> {
    ALL.iter().find(|a| (a.detect)(rows))
}

pub fn booking_of(cash: &Activity, trades: &[Activity]) -> Option<RawTransaction> {
    ALL.iter().find_map(|a| (a.activity)(cash, trades))
}

pub fn by_id(id: &str) -> AppResult<&'static Adapter> {
    ALL.iter()
        .find(|a| a.id == id)
        .ok_or_else(|| msg(tr!("Unknown file format", "Unbekanntes Dateiformat")))
}

pub(crate) fn header_of(rows: &[Vec<String>], wanted: &[&str]) -> Option<usize> {
    rows.iter().take(30).position(|r| {
        let cells: Vec<String> = r.iter().map(|c| c.trim().to_lowercase()).collect();
        wanted.iter().all(|w| cells.iter().any(|c| c == w))
    })
}
