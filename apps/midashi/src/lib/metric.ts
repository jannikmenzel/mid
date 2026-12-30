import type { PageRow, Property, View } from "./api";
import { calculate, FormulaError, numberOf, parts, type Cell, type Columns } from "./formula";
import { TITLE } from "./labels";
import { locale, t } from "./text";
import { cellText, columnsOf } from "./totals";
import type { PageMap } from "../components/ValueText";

export interface Metric {
  value: string;
  note: string;
  error: string | null;
}

const attempt = (work: () => string): { text: string; error: string | null } => {
  try {
    return { text: work(), error: null };
  } catch (e) {
    if (!(e instanceof FormulaError)) throw e;
    return { text: t("Error"), error: e.message };
  }
};

function valueText(value: Cell, format: string): string {
  const number = format === "percent" ? numberOf(value) : null;
  return number === null ? cellText(value) : number.toLocaleString(locale(), { style: "percent", maximumFractionDigits: 1 });
}

export const noteText = (note: string, columns: Columns, rows: number): string =>
  parts(note, [...columns.keys()])
    .map((part) => (part.formula ? cellText(calculate(part.text, columns, rows, true)) : part.text))
    .join("");

export const noteError = (note: string, columns: Columns): string | null => attempt(() => noteText(note, columns, 0)).error;

export function metricOf(properties: Property[], { config }: View, rows: PageRow[], pages: PageMap): Metric {
  const columns = columnsOf([TITLE, ...properties], rows, pages);
  const value = attempt(() => valueText(calculate(config.measure || "ROWS()", columns, rows.length, true), config.format));
  const note = attempt(() => noteText(config.note, columns, rows.length));
  return { value: value.text, note: note.text, error: value.error ?? note.error };
}
