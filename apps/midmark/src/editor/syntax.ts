import type { Input } from "@lezer/common";
import type { BlockContext, Element, InlineContext, Line, MarkdownConfig } from "@lezer/markdown";
import { styleTags, tags } from "@lezer/highlight";

const DOLLAR = 36;
const BACKSLASH = 92;
const SPACE = /\s/;
const LETTER = /^\p{L}/u;
const WORD = /[\p{L}\p{N}_/-]/u;

export const FRONT_OPEN = /^\uFEFF?---\s*$/;
const FRONT_KEY = /^[\p{L}\p{N}_ ."'-]+:/u;

const HighlightDelimiter = { resolve: "Highlight", mark: "HighlightMark" };

function parseMath(cx: InlineContext, next: number, pos: number): number {
  if (next !== DOLLAR) return -1;
  const text = cx.slice(pos, cx.end);
  if (text.startsWith("$$")) {
    const end = text.indexOf("$$", 2);
    return end < 0 || !text.slice(2, end).trim() ? -1 : cx.addElement(cx.elt("BlockMath", pos, pos + end + 2));
  }
  if (!text[1] || SPACE.test(text[1])) return -1;
  for (let i = 1; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === BACKSLASH) i++;
    else if (text[i] === "\n" && /^\n\s*(?:\n|$)/.test(text.slice(i))) return -1;
    else if (code === DOLLAR) return SPACE.test(text[i - 1]) || (/\d/.test(text[i + 1] ?? "") && !/[\\^_]/.test(text.slice(1, i))) ? -1 : cx.addElement(cx.elt("InlineMath", pos, pos + i + 1));
  }
  return -1;
}

function parseWiki(cx: InlineContext, next: number, pos: number): number {
  const embed = next === 33;
  const start = embed ? pos + 1 : pos;
  if (cx.slice(start, Math.min(cx.end, start + 2)) !== "[[") return -1;
  const text = cx.slice(start + 2, cx.end);
  const end = text.indexOf("]]");
  if (end < 1 || /[\n[]/.test(text.slice(0, end))) return -1;
  return cx.addElement(cx.elt(embed ? "Embed" : "WikiLink", pos, start + end + 4));
}

function parseBox(cx: InlineContext, next: number, pos: number): number {
  if (next !== 91 || (pos > cx.offset && !/[\s|]/.test(cx.slice(pos - 1, pos)))) return -1;
  const found = /^\[ *(?:[xX] *)?\](?=\s|\||$)/.exec(cx.slice(pos, cx.end));
  return found ? cx.addElement(cx.elt("Box", pos, pos + found[0].length)) : -1;
}

function parseTag(cx: InlineContext, next: number, pos: number): number {
  if (next !== 35 || (pos > cx.offset && !SPACE.test(cx.slice(pos - 1, pos)))) return -1;
  const text = cx.slice(pos + 1, cx.end);
  let end = 0;
  for (const char of text) {
    if (!WORD.test(char)) break;
    end += char.length;
  }
  return end > 1 && LETTER.test(text) ? cx.addElement(cx.elt("Tag", pos, pos + 1 + end)) : -1;
}

function parseComment(cx: InlineContext, next: number, pos: number): number {
  if (next !== 37 || cx.char(pos + 1) !== 37) return -1;
  const end = cx.slice(pos + 2, cx.end).indexOf("%%");
  return end < 0 ? -1 : cx.addElement(cx.elt("Aside", pos, pos + end + 4));
}

function parseBlockMath(cx: BlockContext, line: Line): boolean {
  if (!line.text.startsWith("$$", line.pos)) return false;
  const from = cx.lineStart + line.pos;
  const open = /^\$+/.exec(line.text.slice(line.pos))![0];
  const same = line.text.indexOf(open, line.pos + open.length);
  if (same >= 0) {
    if (line.text.slice(same + open.length).trim() || same === line.pos + open.length) return false;
    const to = cx.lineStart + same + open.length;
    cx.nextLine();
    cx.addElement(cx.elt("BlockMath", from, to));
    return true;
  }
  const marks: Element[] = [];
  const depth = cx.depth;
  let to = cx.lineStart + line.text.length;
  while (cx.nextLine() && cx.depth >= depth) {
    marks.push(...line.markers);
    to = cx.lineStart + line.text.length;
    const end = line.text.indexOf("$$", line.pos);
    if (end >= 0) {
      to = cx.lineStart + end + 2;
      cx.nextLine();
      break;
    }
  }
  cx.addElement(cx.elt("BlockMath", from, to, marks));
  return true;
}

function parseFront(cx: BlockContext, line: Line): boolean {
  if (cx.lineStart !== 0 || !FRONT_OPEN.test(line.text) || !FRONT_KEY.test(cx.peekLine())) return false;
  const { input } = cx as unknown as { input: Input };
  const closed = /\n---[^\S\n]*(?:\n|$)/.test(input.read(0, input.length));
  let to = line.text.length;
  while (cx.nextLine()) {
    if (!closed && !line.text.trim()) break;
    to = cx.lineStart + line.text.length;
    if (!/^---\s*$/.test(line.text)) continue;
    cx.nextLine();
    break;
  }
  cx.addElement(cx.elt("FrontMatter", 0, to));
  return true;
}

export const notesSyntax: MarkdownConfig = {
  defineNodes: [{ name: "BlockMath", block: true }, "InlineMath", "WikiLink", "Embed", "Box", "Tag", "Aside", "Highlight", "HighlightMark", { name: "FrontMatter", block: true }],
  props: [styleTags({ FrontMatter: tags.content })],
  parseBlock: [
    { name: "FrontMatter", parse: parseFront, before: "HorizontalRule" },
    { name: "BlockMath", parse: parseBlockMath, before: "FencedCode", endLeaf: (_, line, leaf) => leaf.content.split("$$").length % 2 === 1 && line.text.startsWith("$$", line.pos) && line.text.indexOf("$$", line.pos + 2) < 0 },
  ],
  parseInline: [
    { name: "InlineMath", parse: parseMath, before: "Escape" },
    { name: "WikiLink", parse: parseWiki, before: "Link" },
    { name: "Box", parse: parseBox, before: "Link" },
    { name: "Aside", parse: parseComment, before: "Emphasis" },
    { name: "Tag", parse: parseTag, before: "Emphasis" },
    {
      name: "Highlight",
      before: "Emphasis",
      parse(cx, next, pos) {
        if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1;
        const before = cx.slice(Math.max(cx.offset, pos - 1), pos);
        const after = cx.slice(pos + 2, Math.min(cx.end, pos + 3));
        return cx.addDelimiter(HighlightDelimiter, pos, pos + 2, Boolean(after) && !SPACE.test(after), Boolean(before) && !SPACE.test(before));
      },
    },
  ],
};
