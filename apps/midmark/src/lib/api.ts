import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";

export interface Vault {
  path: string;
  name: string;
  notes: string[];
  files: string[];
  folders: string[];
}

export interface Note {
  text: string;
  version: string;
  modified: string;
}

export interface Saved {
  saved: boolean;
  version: string;
  text: string | null;
}

export interface Version {
  id: number;
  text: string;
  origin: "this_device" | "other_device" | "other_app" | "assistant";
  written_at: string;
}

export interface Hit {
  path: string;
  snippet: string;
}

export interface Change {
  path: string;
  kind: "added" | "untracked" | "changed" | "deleted" | "conflict";
}

export interface Git {
  upstream: boolean;
  ahead: number;
  behind: number;
  staged: Change[];
  changes: Change[];
  commits: { id: string; message: string; written_at: string }[];
}

export interface Tag {
  name: string;
  notes: number;
}

export interface Folders {
  notes: string;
  media: string;
  templates: string;
}

export interface FolderTag {
  tag: string;
  folder: string;
}

export interface Tagged {
  tags: string[];
  to: string | null;
}

export interface Stray {
  from: string;
  to: string;
}

export interface TemplateTitle {
  template: string;
  title: string;
}

export interface Formulas {
  on: boolean;
  shortcuts: string;
}

export interface Refresh {
  revision: string;
  missing: number;
}

export const api = {
  getVault: () => invoke<Vault | null>("get_vault"),
  openVault: (path: string) => invoke<Vault>("open_vault", { path }),
  refreshVault: () => invoke<Refresh>("refresh_vault"),
  acceptMissing: () => invoke<Refresh>("accept_missing"),
  getFolders: () => invoke<Folders>("get_folders"),
  saveFolders: (folders: Folders) => invoke<Folders>("save_folders", { folders }),
  getFolderTags: () => invoke<FolderTag[]>("get_folder_tags"),
  saveFolderTags: (rules: FolderTag[]) => invoke<FolderTag[]>("save_folder_tags", { rules }),
  sortNote: (path: string, text: string, known: string[]) => invoke<Tagged>("sort_note", { path, text, known }),
  strayNotes: () => invoke<Stray[]>("stray_notes"),
  getTemplateTitles: () => invoke<TemplateTitle[]>("get_template_titles"),
  saveTemplateTitle: (template: string, title: string) => invoke<TemplateTitle[]>("save_template_title", { template, title }),
  getFormulas: () => invoke<Formulas>("get_formulas"),
  saveFormulas: (formulas: Formulas) => invoke<Formulas>("save_formulas", { formulas }),
  readNote: (path: string) => invoke<Note>("read_note", { path }),
  saveNote: (path: string, text: string, base: string) => invoke<Saved>("save_note", { path, text, base }),
  createNote: (title: string, folder: string | null, text: string | null = null) => invoke<string>("create_note", { title, folder, text }),
  duplicateNote: (path: string) => invoke<string>("duplicate_note", { path }),
  createFolder: (path: string) => invoke<string>("create_folder", { path }),
  movePath: (from: string, to: string) => invoke<string>("move_path", { from, to }),
  trashPath: (path: string) => invoke<void>("trash_path", { path }),
  gitStatus: () => invoke<Git | null>("git_status"),
  gitStage: (paths: string[]) => invoke<void>("git_stage", { paths }),
  gitUnstage: (paths: string[]) => invoke<void>("git_unstage", { paths }),
  gitDiscard: (path: string) => invoke<void>("git_discard", { path }),
  gitCommit: (message: string) => invoke<void>("git_commit", { message }),
  gitPull: () => invoke<void>("git_pull"),
  gitPush: () => invoke<void>("git_push"),
  gitSync: (message: string) => invoke<void>("git_sync", { message }),
  gitDiff: (path: string, staged: boolean) => invoke<string>("git_diff", { path, staged }),
  searchNotes: (query: string) => invoke<Hit[]>("search_notes", { query }),
  backlinks: (path: string) => invoke<Hit[]>("backlinks", { path }),
  listTags: () => invoke<Tag[]>("list_tags"),
  notesWithTag: (tag: string) => invoke<string[]>("notes_with_tag", { tag }),
  listVersions: (path: string) => invoke<Version[]>("list_versions", { path }),
  keepVersion: (path: string, text: string) => invoke<void>("keep_version", { path, text }),
  readFile: (path: string) => invoke<ArrayBuffer>("read_file", { path }),
  addFile: async (file: File) => invoke<string>("add_file", new Uint8Array(await file.arrayBuffer()), { headers: { "x-name": encodeURIComponent(file.name) } }),
  openFile: (path: string) => invoke<void>("open_file", { path }),
  revealFile: (path: string) => invoke<void>("reveal_file", { path }),
  openLink: (url: string) => invoke<void>("open_link", { url }),
  pickFolder: () => openDialog({ directory: true }),
};
