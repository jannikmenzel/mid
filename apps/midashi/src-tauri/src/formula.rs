use std::sync::LazyLock;

use mid_core::{msg, tr, AppError, AppResult};
use serde::Deserialize;

const MAX_LENGTH: usize = 1000;
const MAX_DEPTH: usize = 60;

#[derive(Deserialize)]
struct Function {
    names: Vec<String>,
    args: (usize, usize),
    by_row: bool,
}

static FUNCTIONS: LazyLock<Vec<Function>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../data/functions.json")).expect("functions.json is valid")
});

pub struct Column {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq)]
enum Token {
    Value,
    Column,
    Name(String),
    Sign(&'static str),
    End,
}

const SIGNS: [(&str, &str); 20] = [
    ("<>", "<>"),
    ("!=", "<>"),
    ("<=", "<="),
    (">=", ">="),
    ("-", "-"),
    ("+", "+"),
    ("*", "*"),
    ("/", "/"),
    ("^", "^"),
    ("%", "%"),
    ("=", "="),
    ("<", "<"),
    (">", ">"),
    ("(", "("),
    (")", ")"),
    (";", ";"),
    (",", ";"),
    ("\u{d7}", "*"),
    ("\u{f7}", "/"),
    ("\u{2212}", "-"),
];

const LEVELS: [&[&str]; 3] = [&["=", "<>", "<", ">", "<=", ">="], &["+", "-"], &["*", "/"]];

fn unfinished() -> AppError {
    msg(tr!(
        "The formula is not finished",
        "Die Formel ist noch nicht fertig"
    ))
}

fn too_long() -> AppError {
    msg(tr!("The formula is too long", "Die Formel ist zu lang"))
}

fn misplaced(sign: &str) -> AppError {
    msg(tr!(
        "{sign} does not belong here",
        "{sign} passt hier nicht"
    ))
}

fn named<'a>(rest: &str, names: impl Iterator<Item = &'a str>) -> Option<&'a str> {
    names
        .filter(|name| {
            rest.get(..name.len())
                .is_some_and(|start| start.to_lowercase() == name.to_lowercase())
                && rest[name.len()..].starts_with(']')
        })
        .max_by_key(|name| name.len())
}

fn column<'a>(rest: &str, columns: &'a [Column]) -> Option<(&'a Column, usize)> {
    let ids = named(rest, columns.iter().map(|c| c.id.as_str()));
    let (key, by_id) = match ids {
        Some(id) => (id, true),
        None => (named(rest, columns.iter().map(|c| c.name.as_str()))?, false),
    };
    let found = columns
        .iter()
        .find(|c| key == if by_id { &c.id } else { &c.name })?;
    Some((found, key.len()))
}

fn read(text: &str, columns: &[Column]) -> AppResult<(Vec<Token>, String)> {
    let mut tokens = Vec::new();
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    if let Some(after) = rest.trim_start().strip_prefix('=') {
        rest = after;
    }
    while let Some(first) = rest.chars().next() {
        let (token, length) = if first.is_whitespace() {
            (None, first.len_utf8())
        } else if first == '[' {
            let Some((column, length)) = column(&rest[1..], columns) else {
                let name = rest.find(']').map_or(rest, |end| &rest[..=end]);
                return Err(msg(tr!(
                    "There is no column {name}",
                    "Die Spalte {name} gibt es nicht"
                )));
            };
            tokens.push(Token::Column);
            out.push_str(&format!("[{}]", column.id));
            rest = &rest[length + 2..];
            continue;
        } else if first == '"' {
            let end = rest[1..].find('"').ok_or_else(unfinished)?;
            (Some(Token::Value), end + 2)
        } else if first.is_ascii_digit() {
            let digits = |text: &str| {
                text.find(|c: char| !c.is_ascii_digit())
                    .unwrap_or(text.len())
            };
            let whole = digits(rest);
            let part = rest[whole..].strip_prefix('.').map_or(0, digits);
            let length = whole + if part > 0 { part + 1 } else { 0 };
            (Some(Token::Value), length)
        } else if first.is_alphabetic() {
            let length = rest
                .find(|c: char| !(c.is_alphabetic() || c.is_ascii_digit() || c == '_'))
                .unwrap_or(rest.len());
            (Some(Token::Name(rest[..length].into())), length)
        } else {
            let (sign, plain) = SIGNS
                .iter()
                .find(|(sign, _)| rest.starts_with(sign))
                .ok_or_else(|| misplaced(&first.to_string()))?;
            (Some(Token::Sign(plain)), sign.len())
        };
        tokens.extend(token);
        out.push_str(&rest[..length]);
        rest = &rest[length..];
    }
    tokens.push(Token::End);
    Ok((tokens, out.trim().to_string()))
}

