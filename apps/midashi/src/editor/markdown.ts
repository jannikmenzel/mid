import type { JSONContent } from "@tiptap/core";
import type { BlockContent, Definition, Link, List, ListItem, PhrasingContent, Root, RootContent, Table, Text } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown, gfmToMarkdown } from "mdast-util-gfm";
import { defaultHandlers, toMarkdown as write, type Handle, type Options, type State } from "mdast-util-to-markdown";
import { mathFromMarkdown, mathToMarkdown } from "mdast-util-math";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-math";
import type { Construct, Extension, State as Step, TokenizeContext } from "micromark-util-types";
import { CALLOUTS, calloutKind, DATABASE_LINK, MAX_COLUMNS, MIN_SHARE, widthOf } from "./schema";

const BLANK = "\u00a0";
const CALLOUT = new RegExp(`^\\[!(${CALLOUTS.join("|")})\\][ \\t]*(?:\\n|$)`, "i");
const DETAILS = /^<details( open(?:="")?)?>\s*<summary>([^<\n]*)<\/summary>$/;
const DATABASE = new RegExp(`^${DATABASE_LINK}([A-Za-z0-9:_-]{1,64})$`);
const WIDTHS = /^<!-- widths:(?=.*\w)( full)?((?: (?:auto|[1-9]\d{0,3}))*) -->$/;
const TOTALS = /^<!-- totals: (\[.*\]) -->$/;
const SIZED = /^([^]*)\|(\d{2,4})$/;
const COLUMNS = /^<!-- columns(?:: ([1-9]\d?(?: [1-9]\d?){1,3}))? -->$/;
const COLUMN = "<!-- column -->";
const COLUMNS_END = "<!-- /columns -->";
const CONTENTS = "[TOC]";
const DETAILS_START = /^<details[\s>]/i;
const DETAILS_END = /^<\/details>$/i;
const CONTROLS = /[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/g;
const MAIL_START = /(?<!\\)((?:\\\\)*)(<[\w.!#$%&'*+/=?^`{|}~-]*)$/;
const FRONT_MATTER = /^---[ \t]*\n(?=[^\n]*:)[^]*?\n---[ \t]*(?=\n|$)/;
const MAX_DEPTH = 40;
const MAX_CELLS = 20_000;
const MARKS = ["link", "bold", "italic", "strike"] as const;

type Mark = { type: string; attrs?: Record<string, unknown> };

class Unsupported extends Error {}

type Reader = { source: string; definitions: Map<string, Definition>; depth: number; table?: boolean; column?: boolean };

const last = <T>(items: T[]): T | undefined => items[items.length - 1];
const paragraph = (content: JSONContent[] = []): JSONContent => (content.length ? { type: "paragraph", content } : { type: "paragraph" });
const text = (value: string, marks: Mark[]): JSONContent => (marks.length ? { type: "text", text: value, marks } : { type: "text", text: value });
const hardBreak = (soft: boolean, marks: Mark[]): JSONContent => ({ type: "hardBreak", attrs: { soft }, ...(marks.length && { marks }) });
const isBlank = (content: JSONContent[]) => content.length === 1 && content[0].text === BLANK && !content[0].marks;

const unescapeHtml = (value: string) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function readInline(nodes: PhrasingContent[], reader: Reader, marks: Mark[] = []): JSONContent[] {
  const wrap = (children: PhrasingContent[], mark: Mark) => readInline(children, reader, marks.some((m) => m.type === mark.type) ? marks : [...marks, mark]);
  const link = (href: string, title: string | null | undefined, children: PhrasingContent[]) =>
    wrap(children, { type: "link", attrs: { href, title: title ?? null } });
  return nodes.flatMap((node): JSONContent[] => {
    switch (node.type) {
      case "text":
        return node.value.split("\n").flatMap((line, i) => [...(i ? [hardBreak(true, marks)] : []), ...(line ? [text(line, marks)] : [])]);
      case "strong":
        return wrap(node.children, { type: "bold" });
      case "emphasis":
        return wrap(node.children, { type: "italic" });
      case "delete":
        return wrap(node.children, { type: "strike" });
      case "inlineCode":
        return node.value ? [text(node.value, [...marks, { type: "code" }])] : [];
      case "break":
        return [hardBreak(false, marks)];
      case "html":
        if (/^<br\s*\/?>$/i.test(node.value)) return [hardBreak(false, marks)];
        throw new Unsupported();
      case "link":
        return link(node.url, node.title, node.children);
      case "linkReference": {
        const target = reader.definitions.get(node.identifier);
        if (!target) throw new Unsupported();
        return link(target.url, target.title, node.children);
      }
      case "image": {
        const sized = SIZED.exec(node.alt ?? "");
        const width = sized && widthOf(sized[2]);
        const image: JSONContent = { type: "image", attrs: { src: node.url, alt: (width ? sized[1] : node.alt) ?? null, title: node.title ?? null, ...(width && { width }) } };
        return [marks.length ? { ...image, marks } : image];
      }
      case "inlineMath": {
        const source = (reader.table ? node.value.replace(/\\([^])/g, (pair, sign) => (sign === "|" ? sign : pair)) : node.value).replace(/\s+/g, " ").trim();
        if (!source) throw new Unsupported();
        return [{ type: "tex", attrs: { source }, ...(marks.length && { marks }) }];
      }
      default:
        throw new Unsupported();
    }
  });
}

function readList(list: List, reader: Reader): JSONContent[] {
  const lists: JSONContent[] = [];
  list.children.forEach((item, index) => {
    const task = item.checked !== null && item.checked !== undefined;
    if (task && list.ordered) throw new Unsupported();
    const content = readBlocks(item.children, reader, true);
    if (!content.length) content.push(paragraph());
    if (content[0].type === "contents") content[0] = paragraph([text(CONTENTS, [])]);
    if (content[0].type !== "paragraph") throw new Unsupported();
    const type = task ? "taskList" : list.ordered ? "orderedList" : "bulletList";
    if (last(lists)?.type !== type) lists.push({ type, ...(list.ordered && { attrs: { start: (list.start ?? 1) + index } }), content: [] });
    last(lists)!.content!.push(task ? { type: "taskItem", attrs: { checked: item.checked }, content } : { type: "listItem", content });
  });
  return lists;
}

type Extras = { widths?: (number | null)[]; full?: boolean; totals?: string[] };

function readExtras(nodes: RootContent[], from: number): { extras: Extras; table: Table; end: number } | null {
  const extras: Extras = {};
  for (let i = from; i < nodes.length && i < from + 3; i++) {
    const node = nodes[i];
    if (node.type === "table" && i > from) return { extras, table: node, end: i };
    const widths = node.type === "html" && !extras.widths && WIDTHS.exec(node.value);
    const totals = node.type === "html" && !extras.totals && TOTALS.exec(node.value);
    if (widths) Object.assign(extras, { full: Boolean(widths[1]), widths: widths[2].split(" ").slice(1).map((width) => Number(width) || null) });
    else if (totals) extras.totals = readTotals(totals[1]);
    else return null;
  }
  return null;
}

function readTotals(json: string): string[] {
  try {
    const list: unknown = JSON.parse(json);
    if (Array.isArray(list) && list.every((text) => typeof text === "string")) return list;
  } catch {}
  throw new Unsupported();
}

function readTable(table: Table, reader: Reader, { widths = [], full = false, totals }: Extras = {}): JSONContent {
  const width = table.children[0].children.length;
  if ((widths.length && widths.length !== width) || (totals && totals.length !== width)) throw new Unsupported();
  if (width * table.children.length > MAX_CELLS || table.children.some((row) => row.children.length > width)) throw new Unsupported();
  return {
    type: "table",
    ...((full || totals) && { attrs: { full, foot: Boolean(totals) } }),
    content: table.children.map((row, index) => ({
      type: "tableRow",
      content: Array.from({ length: width }, (_, column) => ({
        type: index ? "tableCell" : "tableHeader",
        attrs: { align: table.align?.[column] ?? null, ...(widths[column] && { colwidth: [widths[column]] }), ...(!index && totals?.[column] && { total: totals[column] }) },
        content: [paragraph(readInline(row.children[column]?.children ?? [], { ...reader, table: true }))],
      })),
    })),
  };
}

function readDatabase([link, ...rest]: PhrasingContent[]): JSONContent | null {
  const block = link?.type === "link" && !link.title && !rest.length && DATABASE.exec(link.url)?.[1];
  if (!block || !link.children.every((child) => child.type === "text" && !child.value.includes("\n"))) return null;
  return { type: "database", attrs: { block, name: link.children.map((child) => (child as Text).value).join("") } };
}

function readBlock(node: RootContent, reader: Reader): JSONContent[] {
  switch (node.type) {
    case "paragraph": {
      const database = readDatabase(node.children);
      if (database) return [database];
      if (reader.source.slice(node.position!.start.offset, node.position!.end.offset).trim().toUpperCase() === CONTENTS && node.children[0].type === "text") return [{ type: "contents" }];
      const [only] = node.children;
      if (node.children.length === 1 && only.type === "inlineMath" && only.value.trim() && !only.value.includes("$") && reader.source.startsWith("$$", only.position!.start.offset)) return [{ type: "texBlock", attrs: { source: only.value.trim() } }];
      const content = readInline(node.children, reader);
      return [isBlank(content) ? paragraph() : paragraph(content)];
    }
    case "heading": {
      const content = readInline(node.children, reader);
      return [{ type: "heading", attrs: { level: node.depth }, ...(content.length && { content }) }];
    }
    case "thematicBreak":
      return [{ type: "horizontalRule" }];
    case "math":
      if (node.meta || !/\n[^]*\$\$[ \t]*$/.test(reader.source.slice(node.position!.start.offset, node.position!.end.offset))) throw new Unsupported();
      return [{ type: "texBlock", attrs: { source: node.value } }];
    case "code": {
      const language = [node.lang, node.meta].filter(Boolean).join(" ") || null;
      return [{ type: "codeBlock", attrs: { language }, ...(node.value && { content: [text(node.value, [])] }) }];
    }
    case "blockquote": {
      const start = node.children[0];
      const from = start?.position?.start.offset;
      const callout = start?.type === "paragraph" && from !== undefined && CALLOUT.exec(reader.source.slice(from, start.position!.end.offset));
      if (!callout) return [{ type: "blockquote", content: orBlank(readBlocks(node.children, reader, true)) }];
      const rest = readInline(start.children, reader).slice(2);
      const content = [...(rest.length ? [paragraph(rest)] : []), ...readBlocks(node.children.slice(1), reader, true)];
      return [{ type: "callout", attrs: { kind: callout[1].toLowerCase() }, content: orBlank(content) }];
    }
    case "list":
      return readList(node, reader);
    case "table":
      return [readTable(node, reader)];
    default:
      throw new Unsupported();
  }
}

const raw = (source: string): JSONContent => ({ type: "raw", content: [text(withoutBlankEnd(source), [])] });

function withoutBlankEnd(source: string): string {
  const end = source.trimEnd().length;
  const line = source.indexOf("\n", end);
  return line < 0 ? source : source.slice(0, line);
}

const orBlank = (content: JSONContent[]) => (content.length ? content : [paragraph()]);

function detailsEnd(nodes: RootContent[], start: number): number {
  let depth = 0;
  for (let i = start; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.type !== "html") continue;
    if (DETAILS_START.test(node.value) && !/<\/details>$/i.test(node.value.trimEnd())) depth++;
    else if (DETAILS_END.test(node.value) && --depth === 0) return i;
  }
  return -1;
}

function readColumns(nodes: RootContent[], start: number, reader: Reader): { block: JSONContent; end: number } {
  const marker = (node: RootContent, text: string) => node.type === "html" && node.value === text;
  const end = nodes.findIndex((node, i) => i > start && marker(node, COLUMNS_END));
  const shares = COLUMNS.exec((nodes[start] as { value: string }).value)![1]?.split(" ").map(Number);
  if (end < 0) throw new Unsupported();
  const parts: RootContent[][] = [[]];
  for (const node of nodes.slice(start + 1, end)) {
    if (marker(node, COLUMN)) parts.push([]);
    else last(parts)!.push(node);
  }
  if (parts.length < 2 || parts.length > MAX_COLUMNS || (shares && (shares.length !== parts.length || shares.some((share) => share < MIN_SHARE)))) throw new Unsupported();
  return { end, block: { type: "columns", content: parts.map((part, i) => ({ type: "column", attrs: { share: shares?.[i] ?? null }, content: orBlank(readBlocks(part, { ...reader, column: true }, false)) })) } };
}

function readBlocks(nodes: RootContent[], outer: Reader, nested: boolean): JSONContent[] {
  const reader = { ...outer, depth: outer.depth + 1 };
  if (reader.depth > MAX_DEPTH) throw new Unsupported();
  const blocks: JSONContent[] = [];
  const read: { list: boolean; from: number; at: number }[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    let end = i;
    const line = reader.source.lastIndexOf("\n", node.position!.start.offset! - 1) + 1;
    const before = nodes[i - 1]?.position!.end.offset ?? 0;
    const indent = /^\s*/.exec(reader.source.slice(Math.max(line, before)))![0];
    const from = line < before || /^(\t| {4}| {1,3}\t)/.test(indent) ? Math.max(line, before) + indent.length : line;
    const at = blocks.length;
    try {
      const details = node.type === "html" && DETAILS.exec(node.value);
      const table = node.type === "html" ? readExtras(nodes, i) : null;
      if (details) {
        const closing = detailsEnd(nodes, i);
        if (closing < 0 || /&(?!amp;|lt;|gt;)#?\w+;/.test(details[2])) {
          end = Math.max(i, closing);
          throw new Unsupported();
        }
        end = closing;
        const title = unescapeHtml(details[2]);
        blocks.push({
          type: "details",
          attrs: { open: Boolean(details[1]) },
          content: [
            { type: "detailsSummary", ...(title && { content: [text(title, [])] }) },
            { type: "detailsContent", content: orBlank(readBlocks(nodes.slice(i + 1, closing), reader, true)) },
          ],
        });
      } else if (table) {
        end = table.end;
        blocks.push(readTable(table.table, reader, table.extras));
      } else if (!nested && !reader.column && node.type === "html" && COLUMNS.test(node.value)) {
        const closing = nodes.findIndex((other, at) => at > i && other.type === "html" && other.value === COLUMNS_END);
        end = Math.max(i, closing);
        blocks.push(readColumns(nodes, i, reader).block);
      } else {
        blocks.push(...readBlock(node, reader));
      }
    } catch (error) {
      if (nested || !(error instanceof Unsupported)) throw error;
      let start = { list: node.type === "list", from, at };
      while (/[ \t]/.test(reader.source[start.from]) && last(read)?.list) start = read.pop()!;
      blocks.splice(start.at, blocks.length, raw(reader.source.slice(start.from, nodes[end].position!.end.offset)));
      read.push(start);
      i = end;
      continue;
    }
    read.push({ list: node.type === "list", from, at });
    i = end;
  }
  return blocks;
}

const DOLLAR = 36;
const FORMULA = /[\\^_{}]/;
const LETTER = /[\p{L}\p{N}]/u;
const isLetter = (code: number | null) => code !== null && code > 0 && LETTER.test(String.fromCharCode(code));
const formulas = mathToMarkdown();
const mathHandler = Object.assign(
  ((node, parent, state, info) => {
    const written: string = formulas.handlers!.inlineMath!(node, parent, state, info);
    const joined = !written.startsWith("$$") && !FORMULA.test(written) && (LETTER.test(info.before) || LETTER.test(info.after));
    return joined ? `$${written}$` : written;
  }) as Handle,
  { peek: () => "$" },
);
const strictMath: Extension = (() => {
  const { flow, text } = math();
  const known = text![DOLLAR] as Construct;
  const tokenize: Construct["tokenize"] = function (this: TokenizeContext, effects, ok, nok) {
    const start = this.now();
    const { previous } = this;
    const done: Step = (code) => {
      const written = this.sliceSerialize({ start, end: this.now() });
      const joined = !FORMULA.test(written) && (isLetter(previous) || isLetter(code));
      const money = !written.startsWith("$$") && (/^\$\s|\s\$$/.test(written) || (code !== null && code >= 48 && code <= 57) || joined);
      return money ? nok(code) : ok(code);
    };
    return known.tokenize.call(this, effects, done, nok);
  };
  return { flow, text: { [DOLLAR]: { ...known, tokenize } } };
})();

const READERS = [...gfmFromMarkdown(), mathFromMarkdown()].map(({ transforms: _, ...reader }) => reader);

function parse(source: string): Root {
  return fromMarkdown(source, { extensions: [gfm({ singleTilde: false }), strictMath], mdastExtensions: READERS });
}

export function fromMd(markdown: string): JSONContent {
  const page = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  try {
    const front = FRONT_MATTER.exec(page)?.[0];
    const blocks = readPage(page.slice(front?.length ?? 0));
    return { type: "doc", content: front ? [raw(front), ...blocks] : orBlank(blocks) };
  } catch {
    return { type: "doc", content: [raw(page)] };
  }
}

function readPage(source: string): JSONContent[] {
  const root = parse(source);
  const definitions = new Map<string, Definition>();
  for (const node of root.children) if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
  return readBlocks(root.children, { source, definitions, depth: 0 }, false);
}

type Run = { node: JSONContent; marks: Mark[] };

const same = (a: Mark | undefined, b: Mark | undefined) =>
  a?.type === b?.type && (a?.attrs?.href ?? null) === (b?.attrs?.href ?? null) && (a?.attrs?.title ?? null) === (b?.attrs?.title ?? null);
const markOf = (run: Run, type: string) => run.marks.find((mark) => mark.type === type);

function mergeText(nodes: PhrasingContent[]): PhrasingContent[] {
  const merged: PhrasingContent[] = [];
  for (const node of nodes) {
    const previous = last(merged);
    if (node.type === "text" && previous?.type === "text") previous.value += node.value;
    else if (node.type === "inlineCode" && previous?.type === "inlineCode") previous.value += node.value;
    else if (node.type === "inlineMath" && previous?.type === "inlineMath") previous.value += ` ${node.value}`;
    else merged.push(node);
  }
  return merged;
}

function writeLeaf({ node, marks }: Run, inTable: boolean): PhrasingContent {
  if (node.type === "tex") {
    const source = String(node.attrs?.source ?? "").replace(/\s+/g, " ").trim();
    return { type: "inlineMath", value: inTable ? source.replace(/\\([^])|\|/g, (part, sign) => (part === "|" ? "\\|" : sign === "|" ? "\\Vert " : part)).trim() : source };
  }
  if (node.type === "image") return { type: "image", url: node.attrs?.src ?? "", alt: node.attrs?.width ? `${node.attrs.alt ?? ""}|${node.attrs.width}` : (node.attrs?.alt ?? null), title: node.attrs?.title ?? null };
  if (node.type === "hardBreak") {
    if (inTable) return { type: "html", value: "<br>" };
    return node.attrs?.soft ? { type: "text", value: "\n" } : { type: "break" };
  }
  const code = marks.some((mark) => mark.type === "code") && !(inTable && node.text!.includes("\\|"));
  return code ? { type: "inlineCode", value: node.text ?? "" } : { type: "text", value: node.text ?? "" };
}

function writeRuns(runs: Run[], depth: number, inTable: boolean): PhrasingContent[] {
  if (depth === MARKS.length) return mergeText(runs.map((run) => writeLeaf(run, inTable)));
  const type = MARKS[depth];
  const out: PhrasingContent[] = [];
  for (let i = 0; i < runs.length; ) {
    const mark = markOf(runs[i], type);
    let end = i + 1;
    while (end < runs.length && same(markOf(runs[end], type), mark)) end++;
    const children = writeRuns(runs.slice(i, end), depth + 1, inTable);
    if (!mark) out.push(...children);
    else if (type === "link") out.push({ type: "link", url: String(mark.attrs?.href ?? ""), title: (mark.attrs?.title as string) ?? null, children: children as never });
    else out.push({ type: type === "bold" ? "strong" : type === "italic" ? "emphasis" : "delete", children });
    i = end;
  }
  return mergeText(out);
}

const EMPHASIS = ["bold", "italic", "strike"];

function looseSpaces(runs: Run[]): Run[] {
  const plain = (run: Run, type: string) => run.node.type === "hardBreak" || (type !== "link" && run.node.type === "text" && !run.node.text!.trim() && !markOf(run, "code"));
  const split = runs.flatMap((run) => {
    if (run.node.type !== "text" || markOf(run, "code") || !run.marks.some((mark) => EMPHASIS.includes(mark.type))) return [run];
    const value = run.node.text!;
    const rest = value.trimStart();
    const middle = rest.trimEnd();
    return [value.slice(0, value.length - rest.length), middle, rest.slice(middle.length)].filter(Boolean).map((value) => ({ node: { type: "text", text: value }, marks: run.marks }));
  });
  for (const type of MARKS) {
    const loose = new Set<number>();
    split.forEach((run, i) => {
      const mark = markOf(run, type);
      if (!mark || !plain(run, type)) return;
      const within = (other?: Run) => Boolean(other && markOf(other, type) && MARKS.slice(0, MARKS.indexOf(type) + 1).every((outer) => same(markOf(other, outer), markOf(run, outer))));
      let before = i;
      let after = i;
      while (within(split[before]) && plain(split[before], type)) before--;
      while (within(split[after]) && plain(split[after], type)) after++;
      if (!within(split[before]) || !within(split[after])) loose.add(i);
    });
    loose.forEach((i) => (split[i] = { ...split[i], marks: split[i].marks.filter((mark) => mark.type !== type) }));
  }
  return split;
}

function splitLinks(runs: Run[]): Run[] {
  const literal = runs.map((run) => (!markOf(run, "link") ? "\n" : run.node.type === "tex" ? run.node.attrs?.source : markOf(run, "code") ? run.node.text : "\n")).join("");
  return literal.includes("]:") ? runs.map((run) => (run.node.type === "hardBreak" ? { ...run, marks: run.marks.filter(({ type }) => type !== "link") } : run)) : runs;
}

function writeInline(content: JSONContent[] = [], { inTable = false, breaks = true } = {}): PhrasingContent[] {
  const runs: Run[] = content.flatMap((node): Run[] => {
    const marks = (node.marks ?? []) as Mark[];
    if (node.type === "hardBreak" && !breaks) return [{ node: { type: "text", text: " " }, marks }];
    if (node.type === "tex" && !String(node.attrs?.source ?? "").trim()) return [];
    if (node.type !== "text") return [{ node, marks }];
    if (marks.some((mark) => mark.type === "code")) return [{ node: { type: "text", text: node.text!.replace(/(?<!\s)\s*\n\s*/g, " ") }, marks }];
    return node.text!.replace(CONTROLS, "").split("\n").flatMap((line, i) => [
      ...(i ? [{ node: breaks ? hardBreak(true, []) : { type: "text", text: " " }, marks }] : []),
      ...(line ? [{ node: { type: "text", text: line }, marks }] : []),
    ]);
  });
  while (inTable && runs.length && runs[0].node.type === "text" && !markOf(runs[0], "code")) {
    const trimmed = runs[0].node.text!.replace(/^[ \t]+/, "");
    if (trimmed) {
      runs[0] = { ...runs[0], node: { type: "text", text: trimmed } };
      break;
    }
    runs.shift();
  }
  while (runs.length) {
    const { node, marks } = last(runs)!;
    if (node.type === "text" && !marks.some((mark) => mark.type === "code")) {
      const trimmed = node.text!.replace(/(?<![ \t])[ \t]+$/, "");
      if (trimmed === node.text) break;
      runs.pop();
      if (trimmed) {
        runs.push({ node: { type: "text", text: trimmed }, marks });
        break;
      }
    } else if (node.type === "hardBreak") runs.pop();
    else break;
  }
  return writeRuns(looseSpaces(splitLinks(runs)), 0, inTable);
}

function tableGrid(table: JSONContent): (JSONContent | null)[][] {
  const rows: (JSONContent | null)[][] = (table.content ?? []).map(() => []);
  (table.content ?? []).forEach((row, y) => {
    let x = 0;
    for (const cell of row.content ?? []) {
      while (rows[y][x] !== undefined) x++;
      const right = x + Math.min(cell.attrs?.colspan ?? 1, 100);
      const bottom = Math.min(y + (cell.attrs?.rowspan ?? 1), rows.length);
      for (let i = y; i < bottom; i++) for (let j = x; j < right; j++) rows[i][j] = i === y && j === x ? cell : null;
      x = right;
    }
  });
  const width = Math.max(0, ...rows.map((row) => row.length));
  return rows.map((row) => Array.from({ length: width }, (_, x) => row[x] ?? null));
}

function tableWidths(rows: (JSONContent | null)[][], full: boolean): RootContent[] {
  const widths = (rows[0] ?? []).map((_, column) => {
    for (const row of rows) {
      let start = column;
      while (start > 0 && !row[start]) start--;
      const width = Math.round(row[start]?.attrs?.colwidth?.[column - start] ?? 0);
      if (width > 0) return Math.min(width, 9999);
    }
    return null;
  });
  const parts = [...(full ? ["full"] : []), ...(widths.some(Boolean) ? widths.map((width) => width ?? "auto") : [])];
  return parts.length ? [{ type: "html", value: `<!-- widths: ${parts.join(" ")} -->` }] : [];
}

function tableTotals([head = []]: (JSONContent | null)[][]): RootContent[] {
  const totals = head.map((cell) => String(cell?.attrs?.total ?? "").replace(/\s+/g, " "));
  return [{ type: "html", value: `<!-- totals: ${JSON.stringify(totals).replace(/>/g, "\\u003e")} -->` }];
}

function writeItem(node: JSONContent): ListItem {
  const children = (node.content ?? []).flatMap(writeBlock) as BlockContent[];
  return {
    type: "listItem",
    checked: node.type === "taskItem" ? Boolean(node.attrs?.checked) : null,
    spread: children.some((child, i) => (i ? child.type !== "list" : child.type !== "paragraph")),
    children,
  };
}

const isEmpty = (children: RootContent[]) => {
  const [only] = children;
  return children.length === 1 && only.type === "paragraph" && only.children.length === 1 && only.children[0].type === "text" && only.children[0].value === BLANK;
};

function writeBlock(node: JSONContent): RootContent[] {
  const inner = () => (node.content ?? []).flatMap(writeBlock) as BlockContent[];
  switch (node.type) {
    case "paragraph": {
      const children = writeInline(node.content);
      return [{ type: "paragraph", children: children.length ? children : [{ type: "text", value: BLANK }] }];
    }
    case "heading":
      return [{ type: "heading", depth: node.attrs?.level ?? 1, children: writeInline(node.content, { breaks: false }) }];
    case "horizontalRule":
      return [{ type: "thematicBreak" }];
    case "codeBlock": {
      const [lang, ...meta] = String(node.attrs?.language ?? "").trim().split(/\s+/);
      return [{ type: "code", lang: lang || null, meta: meta.join(" ") || null, value: plainText(node) }];
    }
    case "blockquote": {
      const children = inner();
      return [{ type: "blockquote", children: isEmpty(children) ? [] : children }];
    }
    case "callout": {
      const children = inner();
      const marker = { type: "html", value: `[!${calloutKind(node.attrs?.kind)}]` } as const;
      return [{ type: "blockquote", children: [marker, ...(isEmpty(children) ? [] : children)] }];
    }
    case "bulletList":
    case "taskList":
    case "orderedList": {
      const ordered = node.type === "orderedList";
      return [{ type: "list", ordered, start: ordered ? (node.attrs?.start ?? 1) : null, spread: false, children: (node.content ?? []).map(writeItem) }];
    }
    case "table": {
      const rows = tableGrid(node);
      return [
        ...tableWidths(rows, Boolean(node.attrs?.full)),
        ...(node.attrs?.foot ? tableTotals(rows) : []),
        {
          type: "table",
          align: (rows[0] ?? []).map((cell) => cell?.attrs?.align ?? null),
          children: rows.map((row) => ({
            type: "tableRow",
            children: row.map((cell) => ({
              type: "tableCell",
              children: writeInline(cell?.content?.[0]?.content, { inTable: true }),
            })),
          })),
        },
      ];
    }
    case "details": {
      const [summary, body] = node.content ?? [];
      const children = (body?.content ?? []).flatMap(writeBlock);
      const title = escapeHtml(plainText(summary ?? {}).replace(/\s+/g, " ").trim());
      return [
        { type: "html", value: `<details${node.attrs?.open ? " open" : ""}>\n<summary>${title}</summary>` },
        ...(isEmpty(children) ? [] : children),
        { type: "html", value: "</details>" },
      ];
    }
    case "database": {
      const name = String(node.attrs?.name ?? "").replace(/\s+/g, " ").trim();
      return [{ type: "paragraph", children: [{ type: "link", url: `${DATABASE_LINK}${node.attrs?.block}`, title: null, children: name ? [{ type: "text", value: name }] : [] }] }];
    }
    case "contents":
      return [{ type: "html", value: CONTENTS }];
    case "texBlock":
      return [{ type: "math", value: String(node.attrs?.source ?? "") }];
    case "columns": {
      const columns = node.content ?? [];
      const shares = columns.map((column) => column.attrs?.share);
      return [
        { type: "html", value: `<!-- columns${shares.every(Boolean) ? `: ${shares.join(" ")}` : ""} -->` },
        ...columns.flatMap((column, i) => {
          const children = (column.content ?? []).flatMap(writeBlock);
          return [...(i ? [{ type: "html", value: COLUMN } as const] : []), ...(isEmpty(children) ? [] : children)];
        }),
        { type: "html", value: COLUMNS_END },
      ];
    }
    case "raw": {
      const value = plainText(node);
      return value.trim() ? [{ type: "html", value }] : [];
    }
    default:
      throw new Error(`Unknown block ${node.type}`);
  }
}

const plainText = (node: JSONContent): string => (node.content ?? []).map((child) => child.text ?? (child.type === "hardBreak" ? "\n" : "")).join("");

const webOnly = (node: Link, state: State): State => (/^https?:/i.test(node.url) ? state : { ...state, options: { ...state.options, resourceLink: true } });
const writeLink: Handle = (node, parent, state, info) => defaultHandlers.link(node, parent, webOnly(node, state), info);
const linkHandler = Object.assign(writeLink, { peek: ((node, parent, state) => defaultHandlers.link.peek(node, parent, webOnly(node, state))) as Handle });

const OPTIONS: Options = {
  bullet: "-",
  bulletOther: "*",
  rule: "-",
  emphasis: "*",
  strong: "*",
  fences: true,
  listItemIndent: "one",
  join: [(left, right) => (left.type === "html" || right.type === "html" ? 1 : undefined)],
  extensions: [gfmToMarkdown({ tablePipeAlign: false }), formulas],
  handlers: {
    link: linkHandler,
    inlineMath: mathHandler,
    text: (node, parent, state, info) => {
      const plain = defaultHandlers.text(node, parent, state, info);
      const written = /[`$*~]/.test(info.after) ? plain.replace(MAIL_START, "$1\\$2") : plain;
      if (info.before.endsWith("$") && /^\d/.test(written)) return `&#x3${written[0]};${written.slice(1)}`;
      const inMark = parent && ["emphasis", "strong", "delete"].includes(parent.type);
      const value = (inMark ? written.replace(/(?<!\\)((?:\\\\)*)_/g, "$1\\_").replace(/^@/, "\\@") : written).replace(/(?<!\\)(\\*)\u00a0/g, (_, slashes) => `${slashes}${slashes.length % 2 ? "\\" : ""}&nbsp;`);
      return state.stack.includes("label") ? value.replace(/(?<!\\)(:(?=\/\/)|(?<=www)\.|@)/gi, "\\$1") : value;
    },
  },
};

export function toMd(doc: JSONContent): string {
  const children = (doc.content ?? []).flatMap(writeBlock);
  while (children.length && isEmpty(children.slice(-1))) children.pop();
  return write({ type: "root", children } as Root, OPTIONS);
}
