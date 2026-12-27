import type { PageRow, Property, View } from "./api";
import { calculate, FormulaError, numberOf } from "./formula";
import { colorOf } from "./labels";
import { groupProperty, groupsOf, type Group } from "./rows";
import { formatDay, t } from "./text";
import { columnsOf } from "./totals";
import type { PageMap } from "../components/ValueText";

export interface Bar {
  id: string;
  label: string;
  value: number | null;
  color: string | null;
}

const DAY = 86_400_000;
const MAX_STEPS = 200;
const at = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY;
const iso = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

export const days = (from: string, to: string) => at(to) - at(from);
export const addDays = (from: string, count: number) => iso(at(from) + count) + from.slice(10);

export function timeGroups(property: string, rows: PageRow[]): Group[] {
  const dated = rows.flatMap((row) => (typeof row.values[property] === "string" ? [{ row, date: String(row.values[property]).slice(0, 10) }] : [])).sort((a, b) => a.date.localeCompare(b.date));
  if (!dated.length) return [];
  const [first, last] = [dated[0].date, dated[dated.length - 1].date];
  const span = days(first, last);
  const size = span <= 45 ? 10 : span <= 1100 ? 7 : 4;
  const next = (key: string) => {
    if (size === 10) return addDays(key, 1);
    if (size === 4) return String(Number(key) + 1).padStart(4, "0");
    const [year, month] = key.split("-").map(Number);
    return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
  };
  const label = (key: string) => (size === 4 ? key : formatDay(size === 7 ? `${key}-01` : key, size === 7 ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" }));
  const groups = new Map<string, Group>();
  for (let key = first.slice(0, size); key <= last.slice(0, size) && groups.size < MAX_STEPS; key = next(key)) groups.set(key, { id: key, label: label(key), rows: [] });
  for (const { row, date } of dated) groups.get(date.slice(0, size))?.rows.push(row);
  return [...groups.values()];
}

export function barsOf(properties: Property[], view: View, rows: PageRow[], pages: PageMap): { bars: Bar[]; time: boolean; error: string | null } {
  const property = groupProperty(properties, view);
  if (!property) return { bars: [], time: false, error: null };
  const time = property.kind === "date";
  const groups = time ? timeGroups(property.id, rows) : groupsOf(property, rows, pages).filter((group) => group.rows.length);
  try {
    const bars = groups.map((group) => ({
      id: group.id,
      label: group.label,
      value: numberOf(calculate(view.config.measure || "ROWS()", columnsOf([{ ...property, id: "title", name: t("Title"), kind: "text" }, ...properties], group.rows, pages), group.rows.length, true)),
      color: colorOf(property.options.find((option) => option.id === group.id)?.color),
    }));
    return { bars, time, error: null };
  } catch (e) {
    if (!(e instanceof FormulaError)) throw e;
    return { bars: [], time, error: e.message };
  }
}

export const CHART_TONES = ["ember", "teal", "warn", "violet", "pos", "info"];
const TONES = CHART_TONES.map((tone) => `var(--${tone})`);

export function partsOf(bars: Bar[]): (Bar & { value: number; color: string })[] {
  const known = bars.filter((bar): bar is Bar & { value: number } => (bar.value ?? 0) > 0);
  const own = new Set(known.map((bar) => bar.color));
  const keep = !own.has(null) && own.size === known.length;
  const sorted = [...known].sort((a, b) => b.value - a.value);
  const colored = sorted.slice(0, TONES.length).map((bar, i) => ({ ...bar, color: keep ? bar.color! : TONES[i] }));
  const rest = sorted.slice(TONES.length).reduce((sum, bar) => sum + bar.value, 0);
  return rest ? [...colored, { id: "rest", label: t("Others"), value: rest, color: "var(--muted)" }] : colored;
}

export function spanOf(row: PageRow, start: Property, end: Property | null): { from: string; to: string } | null {
  const from = String(row.values[start.id] ?? "").slice(0, 10);
  const to = end ? String(row.values[end.id] ?? "").slice(0, 10) : "";
  return from ? { from, to: to > from ? to : from } : null;
}
