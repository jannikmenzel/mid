use std::collections::BTreeMap;
use std::time::Duration;

use fints_client::transport::{HttpTransport, Transport};
use fints_client::{all_banks, bank_by_blz, BankConfig};

const PRODUCT_VERSION: &str = "1.0";
const ANONYMOUS: &str = "9999999999";
const CONTROL_PRODUCT: &str = "0000000000000000000000000";
const NOT_REGISTERED: &[&str] = &["9078", "9952"];
const GENERIC: &[&str] = &["9010", "9050", "9800"];

enum Outcome {
    Accepted,
    NotRegistered,
    Rejected,
    Unreachable,
}

const DEFAULT_BANKS: &[&str] = &[
    "12030000", "50010517", "20041111", "76030080", "10010010", "10070000", "10040000", "70020270",
    "30020900", "10077777", "10050000", "10090000", "43060967",
];

type Element = Vec<String>;
type Segment = Vec<Element>;

struct Probe {
    blz: String,
    name: String,
    shared: usize,
    verdict: &'static str,
    codes: Vec<String>,
}

fn main() {
    let Some(product) = std::env::var("MIDAS_FINTS_PRODUCT_ID")
        .ok()
        .filter(|id| !id.trim().is_empty())
    else {
        eprintln!("Set MIDAS_FINTS_PRODUCT_ID to the registration number.");
        std::process::exit(2);
    };
    let args: Vec<String> = std::env::args().skip(1).collect();
    let targets = match targets(&args) {
        Ok(targets) => targets,
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2);
        }
    };
    let transport = HttpTransport::with_timeout(Duration::from_secs(20)).expect("http client");

    tauri::async_runtime::block_on(async {
        let mut results = Vec::new();
        for (bank, shared) in targets {
            eprint!("{} {} ... ", bank.blz.as_str(), bank.name.as_str().trim());
            let probe = probe(&transport, &bank, shared, product.trim()).await;
            eprintln!("{}", probe.verdict);
            results.push(probe);
        }
        print_table(&results);
    });
}

fn targets(args: &[String]) -> Result<Vec<(BankConfig, usize)>, String> {
    if args.iter().any(|a| a == "--all") {
        let mut by_url: BTreeMap<String, (BankConfig, usize)> = BTreeMap::new();
        for bank in all_banks() {
            let url = bank.url.as_str().trim().to_string();
            if url.is_empty() {
                continue;
            }
            by_url.entry(url).or_insert((bank, 0)).1 += 1;
        }
        let mut list: Vec<_> = by_url.into_values().collect();
        list.sort_by_key(|entry| std::cmp::Reverse(entry.1));
        return Ok(list);
    }
    let codes: Vec<&str> = if args.is_empty() {
        DEFAULT_BANKS.to_vec()
    } else {
        args.iter().map(String::as_str).collect()
    };
    codes
        .into_iter()
        .map(|blz| {
            bank_by_blz(blz)
                .map(|bank| (bank, 1))
                .ok_or_else(|| format!("{blz} is not in the FinTS bank directory"))
        })
        .collect()
}

async fn probe(
    transport: &HttpTransport,
    bank: &BankConfig,
    shared: usize,
    product: &str,
) -> Probe {
    let (outcome, codes) = attempt(transport, bank, product).await;
    let verdict = match outcome {
        Outcome::Accepted => match attempt(transport, bank, CONTROL_PRODUCT).await.0 {
            Outcome::NotRegistered => "registered",
            _ => "not checked",
        },
        Outcome::NotRegistered => "not registered",
        Outcome::Rejected => "rejected",
        Outcome::Unreachable => "unreachable",
    };
    Probe {
        blz: bank.blz.as_str().to_string(),
        name: bank.name.as_str().trim().to_string(),
        shared,
        verdict,
        codes,
    }
}

