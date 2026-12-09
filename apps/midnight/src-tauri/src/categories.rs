use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::db::AppState;
use crate::error::{msg, AppResult};
use crate::i18n::tr;

pub const EXPENSE: &str = "expense";
pub const INCOME: &str = "income";
pub const DEFAULT_INCOME: &str = "income-services";

#[derive(Debug, Serialize)]
pub struct Category {
    pub slug: String,
    pub name: String,
    pub color: String,
    pub description: Option<String>,
    pub kind: String,
    pub expense_count: i64,
    pub invoice_count: i64,
}

pub fn categories(conn: &Connection) -> AppResult<Vec<Category>> {
    let mut stmt = conn.prepare(
        "SELECT c.slug, c.name, c.color, c.description, c.kind,
                (SELECT COUNT(*) FROM expenses e WHERE e.category_slug = c.slug),
                (SELECT COUNT(*) FROM invoices i WHERE i.category_slug = c.slug)
         FROM categories c ORDER BY c.kind, c.sort, c.name",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Category {
            slug: r.get(0)?,
            name: r.get(1)?,
            color: r.get(2)?,
            description: r.get(3)?,
            kind: r.get(4)?,
            expense_count: r.get(5)?,
            invoice_count: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub async fn list_categories(state: &AppState) -> AppResult<Vec<Category>> {
    let conn = state.conn()?;
    categories(&conn)
}

pub fn check_kind(conn: &Connection, slug: Option<&str>, kind: &str) -> AppResult<()> {
    let Some(slug) = slug else {
        return Ok(());
    };
    let found: Option<String> = conn
        .query_row(
            "SELECT kind FROM categories WHERE slug = ?1",
            params![slug],
            |r| r.get(0),
        )
        .optional()?;
    match found.as_deref() {
        None => Err(msg(tr!(
            "Category {slug} not found",
            "Kategorie {slug} nicht gefunden"
        ))),
        Some(k) if k != kind => Err(msg(if kind == INCOME {
            tr!(
                "{slug} is an expense category",
                "{slug} ist eine Ausgaben-Kategorie"
            )
        } else {
            tr!(
                "{slug} is an income category",
                "{slug} ist eine Einnahmen-Kategorie"
            )
        })),
        Some(_) => Ok(()),
    }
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

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct CategoryInput {
    pub slug: Option<String>,
    pub name: String,
    pub color: String,
    pub description: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
}

pub fn upsert_category(conn: &Connection, input: CategoryInput) -> AppResult<String> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(msg(tr!("Name is missing", "Name fehlt")));
    }
    let kind = input.kind.as_deref().unwrap_or(EXPENSE);
    if kind != EXPENSE && kind != INCOME {
        return Err(msg(tr!(
            "The kind must be expense or income",
            "Die Art muss expense oder income sein"
        )));
    }
    let description = input.description.filter(|d| !d.trim().is_empty());
    if let Some(slug) = input.slug {
        conn.execute(
            "UPDATE categories SET name = ?2, color = ?3, description = ?4 WHERE slug = ?1",
            params![slug, name, input.color, description],
        )?;
        return Ok(slug);
    }
    let base = Some(slugify(name))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "kategorie".into());
    let mut slug = base.clone();
    let mut n = 2;
    while conn
        .query_row(
            "SELECT 1 FROM categories WHERE slug = ?1",
            params![slug],
            |_| Ok(()),
        )
        .optional()?
        .is_some()
    {
        slug = format!("{base}-{n}");
        n += 1;
    }
    conn.execute(
        "INSERT INTO categories (slug, name, color, sort, description, kind)
         VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(sort), 0) + 1 FROM categories), ?4, ?5)",
        params![slug, name, input.color, description, kind],
    )?;
    Ok(slug)
}

pub async fn save_category(state: &AppState, input: CategoryInput) -> AppResult<String> {
    let conn = state.conn()?;
    upsert_category(&conn, input)
}

pub async fn delete_category(state: &AppState, slug: String) -> AppResult<()> {
    let conn = state.conn()?;
    conn.execute("DELETE FROM categories WHERE slug = ?1", params![slug])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;

    fn input(slug: Option<&str>, name: &str, kind: Option<&str>) -> CategoryInput {
        CategoryInput {
            slug: slug.map(Into::into),
            name: name.into(),
            color: "#6C9CC4".into(),
            description: None,
            kind: kind.map(Into::into),
        }
    }

    fn kind_of(conn: &Connection, slug: &str) -> String {
        conn.query_row(
            "SELECT kind FROM categories WHERE slug = ?1",
            params![slug],
            |r| r.get(0),
        )
        .unwrap()
    }

    #[test]
    fn lists_income_categories_with_their_invoices() {
        let conn = open_in_memory().unwrap();
        conn.execute_batch(
            "INSERT INTO invoices (id, invoice_number, status, issue_date, due_date, category_slug)
               VALUES ('i1', 'R-1', 'paid', '2026-01-01', '2026-01-15', 'income-services');",
        )
        .unwrap();
        let cats = categories(&conn).unwrap();
        let services = cats.iter().find(|c| c.slug == "income-services").unwrap();
        assert_eq!(
            (services.kind.as_str(), services.invoice_count),
            ("income", 1)
        );
        let software = cats.iter().find(|c| c.slug == "software").unwrap();
        assert_eq!(
            (software.kind.as_str(), software.invoice_count),
            ("expense", 0)
        );
    }

    #[test]
    fn saves_income_categories_and_keeps_the_kind_when_editing() {
        let conn = open_in_memory().unwrap();
        let slug = upsert_category(&conn, input(None, "Workshops", Some("income"))).unwrap();
        assert_eq!(kind_of(&conn, &slug), "income");
        upsert_category(&conn, input(Some(&slug), "Workshops & talks", None)).unwrap();
        assert_eq!(kind_of(&conn, &slug), "income");
        let plain = upsert_category(&conn, input(None, "Coworking", None)).unwrap();
        assert_eq!(kind_of(&conn, &plain), "expense");
        assert!(upsert_category(&conn, input(None, "Gifts", Some("gift"))).is_err());
    }

    #[test]
    fn checks_the_kind_of_an_assigned_category() {
        let conn = open_in_memory().unwrap();
        assert!(check_kind(&conn, Some("software"), EXPENSE).is_ok());
        assert!(check_kind(&conn, None, INCOME).is_ok());
        assert!(check_kind(&conn, Some("software"), INCOME).is_err());
        assert!(check_kind(&conn, Some("income-services"), EXPENSE).is_err());
        assert!(check_kind(&conn, Some("missing"), EXPENSE).is_err());
    }
}
