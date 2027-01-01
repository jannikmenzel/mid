import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { fold } from "../lib/places";

export interface Heading {
  pos: number;
  level: number;
  text: string;
}

export function headingsOf(state: EditorState): Heading[] {
  const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
  const found: Heading[] = [];
  tree.iterate({
    enter: ({ name, from, to }) => {
      const level = /^(?:ATX|Setext)Heading(\d)$/.exec(name)?.[1];
      if (!level) return !["Table", "FencedCode", "Paragraph"].includes(name);
      const text = plain(state.sliceDoc(from, to).replace(/^#+\s*|\s+#+\s*$|\n\s*[=-]+\s*$/g, ""));
      if (text) found.push({ pos: from, level: Number(level), text });
      return false;
    },
  });
  const top = Math.min(...found.map((heading) => heading.level));
  return found.map((heading) => ({ ...heading, level: heading.level - top }));
}

export const plain = (text: string) =>
  text
    .replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|==|`|(?<![\w\\])[*_]|[*_](?!\w))/g, "")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .trim();

export function findHeading(state: EditorState, name: string): number | null {
  const key = (text: string) => fold(plain(text)).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const wanted = key(name.split("#").pop() ?? "");
  if (name.startsWith("^")) {
    const at = state.doc.toString().search(new RegExp(`\\s\\^${name.slice(1).replace(/[^\w-]/g, "")}\\s*$`, "m"));
    return at < 0 ? null : state.doc.lineAt(at).from;
  }
  return headingsOf(state).find((heading) => key(heading.text) === wanted)?.pos ?? null;
}

export interface Spot {
  from: number;
  to: number;
  text: string;
  heading: string;
}

const MOST = 20;

export function spotsOf(state: EditorState, query: string): Spot[] {
  const wanted = query.trim().toLowerCase();
  if (wanted.length < 2) return [];
  const headings = headingsOf(state);
  const found: Spot[] = [];
  for (let n = 1; n <= state.doc.lines && found.length < MOST; n++) {
    const line = state.doc.line(n);
    const at = line.text.toLowerCase().indexOf(wanted);
    if (at < 0) continue;
    const from = Math.max(0, at - 30);
    found.push({
      from: line.from + at,
      to: line.from + at + wanted.length,
      text: `${from ? "..." : ""}${line.text.slice(from, at + 60).trim()}`,
      heading: headings.filter((heading) => heading.pos <= line.from).pop()?.text ?? "",
    });
  }
  return found;
}
