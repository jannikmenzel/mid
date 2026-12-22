pub fn normalize(text: &str) -> Option<String> {
    let digits: String = text
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect();
    if !(8..=14).contains(&digits.len()) || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let sum: u32 = digits
        .bytes()
        .rev()
        .enumerate()
        .map(|(i, b)| u32::from(b - b'0') * if i % 2 == 0 { 1 } else { 3 })
        .sum();
    let short = digits.trim_start_matches('0');
    if !sum.is_multiple_of(10) || short.is_empty() {
        return None;
    }
    Some(match short.len() {
        ..=8 => format!("{short:0>8}"),
        _ => format!("{short:0>13}"),
    })
}

#[cfg(test)]
mod tests {
    use super::normalize;

    #[test]
    fn one_product_has_one_spelling() {
        for (text, code) in [
            ("4006381333931", "4006381333931"),
            (" 4006381-333931 ", "4006381333931"),
            ("04006381333931", "4006381333931"),
            ("036000291452", "0036000291452"),
            ("0036000291452", "0036000291452"),
            ("96385074", "96385074"),
            ("0000096385074", "96385074"),
            ("10012345678902", "10012345678902"),
        ] {
            assert_eq!(normalize(text).as_deref(), Some(code), "{text}");
        }
    }

    #[test]
    fn other_numbers_are_no_barcodes() {
        for text in [
            "",
            "250",
            "4006381333930",
            "00000000",
            "400638133393a",
            "123456789012345",
            "Skyr",
            "\u{664}006381333931",
        ] {
            assert_eq!(normalize(text), None, "{text}");
        }
    }
}
