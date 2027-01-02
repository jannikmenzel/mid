use std::collections::HashMap;
use std::ops::Range;

use crate::vault::{fold, folder_of, is_note, join, name_of, title_of};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Wiki,
    Markdown,
    Angled,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Link {
    pub range: Range<usize>,
    pub name: String,
    pub kind: Kind,
}

fn behind_marker(line: &str) -> Option<&str> {
    let digits = line.bytes().take_while(u8::is_ascii_digit).count();
    let marks: &[char] = match digits {
        0 => &['-', '*', '+'],
        1..=9 => &['.', ')'],
        _ => return None,
    };
    line[digits..]
        .strip_prefix(marks)
        .filter(|rest| rest.starts_with([' ', '\t']))
}

fn body_of(line: &str, in_code: bool) -> &str {
    let mut body = line.trim_start_matches([' ', '\t', '>']);
    while let Some(rest) = behind_marker(body).filter(|_| !in_code) {
        body = rest.trim_start_matches([' ', '\t', '>']);
    }
    body
}

fn width(line: &str, body: &str) -> usize {
    line[..line.len() - body.len()]
        .chars()
        .fold(0, |at, c| if c == '\t' { at / 4 * 4 + 4 } else { at + 1 })
}

pub fn prose(text: &str) -> Vec<Range<usize>> {
    let mut found = Vec::new();
    let mut fence: Option<(char, usize, usize)> = None;
    let mut at = 0;
    for line in text.split_inclusive('\n') {
        let start = at;
        at += line.len();
        let inner = body_of(line, true);
        if fence
            .is_some_and(|(_, _, indent)| !inner.trim().is_empty() && width(line, inner) < indent)
        {
            fence = None;
        }
        let body = body_of(line, fence.is_some());
        let mark = body.chars().next().filter(|c| matches!(c, '`' | '~'));
        let run = mark.map_or(0, |c| body.chars().take_while(|x| *x == c).count());
        if let Some((open, length, _)) = fence {
            if mark == Some(open) && run >= length && body[run..].trim().is_empty() {
                fence = None;
            }
            continue;
        }
        if let Some(mark) = mark.filter(|c| run >= 3 && !(*c == '`' && body[run..].contains('`'))) {
            let listed = body.len() < inner.len();
            fence = Some((mark, run, if listed { width(line, body) } else { 0 }));
            continue;
        }
        let mut from = 0;
        while let Some(open) = line[from..].find('`').map(|i| from + i) {
            let run = line[open..].chars().take_while(|c| *c == '`').count();
            let after = open + run;
            let mut close = after;
            let end = loop {
                let Some(next) = line[close..].find('`').map(|i| close + i) else {
                    break None;
                };
                let length = line[next..].chars().take_while(|c| *c == '`').count();
                if length == run {
                    break Some(next + length);
                }
                close = next + length;
            };
            found.push(start + from..start + open);
            from = end.unwrap_or(after);
        }
        found.push(start + from..start + line.len());
    }
    found
}

pub fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let code = (bytes[i] == b'%')
            .then(|| text.get(i + 1..i + 3))
            .flatten()
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        out.push(code.unwrap_or(bytes[i]));
        i += if code.is_some() { 3 } else { 1 };
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_string())
}

fn encode(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            '%' | ' ' | '(' | ')' | '<' | '>' | '#' | '?' => format!("%{:02X}", c as u32),
            _ => c.to_string(),
        })
        .collect()
}

pub fn links(text: &str) -> Vec<Link> {
    let mut found = Vec::new();
    for part in prose(text) {
        let line = &text[part.clone()];
        let mut from = 0;
        while let Some(open) = line[from..].find("[[").map(|i| from + i + 2) {
            let Some(end) = line[open..].find("]]").map(|i| open + i) else {
                break;
            };
            from = end + 2;
            let inner = &line[open..end];
            let stop = inner.find(['#', '|']).unwrap_or(inner.len());
            let name = inner[..stop].trim_end_matches('\\');
            if !name.trim().is_empty() && !name.contains(['[', '\n']) {
                found.push(Link {
                    range: part.start + open..part.start + open + name.len(),
                    name: name.trim().to_string(),
                    kind: Kind::Wiki,
                });
            }
        }
        let mut from = 0;
        while let Some(open) = line[from..].find("](").map(|i| from + i + 2) {
            if let Some(inner) = line[open..].strip_prefix('<') {
                let Some(end) = inner.find(['<', '>', '\n']).map(|i| open + 1 + i) else {
                    break;
                };
                from = end;
                let raw = line[open + 1..end].split(['#', '?']).next().unwrap_or("");
                if line[end..].starts_with('>') && !raw.trim().is_empty() && !raw.contains(':') {
                    found.push(Link {
                        range: part.start + open + 1..part.start + open + 1 + raw.len(),
                        name: decode(raw.trim()),
                        kind: Kind::Angled,
                    });
                }
                continue;
            }
            let Some(end) = line[open..].find(')').map(|i| open + i) else {
                break;
            };
            from = end;
            let raw = line[open..end].split([' ', '#', '?']).next().unwrap_or("");
            if !raw.is_empty() && !raw.contains(':') {
                found.push(Link {
                    range: part.start + open..part.start + open + raw.len(),
                    name: decode(raw),
                    kind: Kind::Markdown,
                });
            }
        }
    }
    found.sort_by_key(|link| link.range.start);
    found
}

