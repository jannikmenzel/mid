import type { Node } from "@tiptap/pm/model";
import { numberOf, readNumber, type Cell, type Columns } from "../lib/formula";
import { outcome, type Sort } from "../lib/totals";
import { t } from "../lib/text";

export interface TableColumn {
  id: string;
  name: string;
  total: string;
  sort: Sort;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const letter = (at: number): string => (at < 26 ? String.fromCharCode(65 + at) : `${letter(Math.floor(at / 26) - 1)}${letter(at % 26)}`);
const textOf = (cell: Node) => cell.textBetween(0, cell.content.size, " ", " ").replace(/\u00a0/g, " ").trim();

function dateOf(text: string): string | null {
  if (DATE.test(text)) return text;
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  return german ? `${german[3]}-${german[2].padStart(2, "0")}-${german[1].padStart(2, "0")}` : null;
}

export function readColumns(table: Node): { list: TableColumn[]; cells: Cell[][]; rows: number } {
  const head = table.firstChild!;
  const rows = table.childCount - 1;
  const cells: Cell[][] = [];
  const list: TableColumn[] = [];
  const used = new Set<string>();
  head.forEach((cell, _, at) => {
    const values: Cell[] = [];
    table.forEach((row, _offset, index) => {
      if (!index) return;
      const text = at < row.childCount ? textOf(row.child(at)) : "";
      values.push(dateOf(text) ?? (text || null));
    });
    const filled = values.filter((value) => value !== null);
    const dates = filled.length > 0 && filled.every((value) => typeof value === "string" && DATE.test(value));
    const numbers = filled.filter((value) => numberOf(value) !== null).length;
    let name = textOf(cell) || letter(at);
    while (used.has(name.toLocaleLowerCase())) name += ` ${letter(at)}`;
    used.add(name.toLocaleLowerCase());
    cells.push(values);
    list.push({ id: name, name, total: String(cell.attrs.total ?? ""), sort: dates ? "date" : numbers * 2 > filled.length ? "number" : "any" });
  });
  return { list, cells, rows };
}

export const columnsFor = (list: TableColumn[], cells: Cell[][], at: number): Columns => new Map([...list.map((column, i) => [column.name, cells[i]] as const), ["", cells[at]]]);

export function firstTotal(column: TableColumn, cells: Cell[]): string {
  return column.sort === "number" && cells.some((value) => typeof value === "string" && readNumber(value)) ? "SUM([])" : "";
}

export function fillFoot(foot: HTMLElement, table: Node) {
  const shown = Boolean(table.attrs.foot);
  foot.hidden = !shown;
  if (!shown) return void foot.replaceChildren();
  const { list, cells, rows } = readColumns(table);
  const line = document.createElement("tr");
  list.forEach((column, at) => {
    const cell = document.createElement("td");
    const button = document.createElement("button");
    const align = table.firstChild!.child(at).attrs.align;
    if (align) cell.style.textAlign = align;
    button.type = "button";
    button.dataset.total = String(at);
    button.setAttribute("aria-label", `${t("Calculate")}: ${column.name}`);
    if (column.total) {
      const result = outcome(column.total, column.sort, "", columnsFor(list, cells, at), rows);
      if (result.label) button.append(Object.assign(document.createElement("small"), { textContent: result.label }), " ");
      button.append(Object.assign(document.createElement("b"), { textContent: result.text, title: result.error ?? "", className: result.error ? "is-wrong" : "" }));
    } else button.append(Object.assign(document.createElement("span"), { textContent: t("Calculate") }));
    cell.append(button);
    line.append(cell);
  });
  foot.replaceChildren(line);
}
