import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { api as coreApi, IS_ANDROID } from "@mid/ui";

export interface PageSummary {
  id: string;
  title: string;
  icon: string | null;
  type_id: string | null;
  space_id: string;
  created_at: string;
  changed_at: string;
  trashed_at: string | null;
  unlisted: boolean;
  narrow: boolean;
}

export type Kind = "text" | "number" | "date" | "checkbox" | "select" | "multi_select" | "url" | "relation" | "files";

export interface Choice {
  id: string;
  name: string;
  color: string;
}

export interface Property {
  id: string;
  space_id?: string;
  name: string;
  kind: Kind;
  options: Choice[];
  target: string | null;
}

export type PropertyInput = Omit<Property, "id" | "space_id"> & { id: string | null };

export type Value = string | number | boolean | string[] | null;

export interface PageValue {
  property: Property;
  value: Value;
}

export interface Page extends PageSummary {
  markdown: string;
  version: string | null;
  values: PageValue[];
}

export interface NewPage {
  title: string;
  icon?: string | null;
  type_id?: string | null;
  markdown?: string | null;
  space_id?: string | null;
  values?: Record<string, Value>;
}

export interface PageChange {
  id: string;
  title?: string;
  icon?: string;
  type_id?: string;
  space_id?: string;
  unlisted?: boolean;
  narrow?: boolean;
}

export interface Saved {
  saved: boolean;
  version: string | null;
  markdown: string | null;
}

export interface Version {
  id: number;
  markdown: string;
  origin: "this_device" | "other_device" | "assistant";
  written_at: string;
}

export interface PageType {
  id: string;
  space_id: string;
  name: string;
  icon: string | null;
  template: string;
  properties: Property[];
  pages: number;
}

export interface TypeInput {
  id: string | null;
  space_id: string | null;
  name: string;
  icon: string | null;
  template: string;
  properties: PropertyInput[];
}

export type Layout = "table" | "list" | "board" | "calendar" | "gallery" | "timeline" | "chart" | "metric";
export type Op = "is" | "is_not" | "contains" | "less" | "greater" | "empty" | "not_empty";

export interface Filter {
  property: string;
  op: Op;
  value: Value;
}

export interface Sort {
  property: string;
  descending: boolean;
}

export type Size = "small" | "medium" | "large" | "auto";

export interface ViewConfig {
  filters: Filter[];
  any: boolean;
  sorts: Sort[];
  group: string | null;
  date: string | null;
  hidden: string[];
  order: string[];
  widths: Record<string, number>;
  size: Size;
  totals: Record<string, string>;
  end: string | null;
  chart: string;
  measure: string;
  note: string;
  format: string;
  color: string;
  nest: string | null;
}

export interface View {
  id: string;
  type_id: string;
  block_id: string | null;
  name: string;
  layout: Layout;
  config: ViewConfig;
}

export type ViewInput = Omit<View, "id"> & { id: string | null };

export interface PageRow extends PageSummary {
  values: Record<string, Value>;
}

export interface Hit extends PageSummary {
  snippet: string;
}

export interface Space {
  id: string;
  name: string;
  icon: string | null;
  home: string | null;
  pages: number;
}

export type SpaceInput = Omit<Space, "id" | "pages"> & { id: string | null };

export type NavKind = "page" | "type" | "view" | "group";

export interface NavEntry {
  id: string;
  parent: string | null;
  kind: NavKind;
  target: string | null;
  name: string;
  icon: string | null;
  type_id: string | null;
}

export interface NavInput {
  id: string | null;
  space_id: string;
  parent: string | null;
  kind: NavKind;
  target: string | null;
  name: string | null;
}

export interface StoredFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
}

export interface Imported {
  pages: number;
  files: number;
  skipped: number;
}

const named = (name: string, more: Record<string, string> = {}) => ({ headers: { "x-name": encodeURIComponent(name), ...more } });
const bytesOf = async (file: Blob) => new Uint8Array(await file.arrayBuffer());

async function saveAs(name: string, bytes: ArrayBuffer): Promise<boolean> {
  if (!IS_ANDROID) return invoke<boolean>("save_download", new Uint8Array(bytes), named(name));
  const path = await saveDialog({ defaultPath: name });
  if (path) await writeFile(path, new Uint8Array(bytes));
  return Boolean(path);
}

