use chrono::{Duration, Months, NaiveDate};

pub use mid_core::schedule::{add_months, Frequency};

pub fn sub_notice(d: NaiveDate, value: i64, unit: &str) -> NaiveDate {
    match unit {
        "days" => d - Duration::days(value),
        "weeks" => d - Duration::weeks(value),
        _ => d
            .checked_sub_months(Months::new(value.max(0) as u32))
            .unwrap_or(d),
    }
}

#[derive(Debug, PartialEq)]
pub struct Term {
    pub ends_on: NaiveDate,
    pub cancel_by: NaiveDate,
}

pub fn term(
    start: NaiveDate,
    min_term_months: u32,
    renewal_months: u32,
    notice: (i64, &str),
    today: NaiveDate,
) -> Term {
    let (value, unit) = notice;
    let mut end = add_months(start, min_term_months);
    if renewal_months == 0 {
        let earliest = match unit {
            "days" => today + Duration::days(value),
            "weeks" => today + Duration::weeks(value),
            _ => add_months(today, value.max(0) as u32),
        };
        let ends_on = end.max(earliest);
        return Term {
            ends_on,
            cancel_by: sub_notice(ends_on, value, unit).max(today),
        };
    }
    let mut k = 0;
    while sub_notice(end, value, unit) < today {
        k += 1;
        end = add_months(add_months(start, min_term_months), renewal_months * k);
    }
    Term {
        ends_on: end,
        cancel_by: sub_notice(end, value, unit),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn fixed_term_with_yearly_renewal() {
        let t = term(d("2025-03-01"), 24, 12, (3, "months"), d("2026-11-24"));
        assert_eq!(
            t,
            Term {
                ends_on: d("2027-03-01"),
                cancel_by: d("2026-12-01")
            }
        );
        let t = term(d("2025-03-01"), 24, 12, (3, "months"), d("2026-12-02"));
        assert_eq!(
            t,
            Term {
                ends_on: d("2028-03-01"),
                cancel_by: d("2027-12-01")
            }
        );
    }

    #[test]
    fn open_ended_after_minimum_term() {
        let t = term(d("2024-01-01"), 12, 0, (1, "months"), d("2026-11-24"));
        assert_eq!(
            t,
            Term {
                ends_on: d("2026-12-24"),
                cancel_by: d("2026-11-24")
            }
        );
        let t = term(d("2026-06-01"), 12, 0, (14, "days"), d("2026-11-24"));
        assert_eq!(
            t,
            Term {
                ends_on: d("2027-06-01"),
                cancel_by: d("2027-05-18")
            }
        );
    }
}