async fn attempt(
    transport: &HttpTransport,
    bank: &BankConfig,
    product: &str,
) -> (Outcome, Vec<String>) {
    let blz = bank.blz.as_str();
    let url = bank.url.as_str().trim();
    let init = message(
        "0",
        1,
        &[
            format!("HKIDN:2:2+280:{}+{ANONYMOUS}+0+0'", escape(blz)),
            format!("HKVVB:3:3+0+0+0+{}+{PRODUCT_VERSION}'", escape(product)),
        ],
    );
    let answer = match transport.send(url, &init).await {
        Ok(answer) => answer,
        Err(e) => return (Outcome::Unreachable, vec![e.to_string()]),
    };

    let segments = parse(&answer);
    let codes = return_codes(&segments);
    let outcome = if codes
        .iter()
        .any(|(code, _)| NOT_REGISTERED.contains(&code.as_str()))
    {
        Outcome::NotRegistered
    } else if codes.iter().any(|(code, _)| code.starts_with('9')) || codes.is_empty() {
        Outcome::Rejected
    } else {
        Outcome::Accepted
    };
    let errors = codes
        .into_iter()
        .filter(|(code, _)| code.starts_with('9') && !GENERIC.contains(&code.as_str()))
        .map(|(code, text)| format!("{code} {}", text.trim()))
        .collect();

    let dialog_id = segments
        .iter()
        .find(|s| head(s) == "HNHBK")
        .and_then(|s| s.get(3))
        .and_then(|e| e.first())
        .cloned()
        .unwrap_or_default();
    if !dialog_id.is_empty() && dialog_id != "0" {
        let end = message(
            &dialog_id,
            2,
            &[format!("HKEND:2:1+{}'", escape(&dialog_id))],
        );
        let _ = transport.send(url, &end).await;
    }
    (outcome, errors)
}

fn message(dialog_id: &str, number: u32, body: &[String]) -> Vec<u8> {
    let trailer = format!("HNHBS:{}:1+{number}'", body.len() + 2);
    let body = body.concat();
    let dialog_id = escape(dialog_id);
    let header_len = format!("HNHBK:1:3+{:012}+300+{dialog_id}+{number}'", 0).len();
    let total = header_len + body.len() + trailer.len();
    let header = format!("HNHBK:1:3+{total:012}+300+{dialog_id}+{number}'");
    format!("{header}{body}{trailer}").into_bytes()
}

fn escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        if matches!(c, '?' | '+' | ':' | '\'' | '@') {
            out.push('?');
        }
        out.push(c);
    }
    out
}

fn parse(bytes: &[u8]) -> Vec<Segment> {
    let mut segments = Vec::new();
    let mut segment: Segment = Vec::new();
    let mut element: Element = Vec::new();
    let mut value = String::new();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        match b {
            b'?' if i + 1 < bytes.len() => {
                value.push(bytes[i + 1] as char);
                i += 2;
                continue;
            }
            b'@' => {
                let length = bytes[i + 1..]
                    .iter()
                    .position(|&c| c == b'@')
                    .and_then(|end| {
                        let n = std::str::from_utf8(&bytes[i + 1..i + 1 + end]).ok()?;
                        Some((end, n.parse::<usize>().ok()?))
                    });
                if let Some((end, len)) = length {
                    let start = i + end + 2;
                    i = (start + len).min(bytes.len());
                    value.push_str("<binary>");
                    continue;
                }
                value.push('@');
            }
            b':' => element.push(std::mem::take(&mut value)),
            b'+' => {
                element.push(std::mem::take(&mut value));
                segment.push(std::mem::take(&mut element));
            }
            b'\'' => {
                element.push(std::mem::take(&mut value));
                segment.push(std::mem::take(&mut element));
                segments.push(std::mem::take(&mut segment));
            }
            b'\r' | b'\n' => {}
            _ => value.push(b as char),
        }
        i += 1;
    }
    segments
}

fn head(segment: &Segment) -> &str {
    segment
        .first()
        .and_then(|e| e.first())
        .map(String::as_str)
        .unwrap_or("")
}

fn return_codes(segments: &[Segment]) -> Vec<(String, String)> {
    segments
        .iter()
        .filter(|s| matches!(head(s), "HIRMG" | "HIRMS"))
        .flat_map(|s| s.iter().skip(1))
        .filter_map(|e| {
            let code = e.first()?.trim().to_string();
            let numeric = code.len() == 4 && code.bytes().all(|b| b.is_ascii_digit());
            numeric.then(|| (code, e.get(2).cloned().unwrap_or_default()))
        })
        .collect()
}

fn print_table(results: &[Probe]) {
    let width = results
        .iter()
        .map(|p| label(p).chars().count())
        .max()
        .unwrap_or(4)
        .clamp(4, 48);
    println!();
    println!("{:<8}  {:<width$}  {:<14}  Codes", "BLZ", "Bank", "Result");
    for p in results {
        let name: String = label(p).chars().take(width).collect();
        println!(
            "{:<8}  {:<width$}  {:<14}  {}",
            p.blz,
            name,
            p.verdict,
            p.codes.join(" | ")
        );
    }
}

fn label(p: &Probe) -> String {
    if p.shared > 1 {
        format!("{} (+{})", p.name, p.shared - 1)
    } else {
        p.name.clone()
    }
}
