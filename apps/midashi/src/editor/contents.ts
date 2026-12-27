import type { Editor } from "@tiptap/core";
import type { Node, ResolvedPos } from "@tiptap/pm/model";
import { TextSelection, type Transaction } from "@tiptap/pm/state";

export interface Heading {
  pos: number;
  level: number;
  text: string;
}

export function headingsOf(doc: Node): Heading[] {
  const list: Heading[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const text = node.textBetween(0, node.content.size, " ", (leaf) => (leaf.type.name === "tex" ? String(leaf.attrs.source) : " ")).replace(/\s+/g, " ").trim();
      if (text) list.push({ pos, level: node.attrs.level, text });
    }
    return !node.isTextblock;
  });
  const top = Math.min(...list.map(({ level }) => level));
  return list.map((heading) => ({ ...heading, level: heading.level - top }));
}

export function openAround(tr: Transaction, $pos: ResolvedPos) {
  for (let depth = $pos.depth; depth > 0; depth--) if ($pos.node(depth).type.name === "details" && !$pos.node(depth).attrs.open) tr.setNodeAttribute($pos.before(depth), "open", true);
}

export function jumpTo(editor: Editor, pos: number) {
  const { doc, tr } = editor.state;
  if (doc.nodeAt(pos)?.type.name !== "heading") return;
  openAround(tr, doc.resolve(pos));
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)));
  const dom = editor.view.nodeDOM(pos);
  requestAnimationFrame(() => dom instanceof HTMLElement && dom.scrollIntoView?.({ block: "start" }));
}