pub fn key(name: &str) -> String {
    fold(title_of(name.trim_end_matches('/')))
}

fn front(text: &str) -> Option<&str> {
    let rest = text
        .strip_prefix("---\n")
        .or_else(|| text.strip_prefix("---\r\n"))?;
    rest.find("\n---").map(|end| &rest[..end])
}

fn is_tag(tag: &str) -> bool {
    !tag.is_empty() && tag.chars().any(|c| !c.is_ascii_digit() && c != '/')
}

fn is_written_tag(tag: &str) -> bool {
    tag.starts_with(char::is_alphabetic) && tag.chars().nth(1).is_some()
}

pub fn tags(text: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    let mut add = |tag: &str| {
        let tag = tag
            .trim_matches(['/', '#', '"', '\'', ' ', '\r'])
            .to_string();
        if is_tag(&tag) && !found.iter().any(|known| fold(known) == fold(&tag)) {
            found.push(tag);
        }
    };
    let mut listed = false;
    for line in front(text).unwrap_or_default().lines() {
        if let Some(rest) = line
            .strip_prefix("tags:")
            .or_else(|| line.strip_prefix("tag:"))
        {
            let rest = rest.trim();
            listed = rest.is_empty();
            rest.trim_matches(['[', ']'])
                .split([',', ' '])
                .for_each(&mut add);
        } else if let Some(item) = line.trim_start().strip_prefix("- ").filter(|_| listed) {
            add(item);
        } else {
            listed = false;
        }
    }
    let skip = front(text).map_or(0, |front| front.len() + 4);
    for part in prose(text).into_iter().filter(|part| part.start >= skip) {
        let starts = text[..part.start].chars().next_back();
        let mut before = starts.filter(|c| *c != '\n');
        let line = &text[part];
        for (at, c) in line.char_indices() {
            if c == '#' && before.is_none_or(char::is_whitespace) {
                let rest = &line[at + 1..];
                let end = rest
                    .find(|c: char| !(c.is_alphanumeric() || matches!(c, '_' | '-' | '/')))
                    .unwrap_or(rest.len());
                if is_written_tag(&rest[..end]) {
                    add(&rest[..end]);
                }
            }
            before = Some(c);
        }
    }
    found
}

#[derive(Default)]
pub struct Places {
    names: HashMap<String, Vec<String>>,
}

fn relative(source: &str, name: &str) -> String {
    let mut parts: Vec<&str> = folder_of(source)
        .split('/')
        .filter(|p| !p.is_empty())
        .collect();
    for part in name.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            _ => parts.push(part),
        }
    }
    parts.join("/")
}

fn bare(path: &str) -> String {
    let folded = fold(path.trim_start_matches('/'));
    match folded.strip_suffix(".md") {
        Some(rest) => rest.to_string(),
        None => folded,
    }
}

impl Places {
    pub fn new<'a>(paths: impl IntoIterator<Item = &'a str>) -> Self {
        let mut names: HashMap<String, Vec<String>> = HashMap::new();
        for path in paths {
            names.entry(key(path)).or_default().push(path.to_string());
        }
        for places in names.values_mut() {
            places
                .sort_by_cached_key(|path| (!is_note(path), path.matches('/').count(), fold(path)));
        }
        Self { names }
    }

    pub fn resolve(&self, source: &str, name: &str) -> Option<&str> {
        let places = self.names.get(&key(name))?;
        let wanted = bare(name);
        let near = bare(&relative(source, name));
        let exact = |target: &str| places.iter().find(|path| bare(path) == target);
        let tail = format!("/{wanted}");
        exact(&near)
            .or_else(|| exact(&wanted))
            .or_else(|| places.iter().find(|path| bare(path).ends_with(&tail)))
            .map(String::as_str)
    }
}