struct Parser {
    tokens: Vec<Token>,
    at: usize,
    depth: usize,
}

impl Parser {
    fn is(&self, wanted: &str) -> bool {
        self.tokens[self.at] == Token::Sign(sign_of(wanted))
    }

    fn take(&mut self, wanted: &str) -> bool {
        let found = self.is(wanted);
        self.at += usize::from(found);
        found
    }

    fn unexpected(&self) -> AppError {
        match &self.tokens[self.at] {
            Token::End => unfinished(),
            Token::Name(name) => misplaced(name),
            Token::Sign(sign) => misplaced(sign),
            Token::Value | Token::Column => misplaced(&tr!("A value", "Ein Wert")),
        }
    }

    fn close(&mut self) -> AppResult<()> {
        if self.take(")") {
            return Ok(());
        }
        Err(self.unexpected())
    }

    fn deeper(&mut self, work: fn(&mut Self) -> AppResult<bool>) -> AppResult<bool> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err(too_long());
        }
        let list = work(self)?;
        self.depth -= 1;
        Ok(list)
    }

    fn level(&mut self, step: usize) -> AppResult<bool> {
        let Some(signs) = LEVELS.get(step) else {
            return self.unary();
        };
        let mut list = self.level(step + 1)?;
        while signs.iter().any(|sign| self.take(sign)) {
            list |= self.level(step + 1)?;
        }
        Ok(list)
    }

    fn unary(&mut self) -> AppResult<bool> {
        self.deeper(|p| {
            if p.take("+") || p.take("-") {
                return p.unary();
            }
            let mut list = p.atom()?;
            while p.take("%") {}
            if p.take("^") {
                list |= p.unary()?;
            }
            Ok(list)
        })
    }

    fn atom(&mut self) -> AppResult<bool> {
        if self.take("(") {
            let list = self.deeper(|p| p.level(0))?;
            self.close()?;
            return Ok(list);
        }
        let name = match &self.tokens[self.at] {
            Token::Value => {
                self.at += 1;
                return Ok(false);
            }
            Token::Column => {
                self.at += 1;
                return Ok(true);
            }
            Token::Name(name) => name.clone(),
            _ => return Err(self.unexpected()),
        };
        self.at += 1;
        let wanted = name.to_uppercase();
        let function = FUNCTIONS
            .iter()
            .find(|f| f.names.contains(&wanted))
            .ok_or_else(|| {
                msg(tr!(
                    "There is no function {name}",
                    "Die Funktion {name} gibt es nicht"
                ))
            })?;
        if !self.take("(") {
            return Err(self.unexpected());
        }
        let (mut args, mut list) = (0, false);
        if !self.is(")") {
            loop {
                list |= self.deeper(|p| p.level(0))?;
                args += 1;
                if !self.take(";") {
                    break;
                }
            }
        }
        self.close()?;
        if args < function.args.0 || args > function.args.1 {
            return Err(msg(tr!(
                "{name} needs other values",
                "{name} braucht andere Werte"
            )));
        }
        Ok(list && function.by_row)
    }
}

fn sign_of(text: &str) -> &'static str {
    SIGNS
        .iter()
        .find(|(sign, _)| *sign == text)
        .map_or("", |(_, plain)| plain)
}

pub fn checked(text: &str, columns: &[Column]) -> AppResult<String> {
    let (tokens, stored) = read(text, columns)?;
    if text.chars().count().max(stored.chars().count()) > MAX_LENGTH {
        return Err(too_long());
    }
    let mut parser = Parser {
        tokens,
        at: 0,
        depth: 0,
    };
    let list = parser.level(0)?;
    if parser.tokens[parser.at] != Token::End {
        return Err(parser.unexpected());
    }
    if list {
        return Err(msg(tr!(
            "Sum up the column first, for example with SUM",
            "Fasse die Spalte erst zusammen, zum Beispiel mit SUMME"
        )));
    }
    Ok(stored)
}

