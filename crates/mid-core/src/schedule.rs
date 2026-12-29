use chrono::{Datelike, Duration, Months, NaiveDate};

use crate::error::{msg, AppResult};
use crate::tr;

pub const MAX_INTERVAL_DAYS: i64 = 3660;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Frequency {
    Weekly,
    Biweekly,
    Monthly,
    MonthlyLastDay,
    Quarterly,
    HalfYearly,
    Yearly,
    Custom(i64),
}

impl Frequency {
    pub fn parse(raw: &str, interval_days: Option<i64>) -> AppResult<Self> {
        Ok(match raw {
            "weekly" => Self::Weekly,
            "biweekly" => Self::Biweekly,
            "monthly" => Self::Monthly,
            "monthly_last_day" => Self::MonthlyLastDay,
            "quarterly" => Self::Quarterly,
            "half_yearly" => Self::HalfYearly,
            "yearly" => Self::Yearly,
            "custom" => match interval_days {
                Some(d) if (1..=MAX_INTERVAL_DAYS).contains(&d) => Self::Custom(d),
                _ => {
                    return Err(msg(tr!(
                        "Enter the interval in days",
                        "Abstand in Tagen angeben"
                    )))
                }
            },
            other => {
                return Err(msg(tr!(
                    "Unknown frequency: {other}",
                    "Unbekannter Turnus: {other}"
                )))
            }
        })
    }

    pub fn key(self) -> &'static str {
        match self {
            Self::Weekly => "weekly",
            Self::Biweekly => "biweekly",
            Self::Monthly => "monthly",
            Self::MonthlyLastDay => "monthly_last_day",
            Self::Quarterly => "quarterly",
            Self::HalfYearly => "half_yearly",
            Self::Yearly => "yearly",
            Self::Custom(_) => "custom",
        }
    }

    pub fn months(self) -> Option<u32> {
        match self {
            Self::Monthly | Self::MonthlyLastDay => Some(1),
            Self::Quarterly => Some(3),
            Self::HalfYearly => Some(6),
            Self::Yearly => Some(12),
            _ => None,
        }
    }

    fn days(self) -> i64 {
        match self {
            Self::Weekly => 7,
            Self::Biweekly => 14,
            Self::Custom(d) => d,
            Self::Monthly | Self::MonthlyLastDay => 30,
            Self::Quarterly => 91,
            Self::HalfYearly => 182,
            Self::Yearly => 365,
        }
    }

    pub fn mean_days(self) -> f64 {
        match self.months() {
            Some(m) => 365.25 / 12.0 * m as f64,
            None => self.days() as f64,
        }
    }

    pub fn per_month(self) -> f64 {
        match self {
            Self::Weekly => 52.0 / 12.0,
            Self::Biweekly => 26.0 / 12.0,
            Self::Monthly | Self::MonthlyLastDay => 1.0,
            Self::Quarterly => 1.0 / 3.0,
            Self::HalfYearly => 1.0 / 6.0,
            Self::Yearly => 1.0 / 12.0,
            Self::Custom(d) => 365.25 / 12.0 / d as f64,
        }
    }

    pub fn monthly_cents(self, amount: i64) -> i64 {
        (amount as f64 * self.per_month()).round() as i64
    }

    pub fn next(self, current: NaiveDate, anchor_day: u32) -> NaiveDate {
        match self {
            Self::MonthlyLastDay => last_day_of_month(add_months_anchored(current, 1, 1)),
            _ => match self.months() {
                Some(m) => add_months_anchored(current, m, anchor_day),
                None => current + Duration::days(self.days()),
            },
        }
    }

    pub fn nth(self, first: NaiveDate, n: u32) -> NaiveDate {
        match self {
            Self::MonthlyLastDay => last_day_of_month(add_months_anchored(first, n, 1)),
            _ => match self.months() {
                Some(m) => add_months(first, m * n),
                None => first + Duration::days(self.days() * n as i64),
            },
        }
    }

    pub fn next_on_or_after(self, first: NaiveDate, from: NaiveDate) -> NaiveDate {
        if first >= from {
            return first;
        }
        let approx = ((from - first).num_days() as f64 / self.mean_days()) as u32;
        let mut n = approx.saturating_sub(1);
        loop {
            let d = self.nth(first, n);
            if d >= from {
                return d;
            }
            n += 1;
        }
    }

    pub fn from_gap(days: f64) -> Option<Self> {
        [
            (Self::Weekly, 7.0, 2.0),
            (Self::Biweekly, 14.0, 3.0),
            (Self::Monthly, 30.4, 5.0),
            (Self::Quarterly, 91.3, 10.0),
            (Self::HalfYearly, 182.6, 15.0),
            (Self::Yearly, 365.25, 20.0),
        ]
        .into_iter()
        .find(|(_, center, tol)| (days - center).abs() <= *tol)
        .map(|(f, _, _)| f)
    }
}

pub fn add_months(d: NaiveDate, months: u32) -> NaiveDate {
    d.checked_add_months(Months::new(months)).unwrap_or(d)
}

pub fn first_day_of_month(d: NaiveDate) -> NaiveDate {
    d.with_day(1).unwrap_or(d)
}

