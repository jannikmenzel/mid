use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use mid_core::{msg, settings, tr, AppError, AppResult, AppState};
use rusqlite::Connection;
use schemars::JsonSchema;
use serde::Serialize;

use crate::{mirror, vault};

const COMMITS: &str = "10";
const MESSAGE: &str = "commit_message";
const OWN_COMMANDS: &str = r"^filter\..*\.(clean|smudge|process)$";

#[derive(Debug, Serialize, JsonSchema)]
pub struct Git {
    pub upstream: bool,
    pub ahead: i64,
    pub behind: i64,
    pub staged: Vec<Change>,
    pub changes: Vec<Change>,
    pub commits: Vec<Commit>,
}

#[derive(Debug, Serialize, JsonSchema, PartialEq)]
pub struct Change {
    pub path: String,
    pub kind: &'static str,
}

#[derive(Debug, Serialize, JsonSchema)]
pub struct Commit {
    pub id: String,
    pub message: String,
    pub written_at: String,
}

fn search_path() -> Option<OsString> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    if !cfg!(windows) {
        dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from));
    }
    std::env::join_paths(dirs).ok()
}

fn git(root: &Path, args: &[&str]) -> AppResult<String> {
    let mut command = Command::new("git");
    command
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.quotepath=false",
            "--literal-pathspecs",
            "-C",
        ])
        .arg(root)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_CEILING_DIRECTORIES", root.parent().unwrap_or(root))
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null());
    if let Some(path) = search_path() {
        command.env("PATH", path);
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    let done = command
        .output()
        .map_err(|_| msg(tr!("Git is not installed", "Git ist nicht installiert")))?;
    if done.status.success() {
        return Ok(String::from_utf8_lossy(&done.stdout).into_owned());
    }
    let said = [&done.stderr, &done.stdout]
        .map(|text| String::from_utf8_lossy(text).trim().to_string())
        .into_iter()
        .find(|text| !text.is_empty())
        .unwrap_or_else(|| "git".into());
    Err(msg(said))
}

fn repository(state: &AppState) -> AppResult<Option<PathBuf>> {
    let conn = state.conn()?;
    if mid_core::settings::get(&conn, vault::KEY)?.is_none() {
        return Ok(None);
    }
    let root = vault::root(&conn)?;
    Ok(root.join(".git").exists().then_some(root))
}

fn needed(state: &AppState) -> AppResult<PathBuf> {
    repository(state)?.ok_or_else(|| {
        msg(tr!(
            "This folder is not a Git repository",
            "Dieser Ordner ist kein Git-Repository"
        ))
    })
}

fn is_trusted(root: &Path) -> bool {
    git(
        root,
        &[
            "config",
            "--show-scope",
            "--name-only",
            "--get-regexp",
            OWN_COMMANDS,
        ],
    )
    .map_or(true, |found| {
        !found
            .lines()
            .any(|line| line.starts_with("local") || line.starts_with("worktree"))
    })
}

fn checked(root: &Path) -> AppResult<()> {
    if is_trusted(root) {
        return Ok(());
    }
    Err(msg(tr!(
        "The Git settings of this folder run their own programs. Midmark leaves it alone.",
        "Die Git-Einstellungen dieses Ordners starten eigene Programme. Midmark lässt ihn in Ruhe."
    )))
}

fn collision() -> AppError {
    msg(tr!(
        "The same lines were changed here and elsewhere. Merge them with Git, nothing was changed.",
        "Dieselben Zeilen wurden hier und woanders geändert. Führe sie mit Git zusammen, geändert wurde nichts."
    ))
}

fn kind_of(mark: char) -> &'static str {
    match mark {
        'A' => "added",
        'D' => "deleted",
        _ => "changed",
    }
}

fn read_status(text: &str) -> Git {
    let mut found = Git {
        upstream: false,
        ahead: 0,
        behind: 0,
        staged: Vec::new(),
        changes: Vec::new(),
        commits: Vec::new(),
    };
    for entry in text.split('\0') {
        let (head, rest) = entry.split_once(' ').unwrap_or((entry, ""));
        let mut add = |mark: char, path: &str| {
            let kind = match mark {
                '.' => return,
                '?' => "untracked",
                'u' => "conflict",
                mark => kind_of(mark),
            };
            found.changes.push(Change {
                path: path.to_string(),
                kind,
            });
        };
        match head {
            "#" => {
                if let Some(counts) = rest.strip_prefix("branch.ab ") {
                    found.upstream = true;
                    let mut counts = counts.split(' ').map(|n| n[1..].parse().unwrap_or(0));
                    found.ahead = counts.next().unwrap_or(0);
                    found.behind = counts.next().unwrap_or(0);
                }
            }
            "?" => add('?', rest),
            "u" => rest
                .splitn(10, ' ')
                .nth(9)
                .into_iter()
                .for_each(|path| add('u', path)),
            "1" => {
                let mut marks = rest.chars();
                let (index, tree) = (marks.next().unwrap_or('.'), marks.next().unwrap_or('.'));
                if let Some(path) = rest.splitn(8, ' ').nth(7) {
                    add(tree, path);
                    if index != '.' {
                        found.staged.push(Change {
                            path: path.to_string(),
                            kind: kind_of(index),
                        });
                    }
                }
            }
            _ => {}
        }
    }
    found
}