fn closing(text: &str, columns: &[Column]) -> Option<usize> {
    let mut at = 0;
    while let Some(first) = text[at..].chars().next() {
        at += match first {
            '}' => return Some(at),
            '"' => text[at + 1..].find('"')? + 2,
            '[' => column(&text[at + 1..], columns).map_or(1, |(_, length)| length + 2),
            other => other.len_utf8(),
        };
    }
    None
}

pub fn checked_text(text: &str, columns: &[Column]) -> AppResult<String> {
    let mut out = String::with_capacity(text.len());
    let mut rest = text.trim();
    while let Some(start) = rest.find('{') {
        let inside = &rest[start + 1..];
        let end = closing(inside, columns).ok_or_else(unfinished)?;
        out.push_str(&rest[..start]);
        out.push_str(&format!("{{{}}}", checked(&inside[..end], columns)?));
        rest = &inside[end + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn columns() -> Vec<Column> {
        [
            ("p1", "Bewertung"),
            ("p2", "Kürzel"),
            ("p3", "LP"),
            ("p4", "Status"),
            ("p5", "LP [alt]"),
        ]
        .map(|(id, name)| Column {
            id: id.into(),
            name: name.into(),
        })
        .into()
    }

    #[test]
    fn names_of_columns_become_ids() {
        for (text, expected) in [
            (
                r#"FLOOR(WAVG(IF([Bewertung] >= 1; [Bewertung]); IF([Kürzel] = "BA"; 30; [LP])); 1)"#,
                r#"FLOOR(WAVG(IF([p1] >= 1; [p1]); IF([p2] = "BA"; 30; [p3])); 1)"#,
            ),
            (
                r#"SUMIF([Status]; "Abgeschlossen"; [LP]) / SUM([LP])"#,
                r#"SUMIF([p4]; "Abgeschlossen"; [p3]) / SUM([p3])"#,
            ),
            (
                r#"SUM([p3]) - summewenn([status]; "[LP]"; [LP [alt]])"#,
                r#"SUM([p3]) - summewenn([p4]; "[LP]"; [p5])"#,
            ),
            ("= 1 + 2,5 ^ -2 %", ""),
            ("ROWS() * 50%", "ROWS() * 50%"),
            ("-2 ^ -1.5", "-2 ^ -1.5"),
        ] {
            let found = checked(text, &columns());
            assert_eq!(found.ok().unwrap_or_default(), expected, "{text}");
        }
    }

    #[test]
    fn mistakes_are_named() {
        for (text, part) in [
            ("", "not finished"),
            ("1 +", "not finished"),
            ("SUM([LP]", "not finished"),
            ("SUM([Gibt es nicht])", "[Gibt es nicht]"),
            ("NOPE(1)", "NOPE"),
            ("[LP] * 2", "Sum up"),
            ("ROUND([LP]; 1)", "Sum up"),
            ("ROUND()", "ROUND needs other values"),
            ("\"open", "not finished"),
            ("1 2", "does not belong"),
            ("SUM(1;)", ") does not belong"),
            ("1 & 2", "& does not belong"),
            (&"(".repeat(500), "too long"),
            (&format!("1{}", " + 1".repeat(400)), "too long"),
        ] {
            let error = checked(text, &columns()).unwrap_err().to_string();
            assert!(error.contains(part), "{text}: {error}");
        }
    }

    #[test]
    fn a_text_can_hold_formulas() {
        assert_eq!(
            checked_text(
                r#"{SUM([LP])} von 180 [LP], {COUNTIF([Status]; "}")}"#,
                &columns()
            )
            .unwrap(),
            r#"{SUM([p3])} von 180 [LP], {COUNTIF([p4]; "}")}"#
        );
        for text in ["{SUM([LP])", "{}", "{[LP]}"] {
            assert!(checked_text(text, &columns()).is_err(), "{text}");
        }
    }
}