pub fn last_day_of_month(d: NaiveDate) -> NaiveDate {
    add_months(first_day_of_month(d), 1) - Duration::days(1)
}

pub fn add_months_anchored(d: NaiveDate, months: u32, anchor_day: u32) -> NaiveDate {
    let first = add_months(first_day_of_month(d), months);
    let last = last_day_of_month(first).day();
    first.with_day(anchor_day.clamp(1, last)).unwrap_or(first)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn keys_round_trip() {
        for key in [
            "weekly",
            "biweekly",
            "monthly",
            "monthly_last_day",
            "quarterly",
            "half_yearly",
            "yearly",
            "custom",
        ] {
            let f = Frequency::parse(key, Some(10)).unwrap();
            assert_eq!(f.key(), key);
        }
        assert!(Frequency::parse("hourly", None).is_err());
        assert!(Frequency::parse("custom", None).is_err());
        assert!(Frequency::parse("custom", Some(0)).is_err());
        assert_eq!(
            Frequency::parse("custom", Some(10)).unwrap(),
            Frequency::Custom(10)
        );
    }

    #[test]
    fn monthly_keeps_the_anchor_day_and_clamps_month_end() {
        let f = Frequency::Monthly;
        assert_eq!(f.nth(d("2026-01-31"), 1), d("2026-02-28"));
        assert_eq!(f.nth(d("2026-01-31"), 2), d("2026-03-31"));
        assert_eq!(
            f.next_on_or_after(d("2026-01-31"), d("2026-04-02")),
            d("2026-04-30")
        );
        assert_eq!(
            f.next_on_or_after(d("2026-01-15"), d("2026-01-15")),
            d("2026-01-15")
        );
        assert_eq!(f.next(d("2026-01-31"), 31), d("2026-02-28"));
        assert_eq!(f.next(d("2026-02-28"), 31), d("2026-03-31"));
    }

    #[test]
    fn finds_the_next_date_after_many_years() {
        for (first, from, next) in [
            ("2015-01-15", "2027-01-12", "2027-01-15"),
            ("2012-01-01", "2027-01-01", "2027-01-01"),
            ("2000-01-31", "2060-02-01", "2060-02-29"),
        ] {
            assert_eq!(
                Frequency::Monthly.next_on_or_after(d(first), d(from)),
                d(next)
            );
        }
    }

    #[test]
    fn month_end_and_longer_steps() {
        assert_eq!(
            Frequency::MonthlyLastDay.next(d("2026-01-31"), 31),
            d("2026-02-28")
        );
        assert_eq!(
            Frequency::MonthlyLastDay.nth(d("2026-01-31"), 2),
            d("2026-03-31")
        );
        assert_eq!(
            Frequency::Quarterly.next(d("2026-11-30"), 30),
            d("2027-02-28")
        );
        assert_eq!(
            Frequency::HalfYearly.next(d("2026-08-31"), 31),
            d("2027-02-28")
        );
        assert_eq!(Frequency::Yearly.next(d("2024-02-29"), 29), d("2025-02-28"));
    }

    #[test]
    fn day_based_steps() {
        assert_eq!(Frequency::Weekly.next(d("2026-01-01"), 1), d("2026-01-08"));
        assert_eq!(
            Frequency::Custom(10).next(d("2026-01-01"), 1),
            d("2026-01-11")
        );
        assert_eq!(
            Frequency::Weekly.next_on_or_after(d("2026-01-01"), d("2026-01-10")),
            d("2026-01-15")
        );
        assert_eq!(
            Frequency::Custom(10).next_on_or_after(d("2026-01-01"), d("2026-01-11")),
            d("2026-01-11")
        );
        assert_eq!(
            Frequency::Yearly.next_on_or_after(d("2024-02-29"), d("2026-01-01")),
            d("2026-02-28")
        );
    }

    #[test]
    fn normalizes_to_monthly_cost() {
        assert_eq!(Frequency::Yearly.monthly_cents(-12000), -1000);
        assert_eq!(Frequency::Quarterly.monthly_cents(-3000), -1000);
        assert_eq!(Frequency::Weekly.monthly_cents(-1200), -5200);
        assert_eq!(Frequency::MonthlyLastDay.monthly_cents(500), 500);
        assert!((Frequency::Yearly.per_month() - 1.0 / 12.0).abs() < 1e-9);
        assert!((Frequency::Monthly.per_month() - 1.0).abs() < 1e-9);
        assert!((Frequency::Weekly.per_month() - 52.0 / 12.0).abs() < 1e-9);
    }

    #[test]
    fn classifies_gaps() {
        assert_eq!(Frequency::from_gap(31.0), Some(Frequency::Monthly));
        assert_eq!(Frequency::from_gap(364.0), Some(Frequency::Yearly));
        assert_eq!(Frequency::from_gap(50.0), None);
    }

    #[test]
    fn month_helpers() {
        assert_eq!(last_day_of_month(d("2028-02-10")), d("2028-02-29"));
        assert_eq!(add_months_anchored(d("2026-01-31"), 1, 31), d("2026-02-28"));
        assert_eq!(add_months(d("2026-01-31"), 1), d("2026-02-28"));
    }
}
