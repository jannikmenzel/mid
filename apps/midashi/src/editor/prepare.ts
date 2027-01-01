import { keptInEntry, prefetch, type Query } from "@mid/ui";
import type { View } from "../lib/api";
import { queries } from "../lib/queries";
import { loadColors } from "./code";
import { measure } from "./files";
import { drawMermaid } from "@mid/ui/mermaid";
import { DATABASE_LINK, FILE_LINK } from "./schema";
import { loadTex } from "./tex";

const LIMIT = 500;

const idsAfter = (markdown: string, link: string) => [...new Set([...markdown.matchAll(new RegExp(`${link}([A-Za-z0-9:_-]{1,64})`, "g"))].map(([, id]) => id))];

async function loadDatabase(block: string, page: string) {
  let views: View[] = [];
  const { key, fn } = queries.views(null, block);
  await prefetch([{ key, fn: async () => (views = await fn()) }]);
  const shown = keptInEntry(`view:${block}`);
  const first = views.find((view) => view.id === shown) ?? views[0];
  await prefetch([...new Set([first, ...views])].filter(Boolean).flatMap((view): Query<unknown>[] => [queries.rows(view, page), ...(view.config.nest ? [queries.every(view, page)] : [])]));
}

export function prepare(markdown: string, page: string): Promise<unknown> {
  const databases = idsAfter(markdown, DATABASE_LINK);
  const pictures = idsAfter(markdown, `!\\[[^\\]\\n]*\\]\\(${FILE_LINK}`);
  const diagrams = [...markdown.matchAll(/^```mermaid[^\n]*\n([^]*?)\n```$/gm)].slice(0, 5).map(([, source]) => source);
  const extras = [/\$[^\s$]|\$\$/.test(markdown) && loadTex().catch(() => null), /^[ \t]*(?:```|~~~)\w/m.test(markdown) && loadColors().catch(() => null), ...diagrams.map((source) => drawMermaid(source, document.documentElement.classList.contains("dark")).catch(() => null))].filter(Boolean);
  if (!databases.length && !pictures.length && !extras.length) return Promise.resolve();
  const work = Promise.all([...extras, databases.length && prefetch([queries.types(), queries.pages()]), ...databases.map((block) => loadDatabase(block, page)), ...pictures.map(measure)]);
  return Promise.race([work, new Promise((done) => setTimeout(done, LIMIT))]);
}