fn status(root: &Path) -> AppResult<Git> {
    checked(root)?;
    let text = git(
        root,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "-z",
            "--untracked-files=all",
            "--no-renames",
            "--ignore-submodules=all",
        ],
    )?;
    let mut found = read_status(&text);
    found.commits = git(
        root,
        &["log", "-n", COMMITS, "-z", "--format=%H%x1f%cI%x1f%s"],
    )
    .unwrap_or_default()
    .split('\0')
    .filter_map(|line| {
        let mut parts = line.splitn(3, '\u{1f}');
        Some(Commit {
            id: parts.next().filter(|id| !id.is_empty())?.to_string(),
            written_at: parts.next()?.to_string(),
            message: parts.next()?.to_string(),
        })
    })
    .collect();
    Ok(found)
}

fn on_paths(root: &Path, args: &[&str], paths: &[String]) -> AppResult<()> {
    let mut args = args.to_vec();
    args.push("--");
    args.extend(paths.iter().map(String::as_str));
    git(root, &args).map(|_| ())
}

fn commit(root: &Path, message: &str, all: bool) -> AppResult<()> {
    let found = status(root)?;
    if found.changes.iter().any(|c| c.kind == "conflict") {
        return Err(collision());
    }
    if all || found.staged.is_empty() {
        git(root, &["add", "--all"])?;
    }
    git(root, &["commit", "--quiet", "-m", message]).map(|_| ())
}

fn pull(root: &Path) -> AppResult<()> {
    checked(root)?;
    let merging = || git(root, &["rev-parse", "--quiet", "--verify", "MERGE_HEAD"]).is_ok();
    if merging() {
        return Err(collision());
    }
    let Err(error) = git(root, &["pull", "--quiet", "--no-rebase", "--no-edit"]) else {
        return Ok(());
    };
    if !merging() {
        return Err(error);
    }
    git(root, &["merge", "--abort"])?;
    Err(collision())
}

fn push(root: &Path) -> AppResult<()> {
    git(root, &["push", "--quiet"]).map(|_| ())
}

fn take_back(root: &Path, path: &str) -> AppResult<()> {
    let found = status(root)?;
    match found.changes.iter().find(|change| change.path == path) {
        Some(change) if change.kind == "untracked" => vault::discard(&vault::target(root, path)?),
        Some(change) if change.kind != "conflict" => {
            on_paths(root, &["restore", "--worktree"], &[path.to_string()])
        }
        _ => Ok(()),
    }
}

fn message_of(message: &str) -> AppResult<&str> {
    match message.trim() {
        "" => Err(msg(tr!("A message is missing", "Es fehlt eine Nachricht"))),
        message => Ok(message),
    }
}

pub fn get_commit_message(conn: &Connection) -> AppResult<String> {
    Ok(settings::get(conn, MESSAGE)?.unwrap_or_default())
}

pub fn save_commit_message(conn: &Connection, message: String) -> AppResult<()> {
    settings::set(conn, MESSAGE, message.trim())
}

pub async fn git_status(state: &AppState) -> AppResult<Option<Git>> {
    repository(state)?.map(|root| status(&root)).transpose()
}

pub async fn git_stage(state: &AppState, paths: Vec<String>) -> AppResult<()> {
    let root = needed(state)?;
    checked(&root)?;
    match paths.is_empty() {
        true => git(&root, &["add", "--all"]).map(|_| ()),
        false => on_paths(&root, &["add", "--all"], &paths),
    }
}

pub async fn git_unstage(state: &AppState, paths: Vec<String>) -> AppResult<()> {
    let root = needed(state)?;
    checked(&root)?;
    on_paths(&root, &["reset", "--quiet"], &paths)
}

pub async fn git_discard(state: &AppState, path: String) -> AppResult<()> {
    let root = needed(state)?;
    mirror::refresh(&*state.conn()?)?;
    take_back(&root, &path)
}

pub async fn git_commit(state: &AppState, message: String) -> AppResult<()> {
    commit(&needed(state)?, message_of(&message)?, false)
}

pub async fn git_pull(state: &AppState) -> AppResult<()> {
    pull(&needed(state)?)
}

pub async fn git_push(state: &AppState) -> AppResult<()> {
    push(&needed(state)?)
}

pub async fn git_sync(state: &AppState, message: String) -> AppResult<()> {
    let root = needed(state)?;
    let found = status(&root)?;
    if !found.staged.is_empty() || !found.changes.is_empty() {
        commit(&root, message_of(&message)?, true)?;
    }
    pull(&root)?;
    push(&root)
}

