use std::path::Path;

use mid_core::AppResult;
use rusqlite::{params, Connection};
use schemars::JsonSchema;
use serde::Serialize;
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

use crate::links::{self, Places};
use crate::vault::{self, title_of};

const LIMIT: usize = 40;
const MISSING: usize = 100;
const INDEX_VERSION: u32 = 3;

#[derive(Debug, Serialize, JsonSchema, PartialEq)]
pub struct Hit {
    pub path: String,
    pub snippet: String,
}

#[derive(Debug, Serialize, JsonSchema, PartialEq)]
pub struct Tag {
    pub name: String,
    pub notes: i64,
}

pub fn refresh(conn: &Connection) -> AppResult<()> {
    let gone: Vec<(i64, String)> = conn
        .prepare(
            "SELECT i.id, i.note_id FROM indexed i WHERE NOT EXISTS
                (SELECT 1 FROM notes n WHERE n.id = i.note_id AND n.deleted = 0)",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (row, note) in gone {
        conn.execute("DELETE FROM search WHERE rowid = ?1", [row])?;
        conn.execute("DELETE FROM links WHERE source = ?1", [&note])?;
        conn.execute("DELETE FROM tags WHERE source = ?1", [&note])?;
        conn.execute("DELETE FROM indexed WHERE id = ?1", [row])?;
    }
    let stale: Vec<(String, String, String, String)> = conn
        .prepare(
            "SELECT n.id, n.path, n.text, ?1 || n.sha256 FROM notes n LEFT JOIN indexed i ON i.note_id = n.id
             WHERE n.deleted = 0 AND i.sha256 IS NOT ?1 || n.sha256",
        )?
        .query_map([format!("{INDEX_VERSION}:")], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<Result<_, _>>()?;
    for (note, path, text, sha256) in stale {
        let row: i64 = conn.query_row(
            "INSERT INTO indexed (note_id, sha256) VALUES (?1, ?2)
             ON CONFLICT (note_id) DO UPDATE SET sha256 = excluded.sha256 RETURNING id",
            [&note, &sha256],
            |r| r.get(0),
        )?;
        conn.execute("DELETE FROM search WHERE rowid = ?1", [row])?;
        conn.execute("DELETE FROM links WHERE source = ?1", [&note])?;
        conn.execute("DELETE FROM tags WHERE source = ?1", [&note])?;
        conn.execute(
            "INSERT INTO search (rowid, title, body) VALUES (?1, ?2, ?3)",
            params![row, title_of(&path), text],
        )?;
        for link in links::links(&text) {
            conn.execute(
                "INSERT OR IGNORE INTO links (source, name) VALUES (?1, ?2)",
                [&note, &links::key(&link.name)],
            )?;
        }
        for tag in links::tags(&text) {
            conn.execute(
                "INSERT OR IGNORE INTO tags (source, tag) VALUES (?1, ?2)",
                [&note, &tag],
            )?;
        }
    }
    Ok(())
}

fn plain(text: &str) -> String {
    text.nfd()
        .filter(|c| !is_combining_mark(*c))
        .collect::<String>()
        .to_lowercase()
}

fn words(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric() && !is_combining_mark(c))
        .filter(|word| !word.is_empty())
        .map(plain)
        .collect()
}

fn number(word: &str) -> Option<&str> {
    let digits = word.chars().all(|c| c.is_ascii_digit());
    Some(word.trim_start_matches('0')).filter(|rest| digits && !rest.is_empty())
}

fn pattern(words: &[String]) -> String {
    let one = |word: &String| match number(word) {
        Some(short) => format!("(\"{word}\"* OR \"{short}\"* OR \"0{short}\"*)"),
        None => format!("\"{word}\"*"),
    };
    words.iter().map(one).collect::<Vec<_>>().join(" AND ")
}

fn distance(wanted: &[String], title: &str) -> usize {
    let own = words(title);
    let far = |word: &String| {
        let short = number(word);
        if own
            .iter()
            .any(|w| w == word || short.is_some() && number(w) == short)
        {
            return 0;
        }
        let starts =
            |w: &String| w.starts_with(word.as_str()) || short.is_some_and(|n| w.starts_with(n));
        match own.iter().any(starts) {
            true => 1,
            false => MISSING,
        }
    };
    wanted.iter().map(far).sum()
}

fn by_title(mut hits: Vec<(String, String)>, wanted: &[String]) -> Vec<(String, String)> {
    hits.sort_by_cached_key(|(_, path)| {
        let title = title_of(path);
        let distance = distance(wanted, title);
        let named = (distance < MISSING).then(|| (title.chars().count(), vault::fold(path)));
        (distance, named)
    });
    hits
}

