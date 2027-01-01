import type { SyntaxNode } from "@lezer/common";

export type Align = "" | "left" | "center" | "right";
export interface Cell {
  from: number;
  to: number;
}
export interface Grid {
  rows: Cell[][];
  aligns: Align[];
}

function cellsOf(row: SyntaxNode, text: string, base: number): Cell[] {
  const marks = row.getChildren("TableDelimiter").map((mark) => mark.from);
  const first = text.slice(row.from - base, row.to - base).search(/\S/);
  const start = row.from + Math.max(0, first);
  const edges = [...(marks[0] === start ? [] : [start - 1]), ...marks];
  const tail = text.slice((marks[marks.length - 1] ?? start) + 1 - base, row.to - base);
  if (tail.trim()) edges.push(row.to);
  const cells: Cell[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const inner = text.slice(edges[i] + 1 - base, edges[i + 1] - base);
    const lead = inner.length - inner.trimStart().length;
    const from = edges[i] + 1 + (inner.trim() ? lead : Math.min(1, inner.length));
    cells.push({ from, to: from + inner.trim().length });
  }
  return cells;
}

export function gridOf(table: SyntaxNode, text: string, base = table.from, whole = false): Grid {
  const rows: Cell[][] = [];
  let aligns: Align[] = [];
  for (let node = table.firstChild; node; node = node.nextSibling) {
    if (node.name === "TableHeader" || node.name === "TableRow") rows.push(cellsOf(node, text, base));
    else if (node.name === "TableDelimiter")
      aligns = text
        .slice(node.from - base, node.to - base)
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((part) => {
          const mark = part.trim();
          const right = mark.endsWith(":");
          return mark.startsWith(":") ? (right ? "center" : "left") : right ? "right" : "";
        });
  }
  if (whole) while (rows.some((row) => row.length > aligns.length)) aligns.push("");
  const width = aligns.length;
  return { rows: rows.map((row) => row.slice(0, width)), aligns };
}

export const readCells = (grid: Grid, text: string, base: number): string[][] =>
  grid.rows.map((row) => Array.from({ length: grid.aligns.length }, (_, i) => (row[i] ? text.slice(row[i].from - base, row[i].to - base) : "")));

const SHORT = 170;
const LONG_WORD = 220;
const sum = (values: number[]) => values.reduce((all, value) => all + value, 0);

export function spread(full: number[], words: number[], room: number): number[] {
  const total = sum(full);
  if (total <= room) return full.map((width) => width + ((room - total) * width) / total);
  const narrow = full.map((width, i) => Math.min(width, words[i], LONG_WORD));
  const whole = full.map((width, i) => (width <= SHORT ? width : narrow[i]));
  const least = sum(whole) <= room ? whole : narrow;
  if (sum(least) >= room) return least;
  const widthsAt = (share: number) => full.map((width, i) => Math.max(least[i], Math.min(width, share * Math.sqrt(width))));
  let [low, high] = [0, room];
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (sum(widthsAt(middle)) > room) high = middle;
    else low = middle;
  }
  return widthsAt(low);
}

const RULE: Record<Align, string> = { "": "---", left: ":--", center: ":-:", right: "--:" };

export function writeTable(cells: string[][], aligns: Align[], prefix = ""): string {
  const line = (row: string[]) => `| ${row.join(" | ")} |`;
  return [line(cells[0]), line(aligns.map((align) => RULE[align])), ...cells.slice(1).map(line)].join(`\n${prefix}`);
}

export function cleanCell(text: string): string {
  return text
    .replace(/\r?\n/g, "<br>")
    .replace(/(\\*)\|/g, (_, slashes: string) => (slashes.length % 2 ? `${slashes}|` : `${slashes}\\|`))
    .trim();
}

export type TableStep = "row-above" | "row-below" | "column-left" | "column-right" | "delete-row" | "delete-column" | Exclude<Align, "">;

export function stepTable(cells: string[][], aligns: Align[], row: number, column: number, step: TableStep): { cells: string[][]; aligns: Align[] } {
  const next = cells.map((line) => [...line]);
  const nextAligns = [...aligns];
  const blank = aligns.map(() => "");
  if (step === "row-above") next.splice(Math.max(1, row), 0, blank);
  else if (step === "row-below") next.splice(row + 1, 0, blank);
  else if (step === "delete-row") {
    if (next.length > 1) next.splice(row, 1);
  } else if (step === "column-left" || step === "column-right") {
    const at = step === "column-left" ? column : column + 1;
    next.forEach((line) => line.splice(at, 0, ""));
    nextAligns.splice(at, 0, "");
  } else if (step === "delete-column") {
    if (nextAligns.length > 1) {
      next.forEach((line) => line.splice(column, 1));
      nextAligns.splice(column, 1);
    }
  } else nextAligns[column] = nextAligns[column] === step ? "" : step;
  return { cells: next, aligns: nextAligns };
}
