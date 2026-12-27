import { Extension, type Editor, type NodeViewRenderer } from "@tiptap/core";
import type { Node, ResolvedPos } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { MAX_COLUMNS, MIN_SHARE } from "./schema";

const isBlank = (node: Node) => node.type.name === "paragraph" && !node.content.size;
export const isBlankColumn = (node: Node) => node.type.name === "column" && node.childCount === 1 && isBlank(node.firstChild!);

function level(tr: Transaction, pos: number) {
  tr.doc.nodeAt(pos)?.forEach((column, offset) => void (column.attrs.share && tr.setNodeAttribute(pos + 1 + offset, "share", null)));
}

export function takeOut(tr: Transaction, pos: number) {
  const $pos = tr.doc.resolve(pos);
  const node = $pos.nodeAfter!;
  if ($pos.parent.type.name !== "column" || $pos.parent.childCount > 1) return void tr.delete(pos, pos + node.nodeSize);
  removeColumn(tr, $pos);
}

function removeColumn(tr: Transaction, $pos: ResolvedPos) {
  const depth = columnDepth($pos)!;
  const columns = $pos.node(depth - 1);
  const start = $pos.before(depth - 1);
  if (columns.childCount > 2) {
    tr.delete($pos.before(depth), $pos.after(depth));
    return level(tr, start);
  }
  tr.replaceWith(start, start + columns.nodeSize, columns.child(1 - $pos.index(depth - 1)).content);
}

const columnDepth = ($pos: ResolvedPos): number | null => {
  for (let depth = $pos.depth; depth > 0; depth--) if ($pos.node(depth).type.name === "column") return depth;
  return null;
};

export function columnsAt(editor: Editor, pos: number): { pos: number; node: Node } | null {
  const $pos = editor.state.doc.resolve(pos);
  const depth = columnDepth($pos);
  return depth ? { pos: $pos.before(depth - 1), node: $pos.node(depth - 1) } : null;
}

export const canAddColumn = (editor: Editor, pos: number) => (columnsAt(editor, pos)?.node.childCount ?? MAX_COLUMNS) < MAX_COLUMNS;

export function addColumn(editor: Editor, pos: number) {
  const found = columnsAt(editor, pos);
  if (!found || found.node.childCount >= MAX_COLUMNS) return;
  const { tr, schema } = editor.state;
  const end = found.pos + found.node.nodeSize - 1;
  tr.insert(end, schema.nodes.column.createAndFill()!);
  level(tr, found.pos);
  tr.setSelection(TextSelection.near(tr.doc.resolve(end + 2)));
  editor.view.dispatch(tr);
  editor.view.focus();
}

export function dissolveColumns(editor: Editor, pos: number) {
  const found = columnsAt(editor, pos);
  if (!found) return;
  const blocks: Node[] = [];
  found.node.forEach((column) => !isBlankColumn(column) && column.forEach((block) => void blocks.push(block)));
  editor.view.dispatch(editor.state.tr.replaceWith(found.pos, found.pos + found.node.nodeSize, blocks.length ? blocks : editor.schema.nodes.paragraph.create()));
}

export function moveBeside(editor: Editor, from: number, target: number): boolean {
  const { doc, tr, schema } = editor.state;
  const node = doc.nodeAt(from);
  const other = doc.nodeAt(target);
  if (!node || !other || from === target) return false;
  const { columns, column } = schema.nodes;
  if (other.type === columns) {
    if (other.childCount >= MAX_COLUMNS) return false;
    tr.insert(target + other.nodeSize - 1, column.create(null, node));
    level(tr, target);
  } else tr.replaceWith(target, target + other.nodeSize, columns.create(null, [column.create(null, other), column.create(null, node)]));
  takeOut(tr, tr.mapping.map(from));
  editor.view.dispatch(tr);
  return true;
}

