import type { Folders, FolderTag, Formulas, Git, TemplateTitle, Version } from "./lib/api";

const hash = (text: string) => `v${[...text].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7)}`;

export function createBackend(notes: Record<string, string> = {}) {
  const files = new Map(Object.entries(notes));
  const calls: { command: string; args: Record<string, unknown> }[] = [];
  const versions: Version[] = [];
  let folders: Folders = { notes: "", media: "", templates: "Templates" };
  let rules: FolderTag[] = [];
  let titles: TemplateTitle[] = [];
  let formulas: Formulas = { on: true, shortcuts: "" };
  const wanted = (path: string, text: string, known: string[] = []) => {
    const tags = [...text.matchAll(/#(\w+)/g)].map(([, tag]) => tag);
    const rule = rules.find(({ tag }) => tags.includes(tag));
    return { tags, to: rule && !known.includes(rule.tag) && !path.startsWith(`${rule.folder}/`) ? `${rule.folder}/${path.split("/").pop()}` : null };
  };
  let settings = { language: "en", onboarded: true, check_updates: false };
  let open = true;
  let missing = 0;
  let pin = false;
  let git: Git | null = null;
  const made: string[] = [];
  const parents = (path: string) => path.split("/").slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join("/"));
  const vault = () => {
    const paths = [...files.keys()];
    return open ? { path: "/notes", name: "notes", notes: paths.filter((path) => path.endsWith(".md")), files: paths.filter((path) => !path.endsWith(".md")), folders: [...new Set([...paths.flatMap(parents), ...made])] } : null;
  };
  const need = (path: string) => {
    const text = files.get(path);
    if (text === undefined) throw new Error(`no ${path}`);
    return text;
  };
  const commands: Record<string, (args: never) => unknown> = {
    get_settings: () => settings,
    save_settings: ({ settings: next }: { settings: typeof settings }) => (settings = next),
    pin_enabled: () => pin,
    biometrics_status: () => null,
    sync_settings: () => ({ url: "", user: "", has_password: false, configured: false, has_passphrase: false, synced_at: null }),
    get_vault: vault,
    open_vault: () => ((open = true), vault()),
    refresh_vault: () => ({ revision: hash([...files].join()), missing }),
    accept_missing: () => ((missing = 0), { revision: hash([...files].join()), missing }),
    get_folders: () => folders,
    save_folders: ({ folders: next }: { folders: Folders }) => (folders = next),
    get_folder_tags: () => rules,
    save_folder_tags: ({ rules: next }: { rules: FolderTag[] }) => (rules = next),
    sort_note: ({ path, text, known }: { path: string; text: string; known: string[] }) => wanted(path, text, known),
    stray_notes: () => [...files].map(([from, text]) => ({ from, to: wanted(from, text).to })).filter(({ to }) => to),
    get_template_titles: () => titles,
    save_template_title: ({ template, title }: TemplateTitle) => (titles = [...titles.filter((entry) => entry.template !== template), ...(title ? [{ template, title }] : [])]),
    get_formulas: () => formulas,
    save_formulas: ({ formulas: next }: { formulas: Formulas }) => (formulas = next),
    git_status: () => git,
    git_stage: ({ paths }: { paths: string[] }) => {
      const moved = git!.changes.filter(({ path }) => !paths.length || paths.includes(path));
      git = { ...git!, staged: [...git!.staged, ...moved], changes: git!.changes.filter((change) => !moved.includes(change)) };
    },
    git_commit: ({ message }: { message: string }) => void (git = { ...git!, ahead: git!.ahead + 1, staged: [], changes: git!.staged.length ? git!.changes : [], commits: [{ id: message, message, written_at: "2026-05-01T10:00:00.000Z" }, ...git!.commits] }),
    git_diff: () => "@@ -1 +1 @@\n-one\n+one two\n",
    read_note: ({ path }: { path: string }) => ({ text: need(path), version: hash(need(path)), modified: "2026-05-01T10:00:00.000Z" }),
    save_note: ({ path, text, base }: { path: string; text: string; base: string }) => {
      const now = need(path);
      if (hash(now) !== base && now !== text) return { saved: false, version: hash(now), text: now };
      files.set(path, text);
      return { saved: true, version: hash(text), text: null };
    },
    create_note: ({ title, folder, text }: { title: string; folder: string | null; text: string | null }) => {
      const path = `${folder ? `${folder}/` : ""}${title}.md`;
      if (files.has(path)) throw new Error("exists");
      files.set(path, text ?? "");
      return path;
    },
    duplicate_note: ({ path }: { path: string }) => {
      const copy = path.replace(/\.md$/, " 2.md");
      files.set(copy, need(path));
      return copy;
    },
    create_folder: ({ path }: { path: string }) => (made.push(path), path),
    move_path: ({ from, to }: { from: string; to: string }) => {
      if (files.has(to)) throw new Error("exists");
      for (const [path, text] of [...files]) {
        if (path !== from && !path.startsWith(`${from}/`)) continue;
        files.delete(path);
        files.set(to + path.slice(from.length), text);
      }
      return to;
    },
    trash_path: ({ path }: { path: string }) => [...files.keys()].filter((other) => other === path || other.startsWith(`${path}/`)).forEach((other) => files.delete(other)),
    search_notes: ({ query }: { query: string }) => [...files].filter(([path, text]) => `${path} ${text}`.toLowerCase().includes(query.toLowerCase())).map(([path]) => ({ path, snippet: "" })),
    backlinks: () => [],
    list_tags: () => [{ name: "garden", notes: 1 }],
    notes_with_tag: ({ tag }: { tag: string }) => [...files].filter(([, text]) => text.includes(`#${tag}`)).map(([path]) => path),
    list_versions: () => versions,
    keep_version: ({ text }: { text: string }) => void versions.unshift({ id: versions.length + 1, text, origin: "this_device", written_at: "2026-05-01T10:00:00.000Z" }),
  };
  return {
    files,
    calls,
    versions,
    close: () => (open = false),
    lock: () => void (pin = true),
    sortBy: (next: FolderTag[]) => (rules = next),
    nameBy: (next: TemplateTitle[]) => void (titles = next),
    track: (next: Git) => (git = next),
    lose: (count: number) => (missing = count),
    start: () => (settings = { ...settings, onboarded: false }),
    settings: () => settings,
    invoke: async (command: string, args: Record<string, unknown> = {}) => {
      calls.push({ command, args });
      return commands[command]?.(args as never) ?? null;
    },
  };
}

export type Backend = ReturnType<typeof createBackend>;
