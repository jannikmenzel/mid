import type { Editor } from "@tiptap/core";
import { NodeSelection, Selection } from "@tiptap/pm/state";
import { isBlankColumn, takeOut } from "./columns";
import { firstTotal, readColumns } from "./totals";

export function currentBlock(editor: Editor): number | null {
  const { $from } = editor.state.selection;
  if ($from.depth > 2 && $from.node(1).type.name === "columns") return $from.before(3);
  return $from.depth ? $from.before(1) : editor.state.selection instanceof NodeSelection ? $from.pos : null;
}

export function moveBlock(editor: Editor, pos: number, step: -1 | 1): boolean {
  const { doc, tr, selection } = editor.state;
  const node = doc.nodeAt(pos);
  if (!node) return false;
  const $pos = doc.resolve(pos);
  const other = $pos.parent.maybeChild($pos.index() + step);
  if (!other) return false;
  const target = step < 0 ? pos - other.nodeSize : pos + other.nodeSize;
  tr.delete(pos, pos + node.nodeSize).insert(target, node);
  if (selection.from >= pos && selection.to <= pos + node.nodeSize) {
    const shift = target - pos;
    const moved = Object.entries(selection.toJSON()).map(([key, value]) => [key, typeof value === "number" ? value + shift : value]);
    tr.setSelection(Selection.fromJSON(tr.doc, Object.fromEntries(moved)));
  }
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

export function moveTo(editor: Editor, from: number, to: number): boolean {
  const { doc, tr } = editor.state;
  const node = doc.nodeAt(from);
  if (!node || (to >= from && to <= from + node.nodeSize)) return false;
  const $to = doc.resolve(to);
  if (isBlankColumn($to.parent)) tr.replaceWith($to.start(), $to.end(), node);
  else tr.insert(to, node);
  takeOut(tr, tr.mapping.map(from));
  editor.view.dispatch(tr);
  return true;
}

export const hasWidths = (editor: Editor, pos: number) => {
  let found = false;
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name === "table") node.descendants((cell) => void (found ||= Boolean(cell.attrs.colwidth)));
  return found;
};

export function tidyTable(editor: Editor, pos: number) {
  const { doc, tr } = editor.state;
  doc.nodeAt(pos)?.descendants((cell, at) => void (cell.attrs.colwidth && tr.setNodeAttribute(pos + 1 + at, "colwidth", null)));
  editor.view.dispatch(tr);
}

export const isFull = (editor: Editor, pos: number) => Boolean(editor.state.doc.nodeAt(pos)?.attrs.full);

export function toggleFull(editor: Editor, pos: number) {
  editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "full", !isFull(editor, pos)));
}

export const hasFoot = (editor: Editor, pos: number) => Boolean(editor.state.doc.nodeAt(pos)?.attrs.foot);

export function toggleFoot(editor: Editor, pos: number) {
  const table = editor.state.doc.nodeAt(pos);
  if (table?.type.name !== "table") return;
  const { tr } = editor.state;
  tr.setNodeAttribute(pos, "foot", !table.attrs.foot);
  const { list, cells } = readColumns(table);
  if (!table.attrs.foot && list.every((column) => !column.total)) table.firstChild!.forEach((_, offset, at) => void tr.setNodeAttribute(pos + 2 + offset, "total", firstTotal(list[at], cells[at])));
  editor.view.dispatch(tr);
}

export function setTotal(editor: Editor, pos: number, column: number, formula: string) {
  const table = editor.state.doc.nodeAt(pos);
  const { tr } = editor.state;
  table?.firstChild?.forEach((_, offset, at) => void (at === column && tr.setNodeAttribute(pos + 2 + offset, "total", formula)));
  editor.view.dispatch(tr);
}

export function removeBlock(editor: Editor, pos: number) {
  const { doc, tr } = editor.state;
  if (!doc.nodeAt(pos)) return;
  if (doc.resolve(pos).parent.type.name === "column") {
    takeOut(tr, pos);
    editor.view.dispatch(tr);
    return void editor.view.focus();
  }
  const node = editor.state.doc.nodeAt(pos);
  if (node) editor.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
}
