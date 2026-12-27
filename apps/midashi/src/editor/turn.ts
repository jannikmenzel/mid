import type { Editor, JSONContent } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { BLOCKS, type Block } from "./blocks";

const LISTS: Record<string, { list: string; item: string }> = {
  tasks: { list: "taskList", item: "taskItem" },
  bullets: { list: "bulletList", item: "listItem" },
  numbers: { list: "orderedList", item: "listItem" },
};
const SAME: Record<string, string> = { paragraph: "text", details: "toggle", callout: "callout", blockquote: "quote", codeBlock: "code" };
const TARGETS = ["text", "h1", "h2", "h3", ...Object.keys(LISTS), "toggle", "callout", "quote", "code"];
const TEXT = ["paragraph", "heading", "codeBlock", "text", "hardBreak", "taskList", "taskItem", "bulletList", "orderedList", "listItem", "details", "detailsSummary", "detailsContent", "callout", "blockquote"];

const paragraph = (content: JSONContent[] = []): JSONContent => (content.length ? { type: "paragraph", content } : { type: "paragraph" });
const hasText = (node: JSONContent) => Boolean(node.content?.length);
const isPlain = (node: JSONContent) => (node.content ?? []).every((part) => ["text", "hardBreak"].includes(part.type!) && !part.marks?.some((mark) => ["link", "code"].includes(mark.type)));
const onlyText = (node: JSONContent): boolean => TEXT.includes(node.type!) && (node.content ?? []).every(onlyText);
const oneLine = (content: JSONContent[] = []) => content.map((part) => (part.type === "hardBreak" ? { type: "text", text: " ", ...(part.marks && { marks: part.marks }) } : part));
const flat = (node: JSONContent) => oneLine(node.content).map((part) => part.text ?? "").join("");

export function kindOf(node: JSONContent): string | null {
  if (node.type === "heading") return `h${node.attrs?.level}`;
  return Object.keys(LISTS).find((id) => LISTS[id].list === node.type) ?? SAME[node.type!] ?? null;
}

function partsOf(node: JSONContent): JSONContent[] {
  const content = node.content ?? [];
  switch (node.type) {
    case "paragraph":
      return [node];
    case "heading":
      return [paragraph(content)];
    case "codeBlock":
      return content.map((part) => part.text ?? "").join("").split("\n").map((line) => paragraph(line ? [{ type: "text", text: line }] : []));
    case "details": {
      const [summary, body] = content;
      return [...(hasText(summary) ? [paragraph(summary.content)] : []), ...(body.content ?? [])];
    }
    case "callout":
    case "blockquote":
      return content;
    default:
      return content.flatMap((item) => item.content ?? []);
  }
}

function itemsOf(node: JSONContent): JSONContent[][] {
  if (LISTS[kindOf(node) ?? ""]) return (node.content ?? []).map((item) => item.content ?? []);
  const items: JSONContent[][] = [];
  for (const part of partsOf(node)) {
    if (part.type === "paragraph" || part.type === "heading") items.push([paragraph(part.content)]);
    else if (items.length) items[items.length - 1].push(part);
    else items.push([paragraph(), part]);
  }
  return items;
}

function linesOf(node: JSONContent): string[] {
  if (["paragraph", "heading", "codeBlock", "detailsSummary"].includes(node.type!)) return (node.content ?? []).map((part) => part.text ?? "\n").join("").split("\n");
  return (node.content ?? []).flatMap(linesOf);
}

function turned(node: JSONContent, id: string): JSONContent[] | null {
  const list = LISTS[id];
  if (list) return [{ type: list.list, content: itemsOf(node).map((content) => ({ type: list.item, content })) }];
  if (id === "code") {
    if (!onlyText(node)) return null;
    const text = linesOf(node).join("\n");
    return [{ type: "codeBlock", ...(text && { content: [{ type: "text", text }] }) }];
  }
  const parts = partsOf(node);
  const [first, ...rest] = parts;
  if (id === "text") return parts;
  if (id === "callout" || id === "quote") return [{ type: id === "quote" ? "blockquote" : id, content: parts }];
  const titled = first.type === "paragraph" || first.type === "heading";
  if (id === "toggle") {
    const text = titled && isPlain(first) ? flat(first) : "";
    const body = text ? rest : parts;
    return [
      {
        type: "details",
        attrs: { open: true },
        content: [
          { type: "detailsSummary", ...(text && { content: [{ type: "text", text }] }) },
          { type: "detailsContent", content: body.length ? body : [paragraph()] },
        ],
      },
    ];
  }
  return titled ? [{ type: "heading", attrs: { level: Number(id[1]) }, content: oneLine(first.content) }, ...rest] : null;
}

function nodesFor(editor: Editor, pos: number, id: string) {
  const node = editor.state.doc.nodeAt(pos);
  if (!node || !kindOf(node.toJSON())) return null;
  try {
    const nodes = turned(node.toJSON(), id)?.map((part) => editor.schema.nodeFromJSON(part));
    nodes?.forEach((part) => part.check());
    return nodes?.length ? { nodes, end: pos + node.nodeSize } : null;
  } catch {
    return null;
  }
}

export const turnsAt = (editor: Editor, pos: number): Block[] => BLOCKS.filter((block) => TARGETS.includes(block.id) && nodesFor(editor, pos, block.id));

export function turnInto(editor: Editor, pos: number, id: string): boolean {
  const node = editor.state.doc.nodeAt(pos);
  if (!node || kindOf(node.toJSON()) === id) return false;
  const next = nodesFor(editor, pos, id);
  if (!next) return false;
  const tr = editor.state.tr.replaceWith(pos, next.end, next.nodes);
  tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}
