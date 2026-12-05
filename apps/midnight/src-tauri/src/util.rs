pub use mid_core::util::*;

pub fn amount(cents: i64) -> String {
    format!(
        "{}{}.{:02}",
        if cents < 0 { "-" } else { "" },
        cents.abs() / 100,
        cents.abs() % 100
    )
}

pub fn fmt_date_de(iso_date: &str) -> String {
    parse_date(iso_date)
        .map(|d| d.format("%d.%m.%Y").to_string())
        .unwrap_or_else(|| iso_date.to_string())
}

pub fn currency_symbol(currency: &str) -> &str {
    match currency {
        "EUR" => "€",
        "USD" => "$",
        "GBP" => "£",
        other => other,
    }
}

pub fn fmt_money(cents: i64, currency: &str) -> String {
    let neg = cents < 0;
    let abs = cents.unsigned_abs();
    let whole = (abs / 100).to_string();
    let de = crate::i18n::is_de();
    let mut grouped = String::new();
    for (i, ch) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i).is_multiple_of(3) {
            grouped.push(if de { '.' } else { ',' });
        }
        grouped.push(ch);
    }
    let sign = if neg { "-" } else { "" };
    if de {
        format!(
            "{sign}{grouped},{:02} {}",
            abs % 100,
            currency_symbol(currency)
        )
    } else {
        format!(
            "{sign}{}{grouped}.{:02}",
            currency_symbol(currency),
            abs % 100
        )
    }
}

pub fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = cleaned.trim().to_string();
    if cleaned.is_empty() {
        "datei".into()
    } else {
        cleaned
    }
}

pub fn content_type_for(path: &str) -> &'static str {
    let lower = path.to_lowercase();
    if lower.ends_with(".pdf") {
        "application/pdf"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".txt") || lower.ends_with(".md") {
        "text/plain"
    } else if lower.ends_with(".csv") {
        "text/csv"
    } else if lower.ends_with(".xml") {
        "application/xml"
    } else {
        "application/octet-stream"
    }
}

pub fn fts_query(input: &str) -> Option<String> {
    let terms: Vec<String> = input
        .split_whitespace()
        .map(|t| {
            t.chars()
                .filter(|c| c.is_alphanumeric())
                .collect::<String>()
        })
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{t}\"*"))
        .collect();
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_money_in_english_by_default() {
        assert_eq!(fmt_money(123456, "EUR"), "€1,234.56");
        assert_eq!(fmt_money(-5, "EUR"), "-€0.05");
        assert_eq!(fmt_money(100000000, "USD"), "$1,000,000.00");
    }
}
