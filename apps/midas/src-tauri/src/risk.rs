use chrono::NaiveDate;
use rusqlite::Connection;
use serde::Serialize;

use crate::error::AppResult;
use crate::networth::performance_series;
use crate::util::{iso, today};

const MIN_WEEKS: usize = 4;

#[derive(Debug, Serialize, PartialEq)]
pub struct Drawdown {
    pub pct: f64,
    pub peak: String,
    pub trough: String,
    pub recovered: Option<String>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct RiskMetrics {
    pub volatility_pct: Option<f64>,
    pub max_drawdown: Option<Drawdown>,
    pub current_drawdown_pct: Option<f64>,
}

pub fn volatility(growth: &[(NaiveDate, f64)]) -> Option<f64> {
    let weekly: Vec<f64> = growth
        .iter()
        .step_by(7)
        .map(|g| g.1)
        .collect::<Vec<_>>()
        .windows(2)
        .filter(|w| w[0] > 0.0)
        .map(|w| w[1] / w[0] - 1.0)
        .collect();
    if weekly.len() < MIN_WEEKS {
        return None;
    }
    let n = weekly.len() as f64;
    let mean = weekly.iter().sum::<f64>() / n;
    let var = weekly.iter().map(|r| (r - mean).powi(2)).sum::<f64>() / (n - 1.0);
    Some(var.sqrt() * 52f64.sqrt() * 100.0)
}

pub fn drawdown(growth: &[(NaiveDate, f64)]) -> Option<(Drawdown, f64)> {
    let (mut peak_day, mut peak) = *growth.first()?;
    if growth.len() < 2 {
        return None;
    }
    let mut worst = (0.0, peak_day, peak_day, peak);
    for &(day, g) in growth {
        if g > peak {
            peak = g;
            peak_day = day;
        }
        let dd = if peak > 0.0 { g / peak - 1.0 } else { 0.0 };
        if dd < worst.0 {
            worst = (dd, peak_day, day, peak);
        }
    }
    let (pct, from, to, top) = worst;
    let recovered = (pct < 0.0)
        .then(|| {
            growth
                .iter()
                .find(|(d, g)| *d > to && *g >= top)
                .map(|(d, _)| iso(*d))
        })
        .flatten();
    let last = growth.last()?.1;
    let current = if peak > 0.0 { last / peak - 1.0 } else { 0.0 };
    Some((
        Drawdown {
            pct: pct * 100.0,
            peak: iso(from),
            trough: iso(to),
            recovered,
        },
        current * 100.0,
    ))
}

pub fn risk_at(conn: &Connection, range: &str, now: NaiveDate) -> AppResult<RiskMetrics> {
    let (_, growth) = performance_series(conn, range, now)?;
    let dd = drawdown(&growth);
    Ok(RiskMetrics {
        volatility_pct: volatility(&growth),
        current_drawdown_pct: dd.as_ref().map(|d| d.1),
        max_drawdown: dd.map(|d| d.0),
    })
}

pub fn risk_metrics(conn: &Connection, range: String) -> AppResult<RiskMetrics> {
    risk_at(conn, &range, today())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assets::tests::{depot, trade};
    use crate::assets::{save_price, save_trade};
    use crate::db::open_in_memory;
    use crate::util::parse_date;
    use chrono::Duration;

    fn series(values: &[f64]) -> Vec<(NaiveDate, f64)> {
        let start = parse_date("2026-01-01").unwrap();
        values
            .iter()
            .enumerate()
            .map(|(i, v)| (start + Duration::days(i as i64), *v))
            .collect()
    }

    #[test]
    fn steady_growth_has_no_volatility() {
        let flat: Vec<f64> = (0..60).map(|i| 1.0 + i as f64 * 0.0).collect();
        assert_eq!(volatility(&series(&flat)), Some(0.0));
        assert_eq!(volatility(&series(&[1.0; 20])), None);
    }

    #[test]
    fn swings_are_annualized_from_weekly_returns() {
        let mut values = Vec::new();
        for week in 0..9 {
            let g = if week % 2 == 0 { 1.0 } else { 1.1 };
            values.extend(std::iter::repeat_n(g, 7));
        }
        let v = volatility(&series(&values)).unwrap();
        assert!((v - 73.6).abs() < 0.1, "{v}");
    }

    #[test]
    fn drawdown_finds_the_deepest_fall_and_its_recovery() {
        let (dd, current) = drawdown(&series(&[1.0, 1.2, 0.9, 1.0, 1.25, 1.0])).unwrap();
        assert!((dd.pct + 25.0).abs() < 1e-9);
        assert_eq!(
            (dd.peak.as_str(), dd.trough.as_str()),
            ("2026-01-02", "2026-01-03")
        );
        assert_eq!(dd.recovered.as_deref(), Some("2026-01-05"));
        assert!((current + 20.0).abs() < 1e-9);
        let (up, _) = drawdown(&series(&[1.0, 1.1, 1.2])).unwrap();
        assert_eq!((up.pct, up.recovered), (0.0, None));
        assert!(drawdown(&series(&[1.0])).is_none());
    }

    #[test]
    fn metrics_come_from_the_depot() {
        let conn = open_in_memory();
        let s = depot(&conn);
        save_trade(&conn, trade(&s, "2026-01-01", "buy", 10.0, 100.0)).unwrap();
        save_price(&conn, s.clone(), "2026-02-01".into(), 80_000_000).unwrap();
        save_price(&conn, s.clone(), "2026-03-01".into(), 120_000_000).unwrap();
        let r = risk_at(&conn, "max", parse_date("2026-04-01").unwrap()).unwrap();
        let dd = r.max_drawdown.unwrap();
        assert!((dd.pct + 20.0).abs() < 1e-6, "{}", dd.pct);
        assert_eq!(dd.recovered.as_deref(), Some("2026-03-01"));
        assert!(r.volatility_pct.unwrap() > 0.0);
    }
}
