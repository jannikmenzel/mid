import { todayIso } from "@mid/ui";
import type { PageRow, Property, Value, View } from "./api";
import { titleOf } from "./labels";
import { t } from "./text";
import type { PageMap } from "../components/ValueText";

export const GROUPS: Property["kind"][] = ["select", "multi_select", "checkbox", "relation"];

export interface Group {
  id: string;
  label: string;
  rows: PageRow[];
}

const listOf = (value: Value | undefined): string[] => (Array.isArray(value) ? value : typeof value === "string" && value ? [value] : []);

export function groupProperty(properties: Property[], view: View): Property | null {
  const chart = view.layout === "chart";
  const fits = properties.filter((p) => GROUPS.includes(p.kind) || (chart && p.kind === "date"));
  return fits.find((p) => p.id === view.config.group) ?? (view.layout === "board" || chart ? (fits.find((p) => p.kind === "select") ?? fits[0] ?? null) : null);
}

export const endProperty = (properties: Property[], view: View): Property | null => properties.find((p) => p.kind === "date" && p.id === view.config.end && p.id !== dateProperty(properties, view)?.id) ?? null;

export function dateProperty(properties: Property[], view: View): Property | null {
  const dates = properties.filter((p) => p.kind === "date");
  return dates.find((p) => p.id === view.config.date) ?? dates[0] ?? null;
}

export function groupsOf(property: Property, rows: PageRow[], pages: PageMap): Group[] {
  const none = t("Without {name}", { name: property.name });
  if (property.kind === "checkbox") {
    const on = rows.filter((row) => row.values[property.id] === true);
    return [
      { id: "", label: t("No"), rows: rows.filter((row) => !on.includes(row)) },
      { id: "true", label: t("Yes"), rows: on },
    ];
  }
  const known =
    property.kind === "relation"
      ? [...new Set(rows.flatMap((row) => listOf(row.values[property.id])))]
          .flatMap((id) => pages.get(id) ?? [])
          .map((page) => ({ id: page.id, label: titleOf(page) }))
          .sort((a, b) => a.label.localeCompare(b.label))
      : property.options.map((option) => ({ id: option.id, label: option.name }));
  const ids = new Set(known.map((group) => group.id));
  const rest = rows.filter((row) => !listOf(row.values[property.id]).some((id) => ids.has(id)));
  return [...known.map((group) => ({ ...group, rows: rows.filter((row) => listOf(row.values[property.id]).includes(group.id)) })), ...(rest.length ? [{ id: "", label: none, rows: rest }] : [])];
}

export function sectionsOf(property: Property, view: View, rows: PageRow[], pages: PageMap): Group[] {
  const groups = groupsOf(property, rows, pages).filter((group) => group.rows.length);
  if (!view.config.sorts.find((sort) => sort.property === property.id)?.descending) return groups;
  const blank = (group: Group) => property.kind !== "checkbox" && !group.id;
  return [...groups.filter((group) => !blank(group)).reverse(), ...groups.filter(blank)];
}

export function regroup(property: Property, value: Value | undefined, from: string, to: string): Value {
  if (property.kind === "checkbox") return to === "true" || null;
  if (property.kind === "select") return to || null;
  const next = [...listOf(value).filter((id) => id !== from && id !== to), ...(to ? [to] : [])];
  return next.length ? next : null;
}

export function defaultsOf(view: View, properties: Property[], pageId: string | null): Record<string, Value> {
  const values: Record<string, Value> = {};
  if (view.config.any) return values;
  for (const { property: id, op, value } of view.config.filters) {
    const property = properties.find((p) => p.id === id);
    if (!property || op !== "is" || value === null) continue;
    const list = listOf(value);
    if (property.kind === "relation") {
      const pages = list.flatMap((page) => (page === "this" ? (pageId ? [pageId] : []) : [page]));
      if (pages.length === 1) values[id] = pages;
    } else if (property.kind === "select" || property.kind === "multi_select") {
      if (list.length === 1) values[id] = property.kind === "select" ? list[0] : list;
    } else if (property.kind === "date") values[id] = value === "today" ? todayIso() : /^\d/.test(String(value)) ? value : null;
    else values[id] = value;
  }
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));
}

export function ordered(properties: Property[], view: View): Property[] {
  const { order } = view.config;
  const at = (p: Property) => {
    const index = order.indexOf(p.id);
    return index < 0 ? order.length + properties.indexOf(p) : index;
  };
  return [...properties].sort((a, b) => at(a) - at(b));
}

export const visible = (properties: Property[], view: View) => ordered(properties, view).filter((p) => !view.config.hidden.includes(p.id));

export function monthOf(iso: string): string[] {
  const [year, month] = iso.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: Math.ceil((offset + days) / 7) * 7 }, (_, i) => new Date(Date.UTC(year, month - 1, 1 - offset + i)).toISOString().slice(0, 10));
}

export function shiftMonth(iso: string, step: number): string {
  const [year, month] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + step, 1)).toISOString().slice(0, 10);
}