pub fn search_notes(conn: &Connection, query: String) -> AppResult<Vec<Hit>> {
    let mut tags = Vec::new();
    let mut folders = Vec::new();
    let mut text = Vec::new();
    for word in query.split_whitespace() {
        if let Some(tag) = word.strip_prefix("tag:").or_else(|| word.strip_prefix('#')) {
            tags.push(vault::fold(tag.trim_start_matches('#')));
        } else if let Some(path) = word.strip_prefix("path:") {
            folders.push(vault::fold(path));
        } else {
            text.push(word);
        }
    }
    let wanted = words(&text.join(" "));
    if wanted.is_empty() && tags.is_empty() && folders.is_empty() {
        return Ok(Vec::new());
    }
    let pairs = |r: &rusqlite::Row| Ok((r.get(0)?, r.get(1)?));
    let hits: Vec<(String, String)> = match wanted.is_empty() {
        true => conn
            .prepare("SELECT id, path FROM notes WHERE deleted = 0 ORDER BY updated_at DESC")?
            .query_map([], pairs)?
            .collect::<Result<_, _>>()?,
        false => by_title(
            conn.prepare(
                "SELECT n.id, n.path
                 FROM search JOIN indexed i ON i.id = search.rowid JOIN notes n ON n.id = i.note_id
                 WHERE search MATCH ?1 ORDER BY bm25(search, 12.0, 1.0)",
            )?
            .query_map([pattern(&wanted)], pairs)?
            .collect::<Result<_, _>>()?,
            &wanted,
        ),
    };
    let mut found = Vec::new();
    for (id, path) in hits {
        let place = vault::fold(&path);
        if !folders.iter().all(|folder| place.contains(folder)) {
            continue;
        }
        let own = tags_of(conn, &id)?;
        let has = |tag: &String| {
            own.iter()
                .any(|t| t == tag || t.starts_with(&format!("{tag}/")))
        };
        if tags.iter().all(has) {
            found.push(Hit {
                path,
                snippet: snippet(conn, &wanted, &id)?,
            });
        }
        if found.len() == LIMIT {
            break;
        }
    }
    Ok(found)
}

fn snippet(conn: &Connection, wanted: &[String], id: &str) -> AppResult<String> {
    if wanted.is_empty() {
        return Ok(String::new());
    }
    let text: String = conn
        .prepare_cached(
            "SELECT snippet(search, 1, '', '', '...', 14) FROM search
             WHERE search MATCH ?1 AND rowid = (SELECT id FROM indexed WHERE note_id = ?2)",
        )?
        .query_row([&pattern(wanted), id], |r| r.get(0))?;
    Ok(text.split_whitespace().collect::<Vec<_>>().join(" "))
}

fn tags_of(conn: &Connection, id: &str) -> AppResult<Vec<String>> {
    Ok(conn
        .prepare_cached("SELECT tag FROM tags WHERE source = ?1")?
        .query_map([id], |r| Ok(vault::fold(&r.get::<_, String>(0)?)))?
        .collect::<Result<_, _>>()?)
}

pub fn list_tags(conn: &Connection) -> AppResult<Vec<Tag>> {
    let all: Vec<String> = conn
        .prepare("SELECT tag FROM tags ORDER BY tag")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let mut tags: Vec<(String, Tag)> = Vec::new();
    for name in all {
        let key = vault::fold(&name);
        match tags.iter_mut().find(|(known, _)| *known == key) {
            Some((_, tag)) => tag.notes += 1,
            None => tags.push((key, Tag { name, notes: 1 })),
        }
    }
    tags.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(tags.into_iter().map(|(_, tag)| tag).collect())
}