export const api = {
  ...coreApi,
  listPages: (trashed: boolean, spaceId: string | null = null) => invoke<PageSummary[]>("list_pages", { spaceId, trashed }),
  getPage: (id: string) => invoke<Page>("get_page", { id }),
  searchPages: (query: string, spaceId: string | null = null) => invoke<Hit[]>("search_pages", { query, spaceId }),
  backlinks: (id: string) => invoke<PageSummary[]>("backlinks", { id }),
  queryPages: (typeId: string, { filters, any, sorts }: Pick<ViewConfig, "filters" | "any" | "sorts">, pageId: string | null = null) =>
    invoke<PageRow[]>("query_pages", { typeId, filters, any, sorts, pageId, spaceId: null }),
  createPage: (input: NewPage) => invoke<string>("create_page", { input }),
  duplicatePage: (id: string) => invoke<string>("duplicate_page", { id }),
  updatePage: (input: PageChange) => invoke<void>("update_page", { input }),
  saveBody: (id: string, markdown: string, base: string | null) => invoke<Saved>("save_body", { id, markdown, base }),
  setValue: (pageId: string, propertyId: string, value: Value) => invoke<void>("set_value", { pageId, propertyId, value }),
  trashPage: (id: string) => invoke<void>("trash_page", { id }),
  restorePage: (id: string) => invoke<void>("restore_page", { id }),
  deletePage: (id: string) => invoke<void>("delete_page", { id }),
  emptyTrash: (spaceId: string) => invoke<void>("empty_trash", { spaceId }),
  listVersions: (pageId: string) => invoke<Version[]>("list_versions", { pageId }),
  keepVersion: (pageId: string, markdown: string) => invoke<void>("keep_version", { pageId, markdown }),
  restoreVersion: (id: number) => invoke<void>("restore_version", { id }),
  listSpaces: () => invoke<Space[]>("list_spaces"),
  saveSpace: (input: SpaceInput) => invoke<string>("save_space", { input }),
  arrangeSpaces: (ids: string[]) => invoke<void>("arrange_spaces", { ids }),
  deleteSpace: (id: string) => invoke<void>("delete_space", { id }),
  listNav: (spaceId: string) => invoke<NavEntry[]>("list_nav", { spaceId }),
  saveNav: (input: NavInput) => invoke<string>("save_nav", { input }),
  arrangeNav: (spaceId: string, items: { id: string; parent: string | null }[]) => invoke<void>("arrange_nav", { spaceId, items }),
  deleteNav: (id: string) => invoke<void>("delete_nav", { id }),
  listTypes: () => invoke<PageType[]>("list_types", { spaceId: null }),
  listProperties: (spaceId: string) => invoke<Property[]>("list_properties", { spaceId }),
  saveProperty: (typeId: string | null, input: PropertyInput) => invoke<string>("save_property", { typeId, input }),
  unlinkProperty: (typeId: string, propertyId: string) => invoke<void>("unlink_property", { typeId, propertyId }),
  saveType: (input: TypeInput) => invoke<string>("save_type", { input }),
  deleteType: (id: string) => invoke<void>("delete_type", { id }),
  deleteProperty: (id: string) => invoke<void>("delete_property", { id }),
  listViews: (typeId: string | null, blockId: string | null) => invoke<View[]>("list_views", { typeId, blockId }),
  saveView: (input: ViewInput) => invoke<string>("save_view", { input }),
  arrangeViews: (ids: string[]) => invoke<void>("arrange_views", { ids }),
  deleteView: (id: string) => invoke<void>("delete_view", { id }),
  getFile: (id: string) => invoke<StoredFile>("get_file", { id }),
  missingFiles: () => invoke<number>("missing_files"),
  dataVersion: () => invoke<number>("data_version"),
  openLink: (url: string) => invoke<void>("open_link", { url }),
  addFile: async (file: File) => invoke<StoredFile>("add_file", await bytesOf(file), named(file.name)),
  readFile: (id: string) => invoke<ArrayBuffer>("read_file", { id }),
  downloadFile: async (id: string) => {
    const [file, bytes] = await Promise.all([invoke<StoredFile>("get_file", { id }), invoke<ArrayBuffer>("read_file", { id })]);
    return saveAs(file.name, bytes);
  },
  exportPages: async (name: string) => saveAs(name, await invoke<ArrayBuffer>("export_pages")),
  importPages: async (file: File, spaceId: string) => invoke<Imported>("import_pages", await bytesOf(file), named(file.name, { "x-space": spaceId })),
};
