import { syntaxTree } from "@codemirror/language";
import { redo, undo } from "@codemirror/commands";
import { type EditorView, WidgetType } from "@codemirror/view";
import { t } from "@mid/ui";
import { noteContext, noteMode } from "./context";
import { renderInline } from "./inline";
import { cleanCell, gridOf, readCells, spread, stepTable, writeTable, type TableStep } from "./table";

export interface TableSpot {
  event: MouseEvent;
  step: (step: TableStep) => void;
  remove: () => void;
  header: boolean;
}

export const tableMenu: { open: ((spot: TableSpot) => void) | null } = { open: null };

type Host = HTMLElement & { widget?: TableWidget; watcher?: ResizeObserver };

const WHOLE_CODE = 24;

function balance(view: EditorView, dom: Host) {
  const table = dom.querySelector("table")!;
  const room = dom.clientWidth - 2;
  const first = table.rows[0];
  if (room <= 0 || !first || dom.querySelector(".is-editing")) return;
  const group = table.querySelector("colgroup") ?? document.createElement("colgroup");
  const before = table.style.width + [...group.children].map((col) => (col as HTMLElement).style.width).join();
  const scrolled = dom.scrollLeft;
  const measure = (mode: string) => {
    table.className = mode;
    return [...first.cells].map((cell) => Math.ceil(cell.getBoundingClientRect().width));
  };
  group.remove();
  table.style.width = "";
  const widths = spread(measure("is-full"), measure("is-narrow"), room);
  table.className = "is-spread";
  group.replaceChildren(
    ...widths.map((width) => {
      const col = document.createElement("col");
      col.style.width = `${width.toFixed(1)}px`;
      return col;
    }),
  );
  table.prepend(group);
  table.style.width = `${(widths.reduce((all, width) => all + width, 0) + 2).toFixed(1)}px`;
  dom.scrollLeft = scrolled;
  if (before !== table.style.width + [...group.children].map((col) => (col as HTMLElement).style.width).join()) view.requestMeasure();
  if (document.fonts?.status === "loading") void document.fonts.ready.then(() => dom.isConnected && balance(view, dom));
}

function tableAt(view: EditorView, dom: HTMLElement) {
  const pos = view.posAtDOM(dom);
  const tree = syntaxTree(view.state);
  for (const side of [1, -1] as const) for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, side); node; node = node.parent) if (node.name === "Table") return node;
  return null;
}