fn way(source: &str, target: &str) -> String {
    let own: Vec<&str> = folder_of(source)
        .split('/')
        .filter(|p| !p.is_empty())
        .collect();
    let other: Vec<&str> = target.split('/').collect();
    let shared = own
        .iter()
        .zip(&other[..other.len() - 1])
        .take_while(|(a, b)| a == b)
        .count();
    format!(
        "{}{}",
        "../".repeat(own.len() - shared),
        other[shared..].join("/")
    )
}

fn written(places: &Places, source: &str, target: &str, kind: Kind) -> String {
    let plain = |path: &str| match is_note(path) {
        true => path[..path.len() - 3].to_string(),
        false => path.to_string(),
    };
    match kind {
        Kind::Wiki => {
            let whole = plain(target);
            let found = [name_of(&whole), &whole]
                .into_iter()
                .find(|name| places.resolve(source, name) == Some(target));
            found.map_or_else(|| way(source, &whole), str::to_string)
        }
        Kind::Markdown | Kind::Angled => {
            let path = encode(&way(source, target));
            match kind {
                Kind::Angled => path.replace("%20", " "),
                _ => path,
            }
        }
    }
}

pub fn relink(
    text: &str,
    source: (&str, &str),
    places: (&Places, &Places),
    moved: &HashMap<String, String>,
) -> Option<String> {
    let mut out = String::new();
    let mut from = 0;
    for link in links(text) {
        let Some(target) = places.0.resolve(source.0, &link.name) else {
            continue;
        };
        let near = |source: &str, target: &str| bare(&relative(source, &link.name)) == bare(target);
        let strict = link.kind != Kind::Wiki && near(source.0, target);
        let target = moved.get(target).map_or(target, String::as_str);
        if places.1.resolve(source.1, &link.name) == Some(target)
            && (!strict || near(source.1, target))
        {
            continue;
        }
        out.push_str(&text[from..link.range.start]);
        out.push_str(&written(places.1, source.1, target, link.kind));
        from = link.range.end;
    }
    if from == 0 {
        return None;
    }
    out.push_str(&text[from..]);
    Some(out)
}

