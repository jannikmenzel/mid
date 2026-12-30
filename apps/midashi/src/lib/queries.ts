import type { Query } from "@mid/ui";
import { api, type View } from "./api";

const rows = (view: View, page: string | null) => ({
  key: `rows:${view.type_id}:${page}:${JSON.stringify([view.config.filters, view.config.any, view.config.sorts])}`,
  fn: () => api.queryPages(view.type_id, view.config, page),
});

export const queries = {
  spaces: () => ({ key: "spaces", fn: () => api.listSpaces() }),
  nav: (space: string) => ({ key: `nav:${space}`, fn: () => api.listNav(space) }),
  pages: () => ({ key: "pages", fn: () => api.listPages(false) }),
  trash: (space: string) => ({ key: `trash:${space}`, fn: () => api.listPages(true, space) }),
  backlinks: (id: string) => ({ key: `backlinks:${id}`, fn: () => api.backlinks(id) }),
  versions: (id: string) => ({ key: `versions:${id}`, fn: () => api.listVersions(id) }),
  types: () => ({ key: "types", fn: () => api.listTypes() }),
  properties: (space: string) => ({ key: `properties:${space}`, fn: () => api.listProperties(space) }),
  views: (type: string | null, block: string | null) => ({ key: `views:${type}:${block}`, fn: () => api.listViews(type, block) }),
  file: (id: string) => ({ key: `file:${id}`, fn: () => api.getFile(id) }),
  rows,
  none: () => ({ key: "none", fn: async () => null }),
  every: (view: View, page: string | null) => rows({ ...view, config: { ...view.config, filters: [], any: false } }, page),
} satisfies Record<string, (...args: never[]) => Query<unknown>>;