pub async fn git_diff(state: &AppState, path: String, staged: bool) -> AppResult<String> {
    let root = needed(state)?;
    checked(&root)?;
    let mut args = vec!["diff", "--no-color", "--no-ext-diff", "--no-textconv"];
    if staged {
        args.push("--cached");
    }
    args.extend(["--", &path]);
    git(&root, &args)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::Folder;

    fn both(root: &Path) -> AppResult<()> {
        pull(root)?;
        push(root)
    }

    fn own(root: &Path) {
        for (key, value) in [
            ("user.name", "Test"),
            ("user.email", "test@example.com"),
            ("commit.gpgsign", "false"),
            ("core.autocrlf", "false"),
        ] {
            git(root, &["config", key, value]).unwrap();
        }
    }

    fn pair() -> (Folder, Folder, Folder) {
        crate::init();
        let (server, mac, pc) = (Folder::new(), Folder::new(), Folder::new());
        let address = server.0.to_str().unwrap();
        git(&server.0, &["init", "--quiet", "--bare", "-b", "main"]).unwrap();
        for folder in [&mac, &pc] {
            git(&folder.0, &["init", "--quiet", "-b", "main"]).unwrap();
            git(&folder.0, &["remote", "add", "origin", address]).unwrap();
            own(&folder.0);
        }
        mac.put("a.md", "one\n");
        commit(&mac.0, "first", false).unwrap();
        git(&mac.0, &["push", "--quiet", "-u", "origin", "main"]).unwrap();
        git(&pc.0, &["pull", "--quiet", "origin", "main"]).unwrap();
        git(&pc.0, &["branch", "--quiet", "-u", "origin/main"]).unwrap();
        (server, mac, pc)
    }

    #[test]
    fn changes_are_listed_and_committed() {
        let (_server, mac, _) = pair();
        mac.put("a.md", "two\n");
        mac.put("Neu/Ä b.md", "x");
        let found = status(&mac.0).unwrap();
        assert_eq!(
            found.changes,
            [
                Change {
                    path: "a.md".into(),
                    kind: "changed"
                },
                Change {
                    path: "Neu/Ä b.md".into(),
                    kind: "untracked"
                }
            ]
        );
        commit(&mac.0, "--second", false).unwrap();
        std::fs::remove_file(mac.0.join("a.md")).unwrap();
        let found = status(&mac.0).unwrap();
        assert_eq!((found.ahead, found.behind), (1, 0));
        assert_eq!(found.commits[0].message, "--second");
        assert_eq!(found.changes[0].kind, "deleted");
    }

    #[test]
    fn two_devices_exchange_their_commits() {
        let (_server, mac, pc) = pair();
        mac.put("b.md", "mac");
        commit(&mac.0, "mac", false).unwrap();
        both(&mac.0).unwrap();
        pc.put("c.md", "pc");
        commit(&pc.0, "pc", false).unwrap();
        both(&pc.0).unwrap();
        both(&mac.0).unwrap();
        assert_eq!(pc.text("b.md").unwrap(), "mac");
        assert_eq!(mac.text("c.md").unwrap(), "pc");
        assert_eq!(status(&mac.0).unwrap().ahead, 0);
    }

    #[test]
    fn a_collision_leaves_the_notes_as_they_were() {
        let (_server, mac, pc) = pair();
        mac.put("a.md", "mac\n");
        commit(&mac.0, "mac", false).unwrap();
        both(&mac.0).unwrap();
        pc.put("a.md", "pc\n");
        commit(&pc.0, "pc", false).unwrap();
        assert!(both(&pc.0).is_err());
        assert_eq!(pc.text("a.md").unwrap(), "pc\n");
        assert!(status(&pc.0).unwrap().changes.is_empty());
    }

    #[test]
    fn a_folder_cannot_bring_its_own_programs() {
        let (_server, mac, _) = pair();
        git(&mac.0, &["config", "filter.x.clean", "touch ran"]).unwrap();
        mac.put(".gitattributes", "* filter=x");
        mac.put("a.md", "two\n");
        assert!(status(&mac.0).is_err());
        assert!(mac.text("ran").is_none());
    }

    #[test]
    fn only_staged_files_are_committed() {
        let (_server, mac, _) = pair();
        mac.put("a.md", "two\n");
        mac.put("b.md", "b");
        on_paths(&mac.0, &["add", "--all"], &["b.md".into()]).unwrap();
        let found = status(&mac.0).unwrap();
        assert_eq!(found.staged[0].path, "b.md");
        assert_eq!(found.changes[0].path, "a.md");
        commit(&mac.0, "only b", false).unwrap();
        let found = status(&mac.0).unwrap();
        assert!(found.staged.is_empty());
        assert_eq!(found.changes.len(), 1);
    }

    #[test]
    fn what_is_taken_back_stays_in_the_history() {
        let (_server, mac, _) = pair();
        mac.put("a.md", "two\n");
        mac.put("new.md", "new");
        let conn = mac.open();
        take_back(&mac.0, "a.md").unwrap();
        take_back(&mac.0, "new.md").unwrap();
        mirror::refresh(&conn).unwrap();
        assert_eq!(mac.text("a.md").unwrap(), "one\n");
        assert!(mac.text("new.md").is_none());
        let kept = crate::notes::list_versions(&conn, "a.md".into()).unwrap();
        assert!(kept.iter().any(|version| version.text == "two\n"));
    }
}
