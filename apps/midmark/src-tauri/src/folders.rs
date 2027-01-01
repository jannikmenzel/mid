use std::path::Path;

use mid_core::{settings, AppResult};
use rusqlite::Connection;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::links;
use crate::vault::{self, fold, folder_of, join, name_of};

pub const NOTES: &str = "folder_notes";
pub const MEDIA: &str = "folder_media";
pub const TEMPLATES: &str = "folder_templates";
pub const TAGS: &str = "folder_tags";
pub const TITLES: &str = "template_titles";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Folders {
    pub notes: String,
    pub media: String,
    pub templates: String,
}

pub fn get(conn: &Connection, key: &str) -> AppResult<String> {
    Ok(settings::get(conn, key)?.unwrap_or_default())
}

pub fn get_folders(conn: &Connection) -> AppResult<Folders> {
    Ok(Folders {
        notes: get(conn, NOTES)?,
        media: get(conn, MEDIA)?,
        templates: get(conn, TEMPLATES)?,
    })
}

pub fn save_folders(conn: &Connection, folders: Folders) -> AppResult<Folders> {
    let root = vault::root(conn)?;
    for (key, folder) in [
        (NOTES, folders.notes),
        (MEDIA, folders.media),
        (TEMPLATES, folders.templates),
    ] {
        if !folder.is_empty() {
            vault::target(&root, &folder)?;
        }
        settings::set(conn, key, &folder)?;
    }
    get_folders(conn)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct FolderTag {
    pub tag: String,
    pub folder: String,
}

#[derive(Debug, PartialEq, Serialize, JsonSchema)]
pub struct Tagged {
    pub tags: Vec<String>,
    pub to: Option<String>,
}

#[derive(Debug, PartialEq, Serialize, JsonSchema)]
pub struct Stray {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TemplateTitle {
    pub template: String,
    pub title: String,
}

fn within(path: &str, top: &str) -> bool {
    let (path, top) = (fold(path), fold(top));
    path == top || path.starts_with(&format!("{top}/"))
}

fn from_obsidian(root: &Path) -> Option<Vec<FolderTag>> {
    let file = root.join(".obsidian/plugins/auto-note-mover/data.json");
    let value: Value = serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()?;
    let rules = value["folder_tag_pattern"].as_array()?.iter();
    Some(
        rules
            .filter_map(|rule| {
                Some(FolderTag {
                    tag: clean_tag(rule["tag"].as_str()?),
                    folder: rule["folder"].as_str()?.trim_matches('/').to_string(),
                })
            })
            .filter(|rule| !rule.tag.is_empty() && vault::is_plain(&rule.folder))
            .collect(),
    )
}

fn clean_tag(tag: &str) -> String {
    tag.trim().trim_matches(['#', '/']).to_string()
}

pub fn get_folder_tags(conn: &Connection) -> AppResult<Vec<FolderTag>> {
    let stored = get(conn, TAGS)?;
    if !stored.is_empty() {
        return Ok(serde_json::from_str(&stored).unwrap_or_default());
    }
    Ok(match settings::get(conn, vault::KEY)? {
        Some(root) => from_obsidian(Path::new(&root)).unwrap_or_default(),
        None => Vec::new(),
    })
}

pub fn save_folder_tags(conn: &Connection, rules: Vec<FolderTag>) -> AppResult<Vec<FolderTag>> {
    let root = vault::root(conn)?;
    let mut kept = Vec::new();
    for rule in rules {
        let tag = clean_tag(&rule.tag);
        if tag.is_empty() || rule.folder.is_empty() {
            continue;
        }
        vault::target(&root, &rule.folder)?;
        kept.push(FolderTag {
            tag,
            folder: rule.folder,
        });
    }
    store(conn, &kept)?;
    Ok(kept)
}

fn store(conn: &Connection, rules: &[FolderTag]) -> AppResult<()> {
    settings::set(conn, TAGS, &serde_json::to_string(rules)?)
}

pub fn follow(conn: &Connection, from: &str, to: &str) -> AppResult<()> {
    for key in [NOTES, MEDIA, TEMPLATES] {
        if let Some(next) = links::moved_path(&get(conn, key)?, from, to) {
            settings::set(conn, key, &next)?;
        }
    }
    let rules = get_folder_tags(conn)?;
    let next: Vec<FolderTag> = rules
        .iter()
        .map(|rule| FolderTag {
            tag: rule.tag.clone(),
            folder: links::moved_path(&rule.folder, from, to)
                .unwrap_or_else(|| rule.folder.clone()),
        })
        .collect();
    if next != rules {
        store(conn, &next)?;
    }
    let mut titles = get_template_titles(conn)?;
    for entry in &mut titles {
        if let Some(next) = links::moved_path(&entry.template, from, to) {
            entry.template = next;
        }
    }
    settings::set(conn, TITLES, &serde_json::to_string(&titles)?)?;
    Ok(())
}

struct Sorter {
    rules: Vec<FolderTag>,
    templates: String,
}

impl Sorter {
    fn new(conn: &Connection) -> AppResult<Self> {
        let root = vault::root(conn)?;
        let mut rules = get_folder_tags(conn)?;
        rules.retain(|rule| root.join(&rule.folder).is_dir());
        Ok(Self {
            rules,
            templates: get(conn, TEMPLATES)?,
        })
    }

    fn rule(&self, tags: &[String]) -> Option<&FolderTag> {
        self.rules
            .iter()
            .find(|rule| tags.iter().any(|tag| within(tag, &rule.tag)))
    }

    fn target(&self, path: &str, rule: &FolderTag) -> Option<String> {
        let template = !self.templates.is_empty() && within(path, &self.templates);
        let there = within(folder_of(path), &rule.folder);
        (!template && !there).then(|| join(&rule.folder, name_of(path)))
    }
}

pub fn sort_note(
    conn: &Connection,
    path: String,
    text: String,
    known: Vec<String>,
) -> AppResult<Tagged> {
    let tags = links::tags(&text);
    let sorter = Sorter::new(conn)?;
    vault::target(&vault::root(conn)?, &path)?;
    let to = sorter
        .rule(&tags)
        .filter(|rule| !known.iter().any(|tag| within(tag, &rule.tag)))
        .and_then(|rule| sorter.target(&path, rule));
    Ok(Tagged { tags, to })
}

pub fn stray_notes(conn: &Connection) -> AppResult<Vec<Stray>> {
    let sorter = Sorter::new(conn)?;
    let rows: Vec<(String, String)> = conn
        .prepare("SELECT path, text FROM notes WHERE deleted = 0 ORDER BY path")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(rows
        .into_iter()
        .filter_map(|(from, text)| {
            let to = sorter.target(&from, sorter.rule(&links::tags(&text))?)?;
            Some(Stray { from, to })
        })
        .collect())
}

pub fn get_template_titles(conn: &Connection) -> AppResult<Vec<TemplateTitle>> {
    Ok(serde_json::from_str(&get(conn, TITLES)?).unwrap_or_default())
}

pub fn save_template_title(
    conn: &Connection,
    template: String,
    title: String,
) -> AppResult<Vec<TemplateTitle>> {
    let mut titles = get_template_titles(conn)?;
    titles.retain(|entry| entry.template != template);
    let title = title.trim().to_string();
    if !title.is_empty() {
        titles.push(TemplateTitle { template, title });
    }
    settings::set(conn, TITLES, &serde_json::to_string(&titles)?)?;
    Ok(titles)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notes::move_path;
    use crate::testing::Folder;

    fn rule(tag: &str, folder: &str) -> FolderTag {
        FolderTag {
            tag: tag.into(),
            folder: folder.into(),
        }
    }

    fn opened() -> (Folder, Connection) {
        let folder = Folder::new();
        for path in ["Talks/x.md", "Work/Deep/y.md", "Forms/z.md"] {
            folder.put(path, "");
        }
        let conn = folder.open();
        save_folder_tags(
            &conn,
            vec![
                rule("#Talk", "Talks"),
                rule("work", "Work"),
                rule("gone", "Gone"),
            ],
        )
        .unwrap();
        settings::set(&conn, TEMPLATES, "Forms").unwrap();
        (folder, conn)
    }

    fn sorted(conn: &Connection, path: &str, text: &str, known: &[&str]) -> Option<String> {
        let known = known.iter().map(|tag| tag.to_string()).collect();
        sort_note(conn, path.into(), text.into(), known).unwrap().to
    }

    #[test]
    fn a_new_tag_names_the_folder() {
        let (folder, conn) = opened();
        folder.put("a.md", "");
        let to = |text, known: &[&str]| sorted(&conn, "a.md", text, known);
        assert_eq!(to("#talk", &[]).as_deref(), Some("Talks/a.md"));
        assert_eq!(to("#Work/plan", &[]).as_deref(), Some("Work/a.md"));
        assert_eq!(to("#work #talk", &[]).as_deref(), Some("Talks/a.md"));
        assert_eq!(to("#work #talk", &["Talk"]), None);
        assert_eq!(to("#workshop", &[]), None);
        assert_eq!(to("`#talk`", &[]), None);
        assert_eq!(to("#gone", &[]), None);
    }

    #[test]
    fn notes_below_the_folder_and_templates_stay() {
        let (_folder, conn) = opened();
        assert_eq!(sorted(&conn, "Work/Deep/y.md", "#work", &[]), None);
        assert_eq!(sorted(&conn, "Forms/z.md", "#work", &[]), None);
        assert!(sort_note(&conn, "../a.md".into(), "#work".into(), vec![]).is_err());
    }

    #[test]
    fn stray_notes_are_listed_with_their_folder() {
        let (folder, conn) = opened();
        folder.put("a.md", "#talk");
        folder.put("Work/b.md", "#work");
        folder.put("Forms/c.md", "#work");
        crate::mirror::refresh(&conn).unwrap();
        let strays = stray_notes(&conn).unwrap();
        let expected = Stray {
            from: "a.md".into(),
            to: "Talks/a.md".into(),
        };
        assert_eq!(strays, [expected]);
    }

    #[test]
    fn a_template_keeps_its_title_when_it_is_renamed() {
        let (_folder, conn) = opened();
        save_template_title(&conn, "Forms/z.md".into(), " {{date}} ".into()).unwrap();
        move_path(&conn, "Forms".into(), "Papers".into()).unwrap();
        let titles = get_template_titles(&conn).unwrap();
        assert_eq!(
            (&*titles[0].template, &*titles[0].title),
            ("Papers/z.md", "{{date}}")
        );
        let cleared = save_template_title(&conn, "Papers/z.md".into(), String::new()).unwrap();
        assert!(cleared.is_empty());
    }

    #[test]
    fn rules_and_folders_follow_a_renamed_folder() {
        let (_folder, conn) = opened();
        move_path(&conn, "Work".into(), "Job".into()).unwrap();
        move_path(&conn, "Forms".into(), "Job/Forms".into()).unwrap();
        assert_eq!(get_folder_tags(&conn).unwrap()[1], rule("work", "Job"));
        assert_eq!(get(&conn, TEMPLATES).unwrap(), "Job/Forms");
    }

    #[test]
    fn the_rules_of_obsidian_count_until_own_ones_are_saved() {
        let folder = Folder::new();
        folder.put("Talks/x.md", "");
        folder.put(
            ".obsidian/plugins/auto-note-mover/data.json",
            r##"{"folder_tag_pattern":[{"folder":"Talks","tag":"#Talk"},{"folder":"Talks","tag":""},{"folder":"../out","tag":"#out"}]}"##,
        );
        let conn = folder.open();
        assert_eq!(get_folder_tags(&conn).unwrap(), [rule("Talk", "Talks")]);
        save_folder_tags(&conn, vec![]).unwrap();
        assert_eq!(get_folder_tags(&conn).unwrap(), []);
        assert!(save_folder_tags(&conn, vec![rule("a", "../out")]).is_err());
    }
}
