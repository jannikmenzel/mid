use mid_core::AppResult;
use rusqlite::{params, Connection};
use serde::Serialize;

use crate::files::FILE;
use crate::pages::{self, PageSummary, SUMMARY};

pub const PAGE: &str = "midashi://page/";
pub const DATABASE: &str = "midashi://database/";
const LIMIT: i64 = 30;

#[derive(Debug, Serialize)]
pub struct Hit {
    #[serde(flatten)]
    pub page: PageSummary,
    pub snippet: String,
}

pub fn targets(markdown: &str, prefix: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for (at, _) in markdown.match_indices(prefix) {
        let rest = &markdown[at + prefix.len()..];
        let end = rest
            .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':')))
            .unwrap_or(rest.len());
        let id = rest[..end].to_string();
        if !id.is_empty() && !found.contains(&id) {
            found.push(id);
        }
    }
    found
}

fn without_targets(markdown: &str) -> String {
    let mut out = String::with_capacity(markdown.len());
    let mut rest = markdown;
    while let Some(at) = rest.find("](") {
        out.push_str(&rest[..at + 1]);
        let after = &rest[at + 2..];
        let own = after.trim_start_matches('<');
        match after.find(')') {
            Some(end)
                if [PAGE, FILE, DATABASE]
                    .iter()
                    .any(|own_link| own.starts_with(own_link)) =>
            {
                rest = &after[end + 1..];
            }
            _ => {
                out.push(' ');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

const HIDDEN: [&str; 5] = [
    "<!-- widths:",
    "<!-- totals:",
    "<!-- columns",
    "<!-- column -->",
    "<!-- /columns -->",
];

const TAGS: [&str; 4] = ["<details>", "</details>", "<summary>", "</summary>"];

pub fn plain(markdown: &str) -> String {
    without_targets(markdown)
        .lines()
        .filter(|line| {
            let line = line.trim_start_matches(['>', ' ']);
            !HIDDEN.iter().any(|mark| line.starts_with(mark))
                && !line.trim_end().eq_ignore_ascii_case("[TOC]")
        })
        .map(|line| {
            let line = line
                .trim_start_matches(|c: char| {
                    c.is_whitespace() || matches!(c, '#' | '>' | '-' | '|')
                })
                .trim_start_matches("[!");
            let line = ["[ ] ", "[x] ", "[X] "]
                .iter()
                .find_map(|mark| line.strip_prefix(mark))
                .unwrap_or(line);
            let line = TAGS
                .iter()
                .fold(line.to_string(), |line, tag| line.replace(tag, " "));
            line.replace(['*', '`', '~', '[', ']', '|', '\\'], " ")
        })
        .filter(|line| !line.trim().is_empty())
        .collect::<Vec<_>>()
        .join(" ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn refresh(conn: &Connection) -> AppResult<()> {
    let stale: Vec<(String, String)> = conn
        .prepare(
            "SELECT p.id, p.updated_at || COALESCE(b.updated_at, '') AS fresh
             FROM pages p LEFT JOIN bodies b ON b.id = p.id AND b.deleted = 0
             LEFT JOIN indexed i ON i.page_id = p.id
             WHERE p.deleted = 0 AND p.trashed_at IS NULL AND i.stamp IS NOT fresh",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let gone: Vec<(i64, String)> = conn
        .prepare(
            "SELECT i.id, i.page_id FROM indexed i WHERE NOT EXISTS (
                SELECT 1 FROM pages p WHERE p.id = i.page_id AND p.deleted = 0 AND p.trashed_at IS NULL)",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    if stale.is_empty() && gone.is_empty() {
        return Ok(());
    }
    let tx = crate::rows::begin(conn)?;
    for (row, page) in gone {
        tx.execute("DELETE FROM search WHERE rowid = ?1", [row])?;
        tx.execute("DELETE FROM links WHERE source = ?1", [&page])?;
        tx.execute("DELETE FROM indexed WHERE id = ?1", [row])?;
    }
    for (page, stamp) in stale {
        let (title, markdown): (String, String) = tx.query_row(
            "SELECT p.title, COALESCE(b.markdown, '') FROM pages p
             LEFT JOIN bodies b ON b.id = p.id AND b.deleted = 0 WHERE p.id = ?1",
            [&page],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let row: i64 = tx.query_row(
            "INSERT INTO indexed (page_id, stamp) VALUES (?1, ?2)
             ON CONFLICT (page_id) DO UPDATE SET stamp = excluded.stamp RETURNING id",
            [&page, &stamp],
            |r| r.get(0),
        )?;
        tx.execute("DELETE FROM search WHERE rowid = ?1", [row])?;
        tx.execute(
            "INSERT INTO search (rowid, title, body) VALUES (?1, ?2, ?3)",
            params![row, title, plain(&markdown)],
        )?;
        tx.execute("DELETE FROM links WHERE source = ?1", [&page])?;
        for target in targets(&markdown, PAGE) {
            tx.execute(
                "INSERT OR IGNORE INTO links (source, target) VALUES (?1, ?2)",
                [&page, &target],
            )?;
        }
    }
    tx.commit()?;
    Ok(())
}

fn terms(query: &str) -> String {
    query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .take(12)
        .map(|word| format!("\"{word}\"*"))
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn search_pages(
    conn: &Connection,
    query: String,
    space_id: Option<String>,
) -> AppResult<Vec<Hit>> {
    let terms = terms(&query);
    if terms.is_empty() {
        return Ok(Vec::new());
    }
    refresh(conn)?;
    let found: Vec<(String, String)> = conn
        .prepare(
            "SELECT i.page_id, snippet(search, 1, '', '', '...', 14)
             FROM search JOIN indexed i ON i.id = search.rowid
             JOIN pages p ON p.id = i.page_id
             WHERE search MATCH ?1 AND p.unlisted = 0 AND (?3 IS NULL OR p.space_id = ?3)
             ORDER BY bm25(search, 10.0, 1.0), i.page_id LIMIT ?2",
        )?
        .query_map(params![terms, LIMIT, space_id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?
        .collect::<Result<_, _>>()?;
    let mut hits = Vec::new();
    for (id, snippet) in found {
        if let Some(page) = pages::find(conn, &id)? {
            hits.push(Hit { page, snippet });
        }
    }
    Ok(hits)
}

pub fn backlinks(conn: &Connection, id: String) -> AppResult<Vec<PageSummary>> {
    refresh(conn)?;
    Ok(conn
        .prepare(&format!(
            "{SUMMARY} AND p.trashed_at IS NULL AND p.unlisted = 0 AND p.id <> ?1 AND p.id IN (
                SELECT source FROM links WHERE target = ?1
                UNION
                SELECT v.page_id FROM page_values v
                JOIN properties k ON k.id = v.property_id AND k.kind = 'relation' AND k.deleted = 0
                WHERE v.deleted = 0 AND json_valid(v.value) AND EXISTS (
                    SELECT 1 FROM json_each(v.value) WHERE json_each.value = ?1)
             ) ORDER BY changed_at DESC, p.id"
        ))?
        .query_map([id], pages::summary)?
        .collect::<Result<_, _>>()?)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::pages::{save_body, trash_page, update_page, PageChange};
    use crate::testing::{conn, page, typed};

    fn found(conn: &Connection, query: &str) -> Vec<String> {
        search_pages(conn, query.into(), None)
            .unwrap()
            .into_iter()
            .map(|h| h.page.title)
            .collect()
    }

    #[test]
    fn search_finds_titles_first_then_texts() {
        let conn = conn();
        page(&conn, "Travel", "Pack the **tomato** seeds");
        page(&conn, "Tomatoes", "Water daily");
        page(&conn, "Übung", "Straße");
        assert_eq!(found(&conn, "tomato"), ["Tomatoes", "Travel"]);
        assert_eq!(found(&conn, "ubung"), ["Übung"]);
        assert_eq!(found(&conn, "pack seed"), ["Travel"]);
        for odd in ["\"", "AND OR (", "*", "  ", "title:x"] {
            found(&conn, odd);
        }
        let hit = &search_pages(&conn, "seeds".into(), None).unwrap()[0];
        assert_eq!(hit.snippet, "Pack the tomato seeds");
    }

    #[test]
    fn the_index_follows_changes_and_the_trash() {
        let conn = conn();
        let id = page(&conn, "A", "apple");
        assert_eq!(found(&conn, "apple").len(), 1);
        let version = crate::pages::get_page(&conn, id.clone()).unwrap().version;
        save_body(&conn, id.clone(), "pear".into(), version).unwrap();
        assert!(found(&conn, "apple").is_empty());
        assert_eq!(found(&conn, "pear").len(), 1);
        conn.execute(
            "UPDATE bodies SET markdown = 'plum', updated_at = '2001-01-01T00:00:00.000Z'",
            [],
        )
        .unwrap();
        assert_eq!(found(&conn, "plum").len(), 1);
        trash_page(&conn, id).unwrap();
        assert!(found(&conn, "plum").is_empty());
    }

    #[test]
    fn backlinks_come_from_texts_and_relations() {
        let conn = conn();
        let garden = typed(&conn, "Garden", "project");
        let note = page(&conn, "Note", &format!("See [Garden]({PAGE}{garden})."));
        let task = typed(&conn, "Dig", "task");
        crate::values::set_value(&conn, task.clone(), "project".into(), json!([garden])).unwrap();
        let mut titles: Vec<String> = backlinks(&conn, garden.clone())
            .unwrap()
            .into_iter()
            .map(|p| p.title)
            .collect();
        titles.sort();
        assert_eq!(titles, ["Dig", "Note"]);
        update_page(
            &conn,
            PageChange {
                id: garden.clone(),
                title: Some("Yard".into()),
                ..Default::default()
            },
        )
        .unwrap();
        trash_page(&conn, note).unwrap();
        assert_eq!(backlinks(&conn, garden).unwrap().len(), 1);
    }

    #[test]
    fn unlisted_pages_stay_out_of_search_and_backlinks_but_in_databases() {
        let conn = conn();
        let garden = page(&conn, "Garden", "Beds");
        let hour = typed(&conn, "Free hour", "task");
        let body = crate::pages::get_page(&conn, hour.clone()).unwrap().version;
        save_body(&conn, hour.clone(), format!("[a]({PAGE}{garden})"), body).unwrap();
        let hide = |unlisted| {
            update_page(
                &conn,
                PageChange {
                    id: hour.clone(),
                    unlisted: Some(unlisted),
                    ..Default::default()
                },
            )
            .unwrap()
        };
        hide(true);
        update_page(
            &conn,
            PageChange {
                id: hour.clone(),
                title: Some("Free time".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(found(&conn, "free").is_empty());
        assert!(backlinks(&conn, garden.clone()).unwrap().is_empty());
        let rows =
            crate::views::query_pages(&conn, Some("task".into()), None, None, None, None, None)
                .unwrap();
        assert!(rows
            .iter()
            .any(|row| row.page.id == hour && row.page.unlisted));
        hide(false);
        assert_eq!(found(&conn, "free"), ["Free time"]);
        assert_eq!(backlinks(&conn, garden).unwrap().len(), 1);
    }

    #[test]
    fn link_targets_end_where_the_id_ends() {
        let text = "[a](midashi://page/day:2026-03-01) <midashi://page/x-1> midashi://page/ [b](midashi://page/x-1)";
        assert_eq!(targets(text, PAGE), ["day:2026-03-01", "x-1"]);
        assert_eq!(plain("# A [b](midashi://page/x) **c**\n- d"), "A b c d");
        assert_eq!(plain("[b](https://a.b)"), "b https://a.b)");
        assert_eq!(plain("[TOC]\n\n# A\n\n[TOC] b"), "A TOC b");
        assert_eq!(plain("<!-- widths: 120 auto -->\n\n| a |"), "a");
        assert_eq!(
            plain("<!-- totals: [\"SUM([a])\"] -->\n\n| a |\n\n<!-- columns: 60 40 -->\n\nb\n\n<!-- column -->\n\nc\n\n<!-- /columns -->"),
            "a b c"
        );
    }

    #[test]
    fn snippets_leave_out_tags_and_check_marks() {
        let text = "- [x] Milk\n<details><summary>Why larch</summary>\n\nIt lasts\n</details>";
        assert_eq!(plain(text), "Milk Why larch It lasts");
    }
}