export class TableWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly live: boolean,
    readonly path: string,
  ) {
    super();
  }
  eq(other: TableWidget) {
    return other.source === this.source && other.live === this.live && other.path === this.path;
  }
  get estimatedHeight() {
    return this.source.split("\n").length * 36;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement("div") as Host;
    dom.className = "note-block note-table";
    dom.contentEditable = "false";
    dom.append(document.createElement("table"));
    dom.widget = this;
    requestAnimationFrame(() => dom.isConnected && this.fill(view, dom));
    this.fill(view, dom);
    this.listen(view, dom);
    if (typeof ResizeObserver !== "undefined") {
      dom.watcher = new ResizeObserver(() => balance(view, dom));
      dom.watcher.observe(dom);
      dom.watcher.observe(dom.firstElementChild!);
    }
    return dom;
  }
  updateDOM(dom: HTMLElement, view: EditorView) {
    const host = dom as Host;
    if (!host.widget) return false;
    host.widget = this;
    requestAnimationFrame(() => host.isConnected && host.widget === this && this.fill(view, host));
    return true;
  }
  destroy(dom: HTMLElement) {
    (dom as Host).watcher?.disconnect();
  }
  ignoreEvent() {
    return true;
  }

  private node(view: EditorView, dom: HTMLElement) {
    const node = tableAt(view, dom);
    return node && view.state.sliceDoc(node.from, node.to) === this.source ? node : null;
  }

  private fill(view: EditorView, dom: Host) {
    const node = dom.isConnected ? this.node(view, dom) : this.find(view);
    if (!node) return;
    const grid = gridOf(node, this.source);
    const context = view.state.facet(noteContext);
    const table = dom.querySelector("table")!;
    const rows = [...table.rows];
    const body: HTMLTableRowElement[] = [];
    grid.rows.forEach((cells, y) => {
      const row = rows[y] ?? document.createElement("tr");
      const old = [...row.cells];
      const next = grid.aligns.map((align, x) => {
        const name = y ? "TD" : "TH";
        const cell = old[x]?.tagName === name ? old[x] : document.createElement(name) as HTMLTableCellElement;
        cell.style.textAlign = align || "left";
        const range = cells[x];
        const text = range ? this.source.slice(range.from - node.from, range.to - node.from) : "";
        if (cell.classList.contains("is-editing") || cell.dataset.source === text) return cell;
        cell.dataset.source = text;
        cell.replaceChildren();
        const line = range && node.node.getChildren(y ? "TableRow" : "TableHeader")[y ? y - 1 : 0];
        if (line) renderInline(cell, this.source, inside(line, range.from, range.to), range.from, range.to, node.from, context);
        for (const code of cell.querySelectorAll("code, .code-inline")) code.classList.toggle("is-whole", code.textContent!.length <= WHOLE_CODE);
        return cell;
      });
      if (next.length !== old.length || next.some((cell, i) => cell !== old[i])) row.replaceChildren(...next);
      body.push(row);
    });
    if (body.length !== rows.length || body.some((row, i) => row !== rows[i])) table.replaceChildren(...body);
    if (dom.isConnected) balance(view, dom);
  }

  private find(view: EditorView) {
    let found = null as ReturnType<typeof tableAt>;
    syntaxTree(view.state).iterate({
      enter: (node) => {
        if (found) return false;
        if (node.name === "Table" && view.state.sliceDoc(node.from, node.to) === this.source) found = node.node;
      },
    });
    return found;
  }

  private listen(view: EditorView, dom: Host) {
    const spot = (cell: HTMLTableCellElement) => ({ row: (cell.parentElement as HTMLTableRowElement).rowIndex, column: cell.cellIndex });
    const locked = () => view.state.readOnly;
    const put = (change: (cells: string[][], aligns: ReturnType<typeof gridOf>["aligns"]) => { cells: string[][]; aligns: ReturnType<typeof gridOf>["aligns"] }) => {
      const node = tableAt(view, dom);
      if (!node || locked()) return;
      const source = view.state.sliceDoc(node.from, node.to);
      const grid = gridOf(node, source, node.from, true);
      const next = change(readCells(grid, source, node.from), grid.aligns);
      const line = view.state.doc.lineAt(node.from);
      const prefix = view.state.sliceDoc(line.from, node.from).replace(/[-*+]|\d+[.)]/g, (mark) => " ".repeat(mark.length));
      const text = writeTable(next.cells, next.aligns, prefix);
      if (text !== source) view.dispatch({ changes: { from: node.from, to: node.to, insert: text }, userEvent: "input" });
    };
    const write = (cell: HTMLTableCellElement) => {
      const node = tableAt(view, dom);
      if (!node || locked()) return;
      const { row, column } = spot(cell);
      const source = view.state.sliceDoc(node.from, node.to);
      const range = gridOf(node, source).rows[row]?.[column];
      const text = cleanCell(cell.textContent ?? "");
      if (!range) return put((cells, aligns) => ({ cells: cells.map((line, y) => (y === row ? line.map((old, x) => (x === column ? text : old)) : line)), aligns }));
      if (source.slice(range.from - node.from, range.to - node.from) === text) return;
      const tight = (at: number) => source[at - node.from] === "|";
      const insert = `${range.from === range.to && tight(range.from - 1) ? " " : ""}${text}${tight(range.to) ? " " : ""}`;
      view.dispatch({ changes: { from: range.from, to: range.to, insert }, userEvent: "input.type" });
    };
    const edit = (cell: HTMLTableCellElement | undefined) => {
      if (!cell || cell.classList.contains("is-editing")) return;
      cell.classList.add("is-editing");
      cell.textContent = (cell.dataset.source ?? "").replace(/<br\s*\/?>/gi, "\n");
      cell.contentEditable = "plaintext-only";
      cell.setAttribute("role", "textbox");
      cell.setAttribute("aria-label", t("Cell"));
      cell.focus();
      const range = document.createRange();
      range.selectNodeContents(cell);
      range.collapse(false);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    };
    const stop = (cell: HTMLTableCellElement) => {
      if (!cell.classList.contains("is-editing")) return;
      write(cell);
      cell.classList.remove("is-editing");
      cell.removeAttribute("contenteditable");
      cell.removeAttribute("role");
      cell.removeAttribute("aria-label");
      delete cell.dataset.source;
      requestAnimationFrame(() => dom.isConnected && dom.widget?.fill(view, dom));
    };
    const cellOf = (e: Event) => (e.target as HTMLElement).closest?.<HTMLTableCellElement>("td, th") ?? null;
    const editable = () => dom.widget!.live && !locked() && view.state.facet(noteMode) === "live";
    const cells = () => [...dom.querySelectorAll<HTMLTableCellElement>("td, th")];
    dom.addEventListener("click", (e) => {
      const cell = cellOf(e);
      if (cell && editable()) edit(cell);
    });
    dom.addEventListener("input", (e) => {
      const cell = cellOf(e);
      if (cell && !(e as InputEvent).isComposing) write(cell);
    });
    dom.addEventListener("focusout", (e) => {
      const cell = cellOf(e);
      if (cell) stop(cell);
    });
    dom.addEventListener("paste", (e) => {
      const cell = cellOf(e);
      if (!cell?.classList.contains("is-editing")) return;
      e.preventDefault();
      document.execCommand("insertText", false, e.clipboardData?.getData("text/plain") ?? "");
    });
    dom.addEventListener("keydown", (e) => {
      const cell = cellOf(e);
      if (!cell?.classList.contains("is-editing") || e.isComposing) return;
      if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
      const all = cells();
      const at = all.indexOf(cell);
      const width = (cell.parentElement as HTMLTableRowElement).cells.length;
      const go = (to: number) => {
        e.preventDefault();
        if (to < 0) return;
        if (to >= all.length) {
          stop(cell);
          put((old, aligns) => stepTable(old, aligns, old.length - 1, 0, "row-below"));
          requestAnimationFrame(() => requestAnimationFrame(() => edit(cells()[to])));
          return;
        }
        cell.blur();
        edit(all[to]);
      };
      if (e.key === "Tab") go(at + (e.shiftKey ? -1 : 1));
      else if (e.key === "Enter" && !e.shiftKey) go(at + width);
      else if (e.key === "ArrowDown" && at + width < all.length) go(at + width);
      else if (e.key === "ArrowUp" && at - width >= 0) go(at - width);
      else if (e.key === "Escape") {
        e.preventDefault();
        cell.blur();
        view.focus();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        cell.blur();
        view.focus();
        (e.shiftKey ? redo : undo)(view);
      }
    });
    dom.addEventListener("contextmenu", (e) => {
      const cell = cellOf(e);
      if (!cell || !editable() || !tableMenu.open) return;
      e.preventDefault();
      e.stopPropagation();
      const { row, column } = spot(cell);
      tableMenu.open({
        event: e,
        header: row === 0,
        step: (step) => put((old, aligns) => stepTable(old, aligns, row, column, step)),
        remove: () => {
          const node = tableAt(view, dom);
          if (node) view.dispatch({ changes: { from: node.from, to: node.to }, userEvent: "delete" });
        },
      });
    });
  }
}

export function editTable(view: EditorView): boolean {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  for (const dom of view.contentDOM.querySelectorAll<HTMLElement>(".note-table")) {
    if (dom.closest(".note-embed") && !view.dom.closest(".note-embed")) continue;
    const node = tableAt(view, dom);
    if (!node || node.to < line.from - 1 || node.from > line.to + 1) continue;
    dom.querySelector<HTMLElement>("td, th")?.click();
    return true;
  }
  return false;
}

type TreeNode = NonNullable<ReturnType<typeof tableAt>>;

function inside(row: TreeNode, from: number, to: number): TreeNode {
  return row.getChildren("TableCell").find((cell) => cell.from <= from && cell.to >= to) ?? row;
}
