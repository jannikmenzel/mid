use chrono::{Datelike, Local, NaiveDate, Utc};

use crate::error::{msg, AppResult};
use crate::tr;

pub fn trimmed(s: &str) -> Option<String> {
    Some(s.trim()).filter(|s| !s.is_empty()).map(String::from)
}

pub fn clean<S: AsRef<str>>(v: Option<S>) -> Option<String> {
    v.and_then(|s| trimmed(s.as_ref()))
}

pub fn required(v: &str, what: &str) -> AppResult<String> {
    let v = v.trim();
    if v.is_empty() {
        return Err(msg(tr!("{what} is missing", "{what} fehlt")));
    }
    Ok(v.to_string())
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn now_ts() -> String {
    Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

pub fn today() -> NaiveDate {
    Local::now().date_naive()
}

pub fn today_iso() -> String {
    iso(today())
}

pub fn parse_date(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s.get(..10).unwrap_or(s), "%Y-%m-%d").ok()
}

pub fn date_arg(s: &str) -> AppResult<NaiveDate> {
    parse_date(s).ok_or_else(|| msg(tr!("Invalid date: {s}", "Ungültiges Datum: {s}")))
}

pub fn iso(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

pub fn parse_date_any(raw: &str) -> Option<NaiveDate> {
    let s = raw.trim();
    let day = s.split(['T', ' ']).next().unwrap_or(s);
    [s, day].into_iter().find_map(|v| {
        [
            "%d.%m.%Y", "%d.%m.%y", "%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d",
        ]
        .iter()
        .find_map(|f| {
            NaiveDate::parse_from_str(v, f)
                .ok()
                .filter(|d| d.year() >= 1900)
        })
    })
}

pub fn parse_fixed(raw: &str, decimals: u32) -> Option<i64> {
    parse_decimal(raw, decimals, None)
}

pub fn parse_decimal(raw: &str, decimals: u32, sep: Option<char>) -> Option<i64> {
    let mut s: String = raw
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '€' && *c != '\'')
        .collect();
    s = s
        .trim_end_matches("EUR")
        .trim_start_matches("EUR")
        .to_string();
    let mut negative = false;
    if let Some(rest) = s.strip_prefix(['-', '−']) {
        negative = true;
        s = rest.to_string();
    } else if let Some(rest) = s.strip_suffix('-') {
        negative = true;
        s = rest.to_string();
    }
    s = s.trim_start_matches('+').to_string();
    if s.is_empty()
        || !s
            .chars()
            .all(|c| c.is_ascii_digit() || c == ',' || c == '.')
    {
        return None;
    }
    let (int, frac) = match sep {
        Some(sep) => match s.rfind(sep) {
            Some(i) => (s[..i].to_string(), s[i + 1..].to_string()),
            None => (s.clone(), String::new()),
        },
        None => match s.rfind([',', '.']) {
            Some(i)
                if s.len() - i - 1 != 3
                    || matches!(&s[..i], "" | "0")
                    || s[..i].contains(if &s[i..=i] == "," { '.' } else { ',' }) =>
            {
                (s[..i].to_string(), s[i + 1..].to_string())
            }
            _ => (s.clone(), String::new()),
        },
    };
    let int: String = int.chars().filter(|c| c.is_ascii_digit()).collect();
    if frac.len() > 12 || frac.contains([',', '.']) {
        return None;
    }
    let mut frac = frac;
    while frac.len() < decimals as usize {
        frac.push('0');
    }
    let scaled: i64 = format!(
        "{}{}",
        if int.is_empty() { "0" } else { &int },
        &frac[..decimals as usize]
    )
    .parse()
    .ok()?;
    Some(if negative { -scaled } else { scaled })
}

pub fn fold(s: &str) -> String {
    let mut plain = String::new();
    for c in s.to_lowercase().chars() {
        match c {
            'ä' => plain.push('a'),
            'ö' => plain.push('o'),
            'ü' => plain.push('u'),
            'ß' => plain.push_str("ss"),
            'e' if plain.ends_with(['a', 'o', 'u']) => {}
            c if c.is_alphanumeric() => plain.push(c),
            _ => plain.push(' '),
        }
    }
    plain.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn slugify(name: &str) -> String {
    let mut out = String::new();
    for c in name.to_lowercase().chars() {
        match c {
            'ä' => out.push_str("ae"),
            'ö' => out.push_str("oe"),
            'ü' => out.push_str("ue"),
            'ß' => out.push_str("ss"),
            c if c.is_ascii_alphanumeric() => out.push(c),
            _ => {
                if !out.ends_with('-') {
                    out.push('-')
                }
            }
        }
    }
    out.trim_matches('-').to_string()
}

pub fn origin(url: &str) -> String {
    let url = url.trim();
    let Some((scheme, rest)) = url.split_once("://") else {
        return url.to_lowercase();
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    format!("{scheme}://{authority}").to_lowercase()
}

fn host_of(url: &str) -> String {
    let origin = origin(url);
    let authority = origin.split_once("://").map(|(_, a)| a).unwrap_or_default();
    let host = match authority.rsplit_once(':') {
        Some((name, port)) if !name.ends_with(':') && port.chars().all(|c| c.is_ascii_digit()) => {
            name
        }
        _ => authority,
    };
    host.trim_start_matches('[')
        .trim_end_matches(']')
        .to_string()
}

fn private_host(host: &str) -> bool {
    let hostname = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | ':');
    if host.is_empty() || !host.chars().all(hostname) {
        return false;
    }
    if host.contains(':') {
        return host == "::1" || host.starts_with("fc") || host.starts_with("fd");
    }
    if let Some(parts) = host
        .split('.')
        .map(|p| p.parse::<u8>().ok())
        .collect::<Option<Vec<u8>>>()
    {
        return match parts[..] {
            [127, _, _, _] | [10, _, _, _] | [192, 168, _, _] => true,
            [172, b, _, _] => (16..=31).contains(&b),
            [100, b, _, _] => (64..=127).contains(&b),
            _ => false,
        };
    }
    !host.contains('.')
        || [
            ".local",
            ".lan",
            ".home",
            ".home.arpa",
            ".internal",
            ".fritz.box",
            ".ts.net",
        ]
        .iter()
        .any(|suffix| host.ends_with(suffix))
}

pub fn safe_url(url: &str) -> bool {
    let url = url.trim();
    let host = host_of(url);
    if url.starts_with("https://") {
        return !host.is_empty();
    }
    url.starts_with("http://") && private_host(&host)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_http_is_only_safe_inside_the_home_network() {
        for ok in [
            "https://dav.example.com/sync",
            "http://nas:5005/sync",
            "http://localhost:8088",
            "http://192.168.1.20:8088",
            "http://10.0.0.5/dav",
            "http://172.16.0.1",
            "http://100.101.102.103",
            "http://nas.local",
            "http://nas.fritz.box/dav",
            "http://nas.tail1234.ts.net",
            "http://[::1]:8080",
            "http://[fd12::1]/dav",
        ] {
            assert!(safe_url(ok), "{ok}");
        }
        for bad in [
            "http://dav.example.com/sync",
            "http://172.32.0.1",
            "http://10.0.0.1.evil.example",
            "http://192.168.1.1@evil.example",
            "http://evil.example#@nas.local",
            "http://evil.example\\.local/dav",
            "http://evil.example\\@nas.local",
            "http://nas.local\\@evil.example",
            "http://evil.example%2f.local",
            "http://[2001:db8::1]/",
            "ftp://nas.local",
            "dav.example.com",
            "https://",
        ] {
            assert!(!safe_url(bad), "{bad}");
        }
    }

    #[test]
    fn the_origin_leaves_out_the_path() {
        assert_eq!(
            origin("https://NAS.example.com:5006/dav/midas"),
            "https://nas.example.com:5006"
        );
        assert_eq!(
            origin("http://nas:5005/sync/a"),
            origin("http://nas:5005/b")
        );
    }

    #[test]
    fn slugify_handles_umlauts() {
        assert_eq!(slugify("Küche & Bad"), "kueche-bad");
    }

    #[test]
    fn fold_treats_umlauts_and_their_spellings_alike() {
        assert_eq!(fold("Größe, Übung!"), "grosse ubung");
        assert_eq!(fold("PARITÄTISCHE"), fold("PARITATISCHE"));
        assert_eq!(fold("PARITÄTISCHE"), fold("Paritaetische"));
        assert_eq!(fold("Straße  Nord"), "strasse nord");
    }

    #[test]
    fn clean_trims_and_drops_empty_text() {
        assert_eq!(clean(Some("  a ")).as_deref(), Some("a"));
        assert_eq!(clean(Some("   ")), None);
        assert_eq!(clean(None::<String>), None);
        assert_eq!(clean(Some(" b ")).as_deref(), Some("b"));
    }

    #[test]
    fn dates_parse_from_the_first_ten_characters() {
        assert_eq!(
            iso(parse_date("2026-03-04T10:00:00Z").unwrap()),
            "2026-03-04"
        );
        assert!(date_arg("04.03.2026").is_err());
        assert_eq!(today_iso(), iso(today()));
    }

    #[test]
    fn decimals_parse_in_german_and_english_notation() {
        assert_eq!(parse_fixed("-1.234,56", 2), Some(-123456));
        assert_eq!(parse_fixed("1,234.56", 2), Some(123456));
        assert_eq!(parse_fixed("12,5", 2), Some(1250));
        assert_eq!(parse_fixed("12.5", 2), Some(1250));
        assert_eq!(parse_fixed("1.234", 2), Some(123400));
        assert_eq!(parse_fixed("0,125", 3), Some(125));
        assert_eq!(parse_fixed("-0.125", 2), Some(-12));
        assert_eq!(parse_fixed("23,45-", 2), Some(-2345));
        assert_eq!(parse_fixed("−7,00 €", 2), Some(-700));
        assert_eq!(parse_fixed("119,00 €", 2), Some(11900));
        assert_eq!(parse_fixed("1\u{a0}234,56", 2), Some(123456));
        assert_eq!(parse_fixed("101,123456", 6), Some(101_123_456));
        assert_eq!(parse_fixed("abc", 2), None);
        assert_eq!(parse_decimal("11.200000", 2, Some('.')), Some(1120));
        assert_eq!(parse_fixed("108.000000", 2), Some(10800));
        assert_eq!(
            parse_decimal("75.6595140000", 6, Some('.')),
            Some(75_659_514)
        );
    }

    #[test]
    fn loose_dates_parse_in_common_formats() {
        let d = NaiveDate::from_ymd_opt(2026, 3, 4).unwrap();
        for raw in [
            "04.03.2026",
            "04.03.26",
            "2026-03-04",
            "04/03/2026",
            "2026/03/04",
            "2026-03-04T10:00:00",
        ] {
            assert_eq!(parse_date_any(raw), Some(d), "{raw}");
        }
        assert_eq!(parse_date_any("31.02.2026"), None);
        assert_eq!(parse_date_any("01.01.0026"), None);
    }

    #[test]
    fn required_rejects_blank_text() {
        assert_eq!(required(" x ", "Name").unwrap(), "x");
        assert!(required("  ", "Name").is_err());
    }
}