export function insertColumns(count: number) {
  return ({ state, tr, dispatch }: { state: EditorState; tr: Transaction; dispatch?: unknown }): boolean => {
    const { $from } = tr.selection;
    if ($from.depth !== 1 || $from.parent.type.name !== "paragraph") return false;
    if (!dispatch) return true;
    const { columns, column } = state.schema.nodes;
    const node = columns.create(null, Array.from({ length: count }, () => column.createAndFill()!));
    const empty = !$from.parent.content.size;
    const at = empty ? $from.before() : $from.after();
    if (empty) tr.replaceWith(at, $from.after(), node);
    else tr.insert(at, node);
    tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2)));
    return true;
  };
}

export const ColumnKeys = Extension.create({
  name: "columnKeys",
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        const depth = columnDepth($from);
        if (!empty || !depth || $from.depth !== depth + 1 || !isBlankColumn($from.node(depth))) return false;
        const { tr } = editor.state;
        const before = $from.before(depth);
        removeColumn(tr, $from);
        tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(before, tr.doc.content.size)), -1));
        editor.view.dispatch(tr);
        return true;
      },
    };
  },
});

export const columnView: NodeViewRenderer = ({ node: start, editor, getPos }) => {
  let node = start;
  const dom = document.createElement("div");
  const inner = document.createElement("div");
  const grip = document.createElement("span");
  dom.className = "column";
  grip.className = "column-grip";
  grip.contentEditable = "false";
  inner.className = "column-body";
  dom.append(inner, grip);
  const fit = (share: number | null = node.attrs.share) => void (dom.style.flexGrow = String(share ?? 25));
  fit();
  grip.addEventListener("pointerdown", (down) => {
    const row = dom.parentElement;
    const next = dom.nextElementSibling as HTMLElement | null;
    if (down.button || !row || !next) return;
    down.preventDefault();
    const all = Array.from(row.children) as HTMLElement[];
    const widths = all.map((column) => column.getBoundingClientRect().width);
    const total = widths.reduce((sum, width) => sum + width, 0);
    const at = all.indexOf(dom);
    const pair = widths[at] + widths[at + 1];
    const least = (MIN_SHARE / 100) * total;
    grip.setPointerCapture(down.pointerId);
    grip.classList.add("is-dragged");
    let moved = false;
    const startWidth = widths[at];
    const before = all.map((column) => column.style.flexGrow);
    const move = (e: PointerEvent) => {
      moved = true;
      const width = Math.max(least, Math.min(pair - least, startWidth + e.clientX - down.clientX));
      widths[at] = width;
      widths[at + 1] = pair - width;
      all.forEach((column, i) => (column.style.flexGrow = String((widths[i] / total) * 100)));
    };
    const stop = () => {
      grip.classList.remove("is-dragged");
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", done);
      grip.removeEventListener("pointercancel", cancel);
    };
    const cancel = () => {
      stop();
      all.forEach((column, i) => (column.style.flexGrow = before[i]));
    };
    const done = () => {
      stop();
      const own = getPos();
      if (!moved || editor.isDestroyed || own === undefined) return;
      const pos = editor.state.doc.resolve(own).before();
      const columns = editor.state.doc.nodeAt(pos);
      if (columns?.type.name !== "columns" || columns.childCount !== widths.length) return;
      const shares = widths.map((width) => Math.max(MIN_SHARE, Math.round((width / total) * 100)));
      const { tr } = editor.state;
      columns.forEach((_, offset, i) => void tr.setNodeAttribute(pos + 1 + offset, "share", shares[i]));
      editor.view.dispatch(tr);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", done);
    grip.addEventListener("pointercancel", cancel);
  });
  return {
    dom,
    contentDOM: inner,
    update: (next) => {
      if (next.type !== node.type) return false;
      node = next;
      fit();
      return true;
    },
    stopEvent: (event) => event.target === grip,
    ignoreMutation: (mutation) => mutation.type !== "selection" && !inner.contains(mutation.target),
  };
};