pub fn moved_path(path: &str, from: &str, to: &str) -> Option<String> {
    if path == from {
        return Some(to.to_string());
    }
    path.strip_prefix(from)?
        .strip_prefix('/')
        .map(|rest| join(to, rest))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(text: &str) -> Vec<String> {
        links(text).into_iter().map(|link| link.name).collect()
    }

    #[test]
    fn links_are_found_outside_of_code() {
        let text = "[[A]] ![[b.pdf#page=2]] [[C|see]] [[D\\|x]] `[[no]]` [x](Sub/E%20F.md#h) [web](https://a.b)\n```\n[[no]]\n```\n> [[G]]\n``a ` [[no]]`` [[H]]";
        assert_eq!(
            names(text),
            ["A", "b.pdf", "C", "D", "Sub/E F.md", "G", "H"]
        );
    }

    #[test]
    fn code_that_starts_behind_a_list_marker_is_code() {
        let text = "- ```\n  [[no]]\n  ```\n[[A]]\n> 1. ~~~\n>    [[no]]\n>    ~~~\n[[B]]\n- [ ] ``` [[C]]\n-```\n[[D]]";
        assert_eq!(names(text), ["A", "B", "C", "D"]);
    }

    #[test]
    fn code_in_a_list_ends_with_its_item() {
        let text = "- ```\n  [[no]]\n\nlater [[A]]\n1. ```\n\t[[no]]\n   ```\n   [[B]]\n> - ```\n>   [[no]]\n> [[C]]";
        assert_eq!(names(text), ["A", "B", "C"]);
    }

    #[test]
    fn a_note_in_the_top_folder_is_not_mistaken_for_its_namesake() {
        let paths = ["Old.md", "A/Note.md", "A/Other.md"];
        let written = rename("[[Old]]", "A/Other.md", &paths, "Old.md", "Note.md");
        assert_eq!(written, Some("[[../Note]]".into()));
        let paths = ["Note.md", "X/A/Note.md", "A/Old.md", "X/o.md"];
        let written = rename("[[Old]]", "X/o.md", &paths, "A/Old.md", "A/Note.md");
        assert_eq!(written, Some("[[../A/Note]]".into()));
    }

    #[test]
    fn an_open_code_mark_hides_nothing() {
        assert_eq!(names("a ` b [[C]]"), ["C"]);
        assert_eq!(names("[[open [[A]]"), Vec::<String>::new());
    }

    #[test]
    fn tags_come_from_the_text_and_the_front_matter() {
        let text = "---\ntags: [one, two]\n---\n#Three/deep and #12 a#no `#no` (#no)\n# Heading\n#one #Ärger-x.";
        assert_eq!(tags(text), ["one", "two", "Three/deep", "Ärger-x"]);
        assert_eq!(
            tags("---\ntags:\n  - a\n  - b\nother: 1\n---\n"),
            ["a", "b"]
        );
        assert_eq!(
            tags("PUSH #-1, PUSH #i and #_x or #/y, but #C++ no, #go"),
            ["go"]
        );
    }

    #[test]
    fn a_name_finds_the_nearest_note() {
        let places = Places::new(["A/Note.md", "Note.md", "B/C/Note.md", "Media/Note.pdf"]);
        assert_eq!(places.resolve("X.md", "note"), Some("Note.md"));
        assert_eq!(places.resolve("A/Other.md", "Note"), Some("A/Note.md"));
        assert_eq!(places.resolve("X.md", "C/Note"), Some("B/C/Note.md"));
        assert_eq!(places.resolve("X.md", "Note.pdf"), Some("Media/Note.pdf"));
        assert_eq!(places.resolve("B/x.md", "../A/Note.md"), Some("A/Note.md"));
        assert_eq!(places.resolve("X.md", "Nothing"), None);
    }

    fn rename(text: &str, source: &str, paths: &[&str], from: &str, to: &str) -> Option<String> {
        let moved: HashMap<String, String> = paths
            .iter()
            .filter_map(|p| Some((p.to_string(), moved_path(p, from, to)?)))
            .collect();
        let after: Vec<String> = paths
            .iter()
            .map(|p| moved.get(*p).cloned().unwrap_or(p.to_string()))
            .collect();
        let own = moved_path(source, from, to).unwrap_or(source.to_string());
        relink(
            text,
            (source, &own),
            (
                &Places::new(paths.iter().copied()),
                &Places::new(after.iter().map(String::as_str)),
            ),
            &moved,
        )
    }

    #[test]
    fn links_follow_a_renamed_note_and_keep_the_rest() {
        let paths = ["X.md", "A/Old.md", "B/Old.md"];
        assert_eq!(
            rename(
                "[[A/Old#h|text]] `[[A/Old]]` [[B/Old]]",
                "X.md",
                &paths,
                "A/Old.md",
                "A/New.md"
            ),
            Some("[[New#h|text]] `[[A/Old]]` [[B/Old]]".into())
        );
        assert_eq!(
            rename("[a](A/Old.md)", "X.md", &paths, "A/Old.md", "A/New one.md"),
            Some("[a](A/New%20one.md)".into())
        );
    }

    #[test]
    fn links_in_angle_brackets_follow_and_keep_their_form() {
        assert_eq!(
            names("[a](<With space.md#h>) [b](<A (1).md> \"t\") [web](<https://a.b>) [c](D.md)"),
            ["With space.md", "A (1).md", "D.md"]
        );
        assert_eq!(names("[a](<open.md [[B]]"), ["B"]);
        assert_eq!(
            rename(
                "[a](<With space.md#h> \"t\")",
                "X.md",
                &["X.md", "With space.md"],
                "With space.md",
                "A/Other name (1).md"
            ),
            Some("[a](<A/Other name %281%29.md#h> \"t\")".into())
        );
    }

    #[test]
    fn a_moved_note_keeps_short_links() {
        let paths = ["X.md", "A/Old.md"];
        assert_eq!(
            rename("[[Old]]", "X.md", &paths, "A/Old.md", "B/Old.md"),
            None
        );
        assert_eq!(
            rename("[[A/Old]]", "X.md", &paths, "A", "B/C"),
            Some("[[Old]]".into())
        );
        assert_eq!(
            rename("[o](A/Old.md)", "X.md", &paths, "X.md", "D/X.md"),
            Some("[o](../A/Old.md)".into())
        );
    }

    #[test]
    fn a_new_name_that_exists_twice_is_written_with_its_folder() {
        let paths = ["X.md", "New.md", "A/Old.md"];
        assert_eq!(
            rename("[[Old]] [[New]]", "X.md", &paths, "A/Old.md", "A/New.md"),
            Some("[[A/New]] [[New]]".into())
        );
    }
}
