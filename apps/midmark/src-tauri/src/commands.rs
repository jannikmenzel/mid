use mid_core::settings::{CoreSettings, McpAccess};

use crate::folders::{FolderTag, Folders, Stray, Tagged, TemplateTitle};
use crate::formulas::Formulas;
use crate::git::Git;
use crate::mirror::Refresh;
use crate::notes::{Note, Saved, Vault, Version};
use crate::search::{Hit, Tag};

mid_core::commands! {
    read settings::get_settings() -> CoreSettings, "Returns the app settings: language, update checks and whether onboarding is done.";
    app settings::save_settings(settings: CoreSettings) -> CoreSettings, "Saves the app settings.";
    app settings::get_mcp_access() -> McpAccess, "Returns the MCP access settings.";
    app settings::save_mcp_access(access: McpAccess) -> McpAccess, "Saves the MCP access settings.";

    read folders::get_folders() -> Folders, "Returns the folders for new notes, for media and for templates. Empty means the top folder.";
    app folders::save_folders(folders: Folders) -> Folders, "Saves the folders.";

    read folders::get_folder_tags() -> Vec<FolderTag>, "Lists which tag belongs to which folder. In the app a note that gets the tag moves there.";
    app folders::save_folder_tags(rules: Vec<FolderTag>) -> Vec<FolderTag>, "Saves which tag belongs to which folder.";
    app folders::sort_note(path: String, text: String, known: Vec<String>) -> Tagged, "Returns the tags of a text and where a new one sends the note.";
    read folders::stray_notes() -> Vec<Stray>, "Lists the notes outside of the folder their tag belongs to, with the path they would get.";
    read folders::get_template_titles() -> Vec<TemplateTitle>, "Lists the titles that new notes from a template get.";
    app folders::save_template_title(template: String, title: String) -> Vec<TemplateTitle>, "Saves the title for new notes from a template.";
    app formulas::get_formulas() -> Formulas, "Returns the settings for typing formulas.";
    app formulas::save_formulas(formulas: Formulas) -> Formulas, "Saves the settings for typing formulas.";

    app notes::get_vault() -> Option<Vault>, "Returns the open folder with its notes, files and folders.";
    #[state] app notes::open_vault(path: String) -> Option<Vault>, "Opens a folder.";
    app notes::refresh_vault() -> Refresh, "Takes in what changed in the folder.";
    app notes::accept_missing() -> Refresh, "Takes missing files for deleted.";

    read notes::list_notes() -> Vec<String>, "Lists the paths of all notes.";
    read notes::read_note(path: String) -> Note, "Returns the Markdown text of a note and its version, which save_note needs as base.";
    read search::search_notes(query: String) -> Vec<Hit>, "Searches titles and texts of all notes, at most 40 hits. tag:name and path:folder narrow it down.";
    read search::backlinks(path: String) -> Vec<Hit>, "Lists the notes that link to a note, with the line of the link.";
    read search::list_tags() -> Vec<Tag>, "Lists all tags with the number of notes.";
    read search::notes_with_tag(tag: String) -> Vec<String>, "Lists the notes with a tag or a tag below it.";
    read notes::list_versions(path: String) -> Vec<Version>, "Lists earlier texts of a note, newest first.";
    app notes::keep_version(path: String, text: String) -> (), "Adds a text to the history of a note.";

    add notes::create_note(title: String, folder: Option<String>, text: Option<String>) -> String, "Creates a note and returns its path. The title is the file name. Without a folder it goes to the one for new notes. Fails if the note exists.";
    add notes::duplicate_note(path: String) -> String, "Copies a note and returns the path of the copy.";
    add notes::create_folder(path: String) -> String, "Creates a folder.";
    add notes::append_note(path: String, text: String) -> Saved, "Adds Markdown to the end of a note.";
    write notes::save_note(path: String, text: String, base: String) -> Saved, "Replaces the whole text of a note. base is the version from read_note. If the note changed since then, nothing is saved and the current text is returned.";
    write notes::move_path(from: String, to: String) -> String, "Renames or moves a note, file or folder. Both are full paths within the vault. Links to it are updated.";
    delete notes::trash_path(path: String) -> (), "Moves a note, file or folder to the trash of the system.";

    #[state] app git::git_status() -> Option<Git>, "Returns changes and the last commits if the folder is a Git repository.";
    #[state] app git::git_stage(paths: Vec<String>) -> (), "Stages files, without paths all of them.";
    #[state] app git::git_unstage(paths: Vec<String>) -> (), "Takes files out of the next commit, without paths all of them.";
    #[state] app git::git_discard(path: String) -> (), "Takes the changes of a file back. A new file goes to the trash.";
    #[state] app git::git_commit(message: String) -> (), "Commits what is staged, or everything if nothing is.";
    #[state] app git::git_pull() -> (), "Pulls.";
    #[state] app git::git_push() -> (), "Pushes.";
    #[state] app git::git_sync(message: String) -> (), "Commits everything, pulls and pushes.";
    #[state] app git::git_diff(path: String, staged: bool) -> String, "Returns the changes of a file.";

    @extra {
        crate::files::read_file,
        crate::files::add_file,
        crate::files::open_file,
        crate::files::reveal_file,
        crate::files::open_link,
        mid_core::leave::leave,
    }
}

#[cfg(test)]
mod tests {
    use mid_core::AppState;
    use serde_json::{json, Value};

    fn state() -> AppState {
        crate::init();
        AppState::new(
            mid_core::db::open_in_memory().unwrap(),
            std::env::temp_dir(),
        )
    }

    fn rpc(state: &AppState, method: &str, params: Value) -> Value {
        let request = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
        mid_core::mcp::handle(state, &request).unwrap()["result"].clone()
    }

    #[test]
    fn the_mcp_server_offers_the_settings() {
        let s = state();
        let init = rpc(&s, "initialize", json!({}));
        assert_eq!(init["serverInfo"]["name"], "midmark");
        let names: Vec<String> = rpc(&s, "tools/list", json!({}))["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap().to_string())
            .collect();
        assert!(names.contains(&"read_note".to_string()));
        assert!(!names.contains(&"open_vault".to_string()));
    }
}
