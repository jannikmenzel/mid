import type { Kind, PageRow, Property } from "./api";
import { calculate, FormulaError, readNumber, type Cell, type Columns } from "./formula";
import { titleOf } from "./labels";
import { formatMoment, locale, t } from "./text";
import { listOf, type PageMap } from "../components/ValueText";

export type Outcome = { label: string | null; text: string; error?: string };

const PRESETS: { name: string; label: string; kinds: "number" | "date" | "any" }[] = [
  { name: "SUM", label: t("Sum"), kinds: "number" },
  { name: "AVG", label: t("Average"), kinds: "number" },
  { name: "MEDIAN", label: t("Median"), kinds: "number" },
  { name: "MIN", label: t("Smallest"), kinds: "number" },
  { name: "MAX", label: t("Largest"), kinds: "number" },
  { name: "MIN", label: t("Earliest"), kinds: "date" },
  { name: "MAX", label: t("Latest"), kinds: "date" },
  { name: "RANGE", label: t("Span"), kinds: "number" },
  { name: "RANGE", label: t("Days between"), kinds: "date" },
  { name: "COUNT", label: t("Filled"), kinds: "any" },
  { name: "UNIQUE", label: t("Different"), kinds: "any" },
];

export type Sort = "number" | "date" | "any";
export const sortOf = (kind: Kind): Sort => (kind === "number" || kind === "date" ? kind : "any");
export const presetsFor = (sort: Sort, key: string) => PRESETS.filter((preset) => preset.kinds === sort || preset.kinds === "any").map(({ name, label }) => ({ label, formula: `${name}([${key}])` }));
export const presetOf = (formula: string, sort: Sort, key: string) => presetsFor(sort, key).find((preset) => preset.formula === formula) ?? null;

export function cellOf(property: Property, row: PageRow, pages: PageMap): Cell {
  if (property.id === "title") return row.title;
  const value = row.values[property.id] ?? null;
  const names = () => listOf(value).flatMap((id) => (property.kind === "relation" ? (pages.has(id) ? titleOf(pages.get(id)!) : []) : (property.options.find((option) => option.id === id)?.name ?? [])));
  switch (property.kind) {
    case "select":
      return names()[0] ?? null;
    case "multi_select":
    case "relation":
      return names();
    case "checkbox":
      return value === true;
    default:
      return value;
  }
}

export const columnsOf = (properties: Property[], rows: PageRow[], pages: PageMap): Columns => new Map(properties.map((property) => [property.id, rows.map((row) => cellOf(property, row, pages))]));

export function cellText(value: Cell): string {
  if (value === null) return "-";
  if (typeof value === "number") return value.toLocaleString(locale(), { maximumFractionDigits: Math.abs(value) < 1 ? 4 : 2 });
  if (typeof value === "boolean") return value ? t("Yes") : t("No");
  if (Array.isArray(value)) return value.join(", ");
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? formatMoment(value) : value;
}

function unitOf(cells: Cell[] | undefined): string {
  const units = new Set((cells ?? []).flatMap((cell) => (typeof cell === "string" ? (readNumber(cell)?.unit ?? []) : [])));
  const [unit] = units;
  return units.size === 1 && unit ? ` ${unit}` : "";
}

export function outcome(formula: string, sort: Sort, key: string, columns: Columns, rows: number, lenient = true): Outcome {
  const preset = presetOf(formula, sort, key);
  const label = preset?.label ?? null;
  try {
    const value = calculate(formula, columns, rows, lenient);
    const unit = typeof value === "number" && preset && !/^(COUNT|UNIQUE)/.test(formula) ? unitOf(columns.get(key)) : "";
    return { label, text: cellText(value) + unit };
  } catch (e) {
    if (!(e instanceof FormulaError)) throw e;
    return { label, text: t("Error"), error: e.message };
  }
}
