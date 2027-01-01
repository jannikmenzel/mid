import type { Tag } from "./api";

export interface TagRow {
  name: string;
  label: string;
  depth: number;
  notes: number | null;
}

export function tagRows(tags: Tag[]): TagRow[] {
  const rows = new Map<string, TagRow>();
  for (const { name, notes } of tags) {
    const parts = name.split("/");
    parts.forEach((label, depth) => {
      const path = parts.slice(0, depth + 1).join("/");
      const key = path.toLowerCase();
      const own = depth === parts.length - 1;
      if (own || !rows.has(key)) rows.set(key, { name: path, label, depth, notes: own ? notes : null });
    });
  }
  const order = (key: string) => key.replaceAll("/", "\0");
  return [...rows].sort(([a], [b]) => (order(a) < order(b) ? -1 : 1)).map(([, row]) => row);
}