pub fn notes_with_tag(conn: &Connection, tag: String) -> AppResult<Vec<String>> {
    let wanted = vault::fold(tag.trim_start_matches('#'));
    let rows: Vec<(String, String)> = conn
        .prepare(
            "SELECT n.path, t.tag FROM tags t JOIN notes n ON n.id = t.source
             WHERE n.deleted = 0 ORDER BY n.path",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let mut found: Vec<String> = Vec::new();
    for (path, tag) in rows {
        let tag = vault::fold(&tag);
        let fits = tag == wanted || tag.starts_with(&format!("{wanted}/"));
        if fits && found.last() != Some(&path) {
            found.push(path);
        }
    }
    found.sort_by_cached_key(|path| vault::fold(title_of(path)));
    Ok(found)
}

pub fn backlinks(conn: &Connection, path: String) -> AppResult<Vec<Hit>> {
    let root = vault::root(conn)?;
    let listing = vault::list(Path::new(&root))?;
    let places = Places::new(listing.files.iter().map(|file| file.path.as_str()));
    let sources: Vec<(String, String)> = conn
        .prepare(
            "SELECT n.path, n.text FROM links l JOIN notes n ON n.id = l.source
             WHERE l.name = ?1 AND n.deleted = 0 ORDER BY n.path",
        )?
        .query_map([links::key(&path)], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(sources
        .into_iter()
        .filter(|(source, _)| *source != path)
        .filter_map(|(source, text)| {
            let link = links::links(&text)
                .into_iter()
                .find(|link| places.resolve(&source, &link.name) == Some(path.as_str()))?;
            let start = text[..link.range.start].rfind('\n').map_or(0, |at| at + 1);
            let line = text[start..].lines().next().unwrap_or_default();
            Some(Hit {
                path: source,
                snippet: line.trim().chars().take(200).collect(),
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::Folder;

    fn paths(hits: Vec<Hit>) -> Vec<String> {
        hits.into_iter().map(|hit| hit.path).collect()
    }

    #[test]
    fn the_search_knows_titles_texts_tags_and_folders() {
        let folder = Folder::new();
        folder.put("Uni/Graphs.md", "#math/graphs Trees and cycles");
        folder.put("Home/Garden.md", "#home Trees need water, graphs do not");
        let conn = folder.open();
        let find = |query: &str| paths(search_notes(&conn, query.into()).unwrap());
        assert_eq!(find("graph"), ["Uni/Graphs.md", "Home/Garden.md"]);
        assert_eq!(find("tree tag:home"), ["Home/Garden.md"]);
        assert_eq!(find("#math"), ["Uni/Graphs.md"]);
        assert_eq!(find("path:uni"), ["Uni/Graphs.md"]);
        assert!(find("\"").is_empty());
        assert!(find("").is_empty());
    }

    #[test]
    fn a_name_counts_more_than_the_text() {
        let folder = Folder::new();
        for i in 1..=24 {
            let text = match i {
                13 => "nothing ".repeat(3000),
                16 | 22 | 23 => "TIL TIL TIL 13 13 13".into(),
                _ => String::new(),
            };
            folder.put(&format!("Talks/Talk TIL - {i:02}.md"), &text);
        }
        folder.put("Work/Übung TIL - 13.md", "a long text about something else");
        folder.put("Plan.md", "TIL 13");
        for i in 0..50 {
            folder.put(&format!("Notes/{i}.md"), "TIL 3 and TIL 13");
        }
        let conn = folder.open();
        let find = |query: &str| paths(search_notes(&conn, query.into()).unwrap());
        let found = find("TIL 13");
        assert_eq!(
            found[..2],
            ["Talks/Talk TIL - 13.md", "Work/Übung TIL - 13.md"]
        );
        assert_eq!(found.len(), LIMIT);
        assert_eq!(find("ubung til 13")[0], "Work/Übung TIL - 13.md");
        assert_eq!(find("til 3")[0], "Talks/Talk TIL - 03.md");
        assert_eq!(find("til 003")[0], "Talks/Talk TIL - 03.md");
        assert_eq!(
            find("talk til 1")[..3],
            [
                "Talks/Talk TIL - 01.md",
                "Talks/Talk TIL - 10.md",
                "Talks/Talk TIL - 11.md"
            ]
        );
        let hits = search_notes(&conn, "something else".into()).unwrap();
        assert_eq!(hits[0].snippet, "a long text about something else");
    }

    #[test]
    fn notes_read_with_old_rules_are_read_again() {
        let folder = Folder::new();
        folder.put("a.md", "#math");
        let conn = folder.open();
        conn.execute_batch(
            "UPDATE tags SET tag = 'old'; UPDATE indexed SET sha256 = (SELECT sha256 FROM notes)",
        )
        .unwrap();
        refresh(&conn).unwrap();
        assert_eq!(list_tags(&conn).unwrap()[0].name, "math");
    }

    #[test]
    fn tags_are_counted_and_include_the_ones_below() {
        let folder = Folder::new();
        folder.put("a.md", "#Math/graphs");
        folder.put("b.md", "#math");
        folder.put("c.md", "#mathematics #math");
        let conn = folder.open();
        let tags = list_tags(&conn).unwrap();
        assert_eq!(tags[0].notes, 2);
        assert_eq!(
            notes_with_tag(&conn, "math".into()).unwrap(),
            ["a.md", "b.md", "c.md"]
        );
        assert_eq!(
            notes_with_tag(&conn, "#math/graphs".into()).unwrap(),
            ["a.md"]
        );
    }

    #[test]
    fn backlinks_only_list_notes_that_mean_this_one() {
        let folder = Folder::new();
        folder.put("A/Note.md", "");
        folder.put("B/Note.md", "");
        folder.put("x.md", "first\nsee [[A/Note|it]]");
        folder.put("B/y.md", "[[Note]]");
        let conn = folder.open();
        let hits = backlinks(&conn, "A/Note.md".into()).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].snippet, "see [[A/Note|it]]");
        assert_eq!(
            paths(backlinks(&conn, "B/Note.md".into()).unwrap()),
            ["B/y.md"]
        );
    }
}
