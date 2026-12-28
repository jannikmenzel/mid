import type { Filter, NavEntry, NavInput, NewPage, Page, PageChange, PageSummary, PageType, Property, PropertyInput, Saved, Space, SpaceInput, StoredFile, TypeInput, Value, Version, View, ViewInput } from "./lib/api";
import { EMPTY_CONFIG } from "./lib/labels";

type Args = Record<string, unknown>;
interface Row extends PageSummary {
  markdown: string;
  version: number;
  values: Record<string, Value>;
}

const STATUS: Property = {
  id: "status",
  name: "Status",
  kind: "select",
  options: [
    { id: "todo", name: "To do", color: "neutral" },
    { id: "doing", name: "In progress", color: "info" },
    { id: "done", name: "Done", color: "pos" },
  ],
  target: null,
};

export function createBackend() {
  let count = 0;
  const time = () => new Date(Date.now() - 1000 + count).toISOString();
  const id = () => `id-${++count}`;
  const pages = new Map<string, Row>();
  const versions: (Version & { page: string })[] = [];
  const files = new Map<string, StoredFile & { bytes: ArrayBuffer }>();
  const calls: { command: string; args: Args }[] = [];
  let settings = { language: "en", check_updates: false, onboarded: true };
  const properties: Property[] = [
    STATUS,
    { id: "due", name: "Due", kind: "date", options: [], target: null },
    { id: "project", name: "Project", kind: "relation", options: [], target: "project" },
    { id: "effort", name: "Effort", kind: "number", options: [], target: null },
  ];
  const types: PageType[] = [
    { id: "task", space_id: "main", name: "Task", icon: "circle-check:pos", template: "", properties: [...properties], pages: 0 },
    { id: "project", space_id: "main", name: "Project", icon: "folder", template: "", properties: [STATUS], pages: 0 },
  ];
  const views: View[] = [
    { id: "board", type_id: "task", block_id: null, name: "Board", layout: "board", config: { ...EMPTY_CONFIG, group: "status" } },
    { id: "table", type_id: "task", block_id: null, name: "Table", layout: "table", config: EMPTY_CONFIG },
  ];
  const spaces: Space[] = [{ id: "main", name: "Mine", icon: null, home: null, pages: 0 }];
  const nav: (NavInput & { id: string })[] = [];
  const navOf = (space: string): NavEntry[] =>
    nav
      .filter((entry) => entry.space_id === space)
      .map(({ id: key, parent, kind, target, name }) => {
        const view = kind === "view" ? views.find((v) => v.id === target) : undefined;
        const found = kind === "page" ? pages.get(target!)?.title : kind === "type" ? types.find((type) => type.id === target)?.name : view?.name;
        return { id: key, parent, kind, target, name: name ?? found ?? "", icon: null, type_id: view?.type_id ?? null };
      });

  const add = (title: string, markdown = "", rest: Partial<Row> = {}) => {
    const row: Row = { id: id(), title, markdown, icon: null, type_id: null, space_id: "main", created_at: time(), changed_at: time(), trashed_at: null, unlisted: false, narrow: false, version: 1, values: {}, ...rest };
    pages.set(row.id, row);
    return row.id;
  };
  const get = (key: string) => {
    const row = pages.get(key);
    if (!row) throw "This page does not exist";
    return row;
  };
  const snippet = (markdown: string, query: string) => {
    const text = markdown.replace(/<\/?\w+>|\]\([^)]*\)|\[[ x]\]|\[![a-z]+\]|[#>|[\]*]|^- |-{3,}/gm, "").replace(/\s+/g, " ").trim();
    const from = Math.max(0, text.toLowerCase().indexOf(query.toLowerCase()) - 40);
    const cut = text.slice(from, from + 90);
    return `${from ? "..." : ""}${from ? cut.slice(cut.indexOf(" ") + 1) : cut}${from + 90 < text.length ? "..." : ""}`;
  };
  const list = () => [...pages.values()].sort((a, b) => b.changed_at.localeCompare(a.changed_at));
  const summary = ({ markdown: _m, version: _v, values: _w, ...page }: Row): PageSummary => page;
  const commands: Record<string, (args: never) => unknown> = {
    get_settings: () => settings,
    save_settings: ({ settings: next }: { settings: typeof settings }) => (settings = next),
    pin_enabled: () => false,
    update_status: () => ({ current: "0.1.0", available: null, restarts: false }),
    sync_settings: () => ({ url: "", user: "", has_password: false, configured: false, has_passphrase: false, needs_passphrase: false, synced_at: null }),
    data_version: () => 1,
    list_pages: ({ trashed, spaceId }: { trashed: boolean; spaceId: string | null }) => list().filter((p) => Boolean(p.trashed_at) === trashed && (!spaceId || p.space_id === spaceId)).map(summary),
    get_page: ({ id: key }: { id: string }): Page => {
      const row = get(key);
      const own = types.find((t) => t.id === row.type_id)?.properties ?? [];
      return { ...summary(row), markdown: row.markdown, version: String(row.version), values: own.map((property) => ({ property, value: row.values[property.id] ?? null })) };
    },
    create_page: ({ input }: { input: NewPage }) => add(input.title, input.markdown ?? types.find((t) => t.id === input.type_id)?.template ?? "", { icon: input.icon ?? null, type_id: input.type_id ?? null, space_id: input.space_id ?? "main", values: { ...input.values } }),
    duplicate_page: ({ id: key }: { id: string }) => {
      const { id: _, ...row } = get(key);
      return add(`${row.title} (copy)`, row.markdown, structuredClone({ ...row, title: `${row.title} (copy)`, version: 1 }));
    },
    update_page: ({ input }: { input: PageChange }) => {
      const row = get(input.id);
      Object.assign(row, input, { changed_at: time() });
      row.icon ||= null;
      row.type_id ||= null;
    },
    save_body: ({ id: key, markdown, base }: { id: string; markdown: string; base: string | null }): Saved => {
      const row = get(key);
      if (base !== null && base !== String(row.version)) return { saved: false, version: String(row.version), markdown: row.markdown };
      if (row.markdown) versions.unshift({ id: ++count, page: key, markdown: row.markdown, origin: "this_device", written_at: row.changed_at });
      Object.assign(row, { markdown, version: row.version + 1, changed_at: time() });
      return { saved: true, version: String(row.version), markdown: null };
    },
    set_value: ({ pageId, propertyId, value }: { pageId: string; propertyId: string; value: Value }) => void (get(pageId).values[propertyId] = value),
    trash_page: ({ id: key }: { id: string }) => void (get(key).trashed_at = time()),
    restore_page: ({ id: key }: { id: string }) => void (get(key).trashed_at = null),
    delete_page: ({ id: key }: { id: string }) => void pages.delete(key),
    empty_trash: () => list().forEach((p) => p.trashed_at && pages.delete(p.id)),
    list_versions: ({ pageId }: { pageId: string }) => versions.filter((v) => v.page === pageId),
    keep_version: ({ pageId, markdown }: { pageId: string; markdown: string }) => void versions.unshift({ id: ++count, page: pageId, markdown, origin: "this_device", written_at: time() }),
    restore_version: ({ id: key }: { id: number }) => {
      const version = versions.find((v) => v.id === key)!;
      const row = get(version.page);
      Object.assign(row, { markdown: version.markdown, version: row.version + 1, changed_at: time() });
    },
    backlinks: ({ id: key }: { id: string }) => list().filter((p) => !p.unlisted && p.markdown.includes(`midashi://page/${key}`)).map(summary),
    search_pages: ({ query }: { query: string }) =>
      list()
        .filter((p) => !p.unlisted && `${p.title} ${p.markdown}`.toLowerCase().includes(query.toLowerCase()))
        .map((p) => ({ ...summary(p), snippet: snippet(p.markdown, query) })),
    query_pages: ({ typeId, filters, pageId }: { typeId: string | null; filters: Filter[]; pageId: string | null }) => list().filter((p) => !p.trashed_at && (!typeId || p.type_id === typeId) && (filters ?? []).every((f) => f.op !== "is" || f.value === null || [f.value].flat().some((wanted) => [p.values[f.property]].flat().includes(wanted === "this" ? pageId : (wanted as string))))).map((p) => ({ ...summary(p), values: p.values })),
    list_types: () => types.map((type) => ({ ...type, pages: list().filter((p) => p.type_id === type.id && !p.trashed_at).length })),
    list_properties: () => properties,
    save_type: ({ input }: { input: TypeInput }) => {
      const saved = { ...input, id: input.id ?? id(), space_id: input.space_id ?? "main", pages: 0, properties: input.properties.map((p) => ({ ...p, id: p.id ?? id() })) };
      const at = types.findIndex((t) => t.id === saved.id);
      if (at < 0) types.push(saved);
      else types[at] = saved;
      return saved.id;
    },
    delete_type: ({ id: key }: { id: string }) => void types.splice(types.findIndex((t) => t.id === key), 1),
    delete_property: () => undefined,
    save_property: ({ typeId, input }: { typeId: string | null; input: PropertyInput }) => {
      const saved = { ...input, id: input.id ?? id() };
      for (const type of types) type.properties = type.properties.map((p) => (p.id === saved.id ? saved : p));
      const type = types.find((kind) => kind.id === typeId);
      if (type && !type.properties.some((p) => p.id === saved.id)) type.properties.push(saved);
      return saved.id;
    },
    list_spaces: () => spaces.map((space) => ({ ...space, pages: list().filter((p) => p.space_id === space.id && !p.trashed_at).length })),
    save_space: ({ input }: { input: SpaceInput }) => {
      const saved = { ...input, id: input.id ?? id(), pages: 0 };
      const at = spaces.findIndex((space) => space.id === saved.id);
      if (at < 0) spaces.push(saved);
      else spaces[at] = saved;
      return saved.id;
    },
    list_nav: ({ spaceId }: { spaceId: string }) => navOf(spaceId),
    save_nav: ({ input }: { input: NavInput }) => {
      const saved = { ...input, id: input.id ?? id() };
      const at = nav.findIndex((entry) => entry.id === saved.id);
      if (at < 0) nav.push(saved);
      else nav[at] = saved;
      return saved.id;
    },
    arrange_nav: ({ items }: { items: { id: string; parent: string | null }[] }) => {
      const sorted = items.map((item) => ({ ...nav.find((entry) => entry.id === item.id)!, parent: item.parent }));
      nav.splice(0, nav.length, ...sorted);
    },
    delete_nav: ({ id: key }: { id: string }) => void nav.splice(nav.findIndex((entry) => entry.id === key), 1),
    list_views: ({ typeId, blockId }: { typeId: string | null; blockId: string | null }) => {
      const own = views.filter((v) => v.block_id === blockId && (!typeId || v.type_id === typeId));
      return own.length || blockId || !typeId ? own : [{ id: `${typeId}/all`, type_id: typeId, block_id: null, name: "All", layout: "table", config: EMPTY_CONFIG }];
    },
    save_view: ({ input }: { input: ViewInput }) => {
      const saved = { ...input, id: input.id ?? id() };
      const at = views.findIndex((v) => v.id === saved.id);
      if (at < 0) views.push(saved);
      else views[at] = saved;
      return saved.id;
    },
    delete_view: ({ id: key }: { id: string }) => void views.splice(views.findIndex((v) => v.id === key), 1),
    get_file: ({ id: key }: { id: string }) => files.get(key) ?? Promise.reject("This file does not exist"),
    read_file: ({ id: key }: { id: string }) => files.get(key)?.bytes ?? Promise.reject("This file does not exist"),
    open_link: () => undefined,
  };

  const invoke = async (command: string, args: Args | Uint8Array = {}, options?: { headers?: Record<string, string> }) => {
    if (args instanceof Uint8Array) {
      calls.push({ command, args: { size: args.length } });
      const name = decodeURIComponent(options?.headers?.["x-name"] ?? "");
      if (command !== "add_file") return { pages: 0, files: 0, skipped: 0 };
      const mime = /\.(png|jpe?g|svg)$/i.test(name) ? `image/${name.split(".").pop()!.replace("svg", "svg+xml")}` : "application/octet-stream";
      const file = { id: id(), name, mime, size: args.length, sha256: "", bytes: args.slice().buffer as ArrayBuffer };
      files.set(file.id, file);
      return file;
    }
    calls.push({ command, args });
    const run = commands[command];
    return run ? structuredClone(await run(args as never)) : null;
  };
  return { invoke, add, get, pages, types, properties, views, spaces, nav, calls, setSettings: (next: Partial<typeof settings>) => (settings = { ...settings, ...next }) };
}

export type Backend = ReturnType<typeof createBackend>;
