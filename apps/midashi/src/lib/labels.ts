import { locale, t } from "./text";
import type { Kind, Layout, Op, PageSummary, Property, Size, Version, ViewConfig } from "./api";

export const KINDS: { value: Kind; label: string }[] = [
  { value: "text", label: t("Text") },
  { value: "number", label: t("Number") },
  { value: "date", label: t("Date") },
  { value: "checkbox", label: t("Checkbox") },
  { value: "select", label: t("Select") },
  { value: "multi_select", label: t("Multi-select") },
  { value: "url", label: t("Web address") },
  { value: "relation", label: t("Relation") },
  { value: "files", label: t("Files") },
];

export const LAYOUTS: { value: Layout; label: string }[] = [
  { value: "table", label: t("Table") },
  { value: "list", label: t("List") },
  { value: "board", label: t("Board") },
  { value: "calendar", label: t("Calendar") },
  { value: "gallery", label: t("Gallery") },
  { value: "timeline", label: t("Timeline") },
  { value: "chart", label: t("Chart") },
  { value: "metric", label: t("Key figure") },
];

export const CHARTS = [
  { value: "bar", label: t("Bars") },
  { value: "line", label: t("Line") },
  { value: "donut", label: t("Ring") },
];

export const FORMATS = [
  { value: "number", label: t("Number") },
  { value: "percent", label: t("Percent") },
];

export const SIZES: { value: Size; label: string }[] = [
  { value: "small", label: t("Small") },
  { value: "medium", label: t("Medium") },
  { value: "large", label: t("Large") },
  { value: "auto", label: t("Automatic") },
];

const OPS: Record<Op, string> = {
  is: t("is"),
  is_not: t("is not"),
  contains: t("contains"),
  less: t("less than"),
  greater: t("greater than"),
  empty: t("is empty"),
  not_empty: t("is not empty"),
};

const DATE_OPS: Partial<Record<Op, string>> = { less: t("before"), greater: t("after") };

const KIND_OPS: Record<Kind, Op[]> = {
  text: ["contains", "is", "is_not", "empty", "not_empty"],
  url: ["contains", "is", "is_not", "empty", "not_empty"],
  number: ["is", "less", "greater", "empty", "not_empty"],
  date: ["is", "less", "greater", "empty", "not_empty"],
  checkbox: ["is", "is_not"],
  select: ["is", "is_not", "empty", "not_empty"],
  multi_select: ["is", "is_not", "empty", "not_empty"],
  relation: ["is", "is_not", "empty", "not_empty"],
  files: ["not_empty", "empty"],
};

export const TITLE: Property = { id: "title", name: t("Title"), kind: "text", options: [], target: null };

export const BUILT_IN: Property[] = [
  TITLE,
  { id: "changed_at", name: t("Last change"), kind: "date", options: [], target: null },
  { id: "created_at", name: t("Created"), kind: "date", options: [], target: null },
];

export const opsOf = (kind: Kind) => KIND_OPS[kind].map((value) => ({ value, label: (kind === "date" && DATE_OPS[value]) || OPS[value] }));

export const TONES = [
  { value: "neutral", label: t("Gray") },
  { value: "info", label: t("Blue") },
  { value: "pos", label: t("Green") },
  { value: "warn", label: t("Yellow") },
  { value: "neg", label: t("Red") },
  { value: "violet", label: t("Purple") },
  { value: "teal", label: t("Turquoise") },
  { value: "pink", label: t("Pink") },
];

export const colorOf = (tone: string | null | undefined): string | null => (tone && tone !== "neutral" && TONES.some((known) => known.value === tone) ? `var(--${tone})` : null);

export const ORIGINS: Record<Version["origin"], string> = {
  this_device: t("This device"),
  other_device: t("Another device"),
  assistant: t("Assistant"),
};

export const titleOf = (page: Pick<PageSummary, "title">) => page.title || t("Untitled");

export const EMPTY_CONFIG: ViewConfig = { filters: [], any: false, sorts: [], group: null, date: null, hidden: [], order: [], widths: {}, size: "medium", totals: {}, end: null, chart: "", measure: "", note: "", format: "", color: "", nest: null };

export const numberText = (value: number) => value.toLocaleString(locale(), { maximumFractionDigits: 10 });
export const editNumber = (value: number) => value.toLocaleString(locale(), { maximumFractionDigits: 10, useGrouping: false });

export function parseNumber(text: string): number | null {
  const point = (1.5).toLocaleString(locale()).charAt(1);
  const group = point === "," ? "." : ",";
  const compact = text.replace(/\s/g, "");
  const grouped = compact.includes(point) || new RegExp(`^-?\\d{1,3}(\\${group}\\d{3})+$`).test(compact);
  const plain = grouped ? compact.replaceAll(group, "").replace(point, ".") : compact.replace(group, ".");
  const number = Number(plain);
  return plain && Number.isFinite(number) ? number : null;
}
