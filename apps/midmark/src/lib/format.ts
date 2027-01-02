import { markdownLanguage } from "@codemirror/lang-markdown";
import { ChangeSet, Text } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import type { MarkdownParser } from "@lezer/markdown";
import { FRONT_OPEN, notesSyntax } from "../editor/syntax";
import { type Align, gridOf, readCells } from "../editor/table";

interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

type Kind = "front" | "heading" | "code" | "quote" | "table" | "rule" | "text";

interface Part {
  kind: Kind;
  first: number;
  last: number;
}

interface Gap {
  last: number;
  next: number;
  insert: string;
}

const SOLID = new Set(["FencedCode", "CodeBlock", "FrontMatter", "HTMLBlock", "CommentBlock", "ProcessingInstructionBlock"]);
const RAW = new Set(["HTMLBlock", "CommentBlock", "ProcessingInstructionBlock"]);
const EMBED = /!\[\[[^\][\n]+\]\]/g;
const LIST = /^\s*(?:[-*+]|\d+[.)])(?:\s|$)/;

const parser = (markdownLanguage.parser as MarkdownParser).configure(notesSyntax);

const blank = (line: string) => !line.trim();
const fenceOf = (line: string) => /^(`{3,}(?!.*`)|~{3,})/.exec(line)?.[1];
const isHeading = (line: string) => /^#{1,6}(\s|$)/.test(line);
const isRule = (line: string) => /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line);
const isTable = (lines: string[], at: number) => lines[at].includes("|") && /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[at + 1] ?? "") && lines[at + 1].includes("|");
const isEmbed = (line: string) => line.includes("![[") && blank(line.replace(EMBED, ""));
const opensComment = (line: string) => /^\s*%%/.test(line) && line.split("%%").length % 2 === 0;
const opensMath = (line: string) => line.replace(/`[^`]*`/g, "").split("$$").length % 2 === 0;

function paddedTable(cells: string[][], aligns: Align[], prefix: string): string {
  const size = (cell: string) => [...cell].length;
  const widths = aligns.map((_, x) => Math.max(3, ...cells.map((row) => size(row[x]))));
  const fill = (cell: string, x: number) => {
    const free = widths[x] - size(cell);
    const before = aligns[x] === "right" ? free : aligns[x] === "center" ? Math.floor(free / 2) : 0;
    return " ".repeat(before) + cell + " ".repeat(free - before);
  };
  const rule = (align: Align, x: number) => {
    const dashes = "-".repeat(widths[x] - (align === "center" ? 2 : align ? 1 : 0));
    return `${align === "left" || align === "center" ? ":" : ""}${dashes}${align === "right" || align === "center" ? ":" : ""}`;
  };
  const line = (row: string[]) => `| ${row.join(" | ")} |`;
  const [head, ...body] = cells.map((row) => line(row.map(fill)));
  return [head, line(aligns.map(rule)), ...body].join(`\n${prefix}`);
}

function tidy(text: string): ChangeSet {
  const doc = Text.of(text.split("\n"));
  const edits: TextEdit[] = [];
  const solid = new Set<number>();
  const put = (from: number, to: number, insert: string) => text.slice(from, to) !== insert && edits.push({ from, to, insert });
  const cover = (from: number, to: number) => {
    for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) solid.add(n);
  };
  const apart = (node: SyntaxNode) => {
    if (node.parent?.name !== "Blockquote") return;
    const first = doc.lineAt(node.from);
    const last = doc.lineAt(node.to);
    const prefix = text.slice(first.from, node.from).trimEnd();
    const above = first.number > 1 ? doc.line(first.number - 1).text : "";
    if (first.from > node.parent.from && above.replace(/[\s>]/g, "") && !/^[\s>]*\[!/.test(above)) put(first.from, first.from, `${prefix}\n`);
    if (last.to < node.parent.to && doc.line(last.number + 1).text.replace(/[\s>]/g, "")) put(last.to, last.to, `\n${prefix}`);
  };
  const table = (node: SyntaxNode) => {
    let end = node.to;
    for (let row = node.firstChild; row; row = row.nextSibling) {
      if (row.name !== "TableRow" || text.slice(row.from, row.to).includes("|")) continue;
      const line = doc.lineAt(row.from);
      end = doc.line(line.number - 1).to;
      put(line.from, line.from, `${text.slice(line.from, row.from).trimEnd()}\n`);
      break;
    }
    const first = doc.lineAt(node.from);
    cover(node.from, end);
    const source = text.slice(node.from, end);
    const grid = gridOf(node, text.slice(node.from, node.to));
    const rows = grid.rows.filter((row) => row.length && row[0].from < end);
    const full = gridOf(node, text.slice(node.from, node.to), node.from, true);
    if (full.aligns.length !== grid.aligns.length || rows.length !== source.split("\n").length - 1) return;
    const lead = text.slice(first.from, node.from).replace(/[-*+]|\d+[.)]/g, (mark) => " ".repeat(mark.length));
    put(node.from, end, paddedTable(readCells({ ...grid, rows }, source, node.from), grid.aligns, lead));
  };
  parser.parse(text).iterate({
    enter: ({ name, from, to, node }) => {
      if (SOLID.has(name)) {
        cover(from, to);
        if (name === "FencedCode") apart(node);
        return false;
      }
      if (name === "BlockMath") {
        for (let n = doc.lineAt(from).number; n < doc.lineAt(to).number; n++) solid.add(n);
        return false;
      }
      if (name === "Table") {
        table(node);
        apart(node);
        return false;
      }
      if (name === "HeaderMark" && node.parent?.name.startsWith("ATX") && node.parent.from === from && node.parent.to > to) {
        put(to, to + /^[ \t]*/.exec(text.slice(to, node.parent.to))![0].length, " ");
      }
      if (name === "ListMark") {
        const line = doc.lineAt(to);
        const gap = /^[ \t]*/.exec(text.slice(to, line.to))![0];
        if (text[from] === "*") put(from, to, "-");
        if (gap.length < 5 && to + gap.length < line.to) put(to, to + gap.length, " ");
      }
      return true;
    },
  });
  for (let n = 1; n <= doc.lines; n++) {
    if (solid.has(n)) continue;
    const { from, to, text: line } = doc.line(n);
    const next = n < doc.lines ? doc.line(n + 1).text : "";
    const end = line.trimEnd();
    const hard = / {2}$/.test(line) && !blank(next) && !end.endsWith("$$") && !/^\s*#/.test(line);
    if (blank(line) ? line : !hard && !/^[\s>]*(?:[-*+]|\d+[.)])$/.test(end)) put(from + end.length, to, "");
    if (!/^!\[\[/.test(line) || !isEmbed(line)) continue;
    const embeds = line.match(EMBED)!;
    if (embeds.length > 1) put(from, from + end.length, embeds.join("\n"));
  }
  return ChangeSet.of(edits, text.length);
}

function closing(lines: string[], at: number, ends: (line: string) => boolean): number {
  for (let i = at + 1; i < lines.length; i++) if (ends(lines[i])) return i;
  return -1;
}

function closingFence(lines: string[], at: number): number {
  const fence = fenceOf(lines[at].trimStart());
  return fence ? closing(lines, at, (line) => line.trim().startsWith(fence) && !line.trim().replaceAll(fence[0], "")) : -1;
}

function rawBlocks(text: string): Map<number, number> {
  const doc = Text.of(text.split("\n"));
  const found = new Map<number, number>();
  parser.parse(text).iterate({ enter: ({ name, from, to }) => void (RAW.has(name) && found.set(doc.lineAt(from).number - 1, doc.lineAt(to).number - 1)) });
  return found;
}

function lastOf(kind: Kind, lines: string[], at: number, end: number): number {
  const fence = closingFence(lines, at);
  if (kind === "code") return fence < 0 ? end : fence;
  if (kind === "table") {
    let last = at + 1;
    while (last < end && lines[last + 1].includes("|")) last++;
    return last;
  }
  return kind === "text" ? Math.max(at, fence, opensMath(lines[at]) ? closing(lines, at, (line) => line.includes("$$")) : -1, opensComment(lines[at]) ? closing(lines, at, (line) => line.includes("%%")) : -1) : at;
}

function breaksList(lines: string[], at: number): boolean {
  let next = at + 1;
  while (next < lines.length && !blank(lines[next]) && !LIST.test(lines[next])) next++;
  return /^\s*(?!1[.)])\d+[.)]\s/.test(lines[next] ?? "") || /^[ \t]+\S/.test(lines[at + 1] ?? "");
}

function partsOf(lines: string[], raw: Map<number, number>): { parts: Part[]; gaps: Gap[] } {
  const parts: Part[] = [];
  const gaps: Gap[] = [];
  let listed = false;
  let end = lines.length - 1;
  while (end > 0 && blank(lines[end])) end--;
  const front = FRONT_OPEN.test(lines[0]) ? closing(lines, 0, (line) => /^---\s*$/.test(line)) : -1;
  if (front > 0) parts.push({ kind: "front", first: 0, last: front });
  for (let at = front + 1; at < lines.length; at++) {
    if (blank(lines[at])) continue;
    const line = lines[at];
    const before = parts[parts.length - 1];
    const apart = before ? at - before.last - 1 : 0;
    const flush = !/^[ \t]/.test(line);
    const kind: Kind = fenceOf(line) ? "code" : isHeading(line) ? "heading" : line.startsWith(">") ? "quote" : flush && isTable(lines, at) ? "table" : isRule(line) ? "rule" : "text";
    const last = Math.max(lastOf(kind, lines, at, end), raw.get(at) ?? -1);
    const joins = before && ((kind === "text" && before.kind === "text") || (apart === 0 && before.kind === "quote" && (kind === "quote" || kind === "text")));
    const item = LIST.test(line);
    if (joins) {
      if (before.kind === "text") {
        const embeds = isEmbed(line) && isEmbed(lines[before.last]);
        if (embeds && apart) gaps.push({ last: before.last, next: at, insert: "\n" });
        else if (apart > 1 ? !/^(\t| {4})/.test(line) : apart === 0 && listed && flush && !item && !breaksList(lines, at)) gaps.push({ last: before.last, next: at, insert: "\n\n" });
      }
      before.last = last;
    } else parts.push({ kind, first: at, last });
    listed = kind === "text" && (item || (listed && !flush));
    at = last;
  }
  return { parts, gaps };
}

function space(text: string): ChangeSet {
  const lines = text.split("\n");
  const starts: number[] = [];
  let length = 0;
  for (const line of lines) {
    starts.push(length);
    length += line.length + 1;
  }
  const { parts, gaps } = partsOf(lines, rawBlocks(text));
  const edits: TextEdit[] = [];
  const put = (from: number, to: number, insert: string) => text.slice(from, to) !== insert && edits.push({ from, to, insert });
  const endOf = (line: number) => starts[line] + lines[line].length;
  if (parts.length) {
    put(0, starts[parts[0].first], "");
    for (const { last, next, insert } of gaps) put(endOf(last), starts[next], insert);
    parts.slice(1).forEach((part, i) => put(endOf(parts[i].last), starts[part.first], parts[i].kind === "heading" && ["text", "table", "rule"].includes(part.kind) ? "\n" : "\n\n"));
    put(endOf(parts[parts.length - 1].last), text.length, "\n");
  }
  return ChangeSet.of(edits, text.length);
}

export const applyTo = (text: string, changes: ChangeSet) => changes.apply(Text.of(text.split("\n"))).toString();

export function formatNote(text: string): ChangeSet {
  return [space, tidy].reduce((done, step) => done.compose(step(applyTo(text, done))), tidy(text));
}
