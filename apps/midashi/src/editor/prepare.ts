import { keptInEntry, prefetch, type Query } from "@mid/ui";
import type { View } from "../lib/api";
import { queries } from "../lib/queries";
import { measure } from "./files";
import { DATABASE_LINK, FILE_LINK } from "./schema";

const LIMIT = 500;

const idsAfter = (markdown: string, link: string) => [...new Set([...markdown.matchAll(new RegExp(`${link}([A-Za-z0-9:_-]{1,64})`, "g"))].map(([, id]) => id))];

async function loadDatabase(block: string, page: string) {
  let views: View[] = [];
  const { key, fn } = queries.views(null, block);
  await prefetch([{ key, fn: async () => (views = await fn()) }]);
  const shown = keptInEntry(`view:${block}`);
  const first = views.find((view) => view.id === shown) ?? views[0];
  await prefetch([...new Set([first, ...views])].filter(Boolean).map((view): Query<unknown> => queries.rows(view, page)));
}

export function prepare(markdown: string, page: string): Promise<unknown> {
  const databases = idsAfter(markdown, DATABASE_LINK);
  const pictures = idsAfter(markdown, `!\\[[^\\]\\n]*\\]\\(${FILE_LINK}`);
  if (!databases.length && !pictures.length) return Promise.resolve();
  const work = Promise.all([databases.length && prefetch([queries.types(), queries.pages()]), ...databases.map((block) => loadDatabase(block, page)), ...pictures.map(measure)]);
  return Promise.race([work, new Promise((done) => setTimeout(done, LIMIT))]);
}
