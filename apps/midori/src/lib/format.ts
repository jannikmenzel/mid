import { addDays, lang, locale, parseMoney, t } from "@mid/ui";
import { type Macros, type Meal, type MeasurementValues, type Source, type WorkoutKind } from "./api";

export const MEALS: { key: Meal; label: string }[] = [
  { key: "breakfast", label: t("Breakfast") },
  { key: "lunch", label: t("Lunch") },
  { key: "dinner", label: t("Dinner") },
  { key: "snack", label: t("Snacks") },
];

export function mealAt(hour: number): Meal {
  if (hour >= 4 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 15) return "lunch";
  if (hour >= 17 && hour < 22) return "dinner";
  return "snack";
}

export function mainMealAt(hour: number): Meal {
  if (hour >= 4 && hour < 11) return "breakfast";
  return hour >= 11 && hour < 16 ? "lunch" : "dinner";
}

export function amount(value: number, digits = 1): string {
  return value.toLocaleString(locale(), { maximumFractionDigits: digits });
}

export const rounded = (value: number) => amount(value, value < 10 ? 2 : value < 100 ? 1 : 0);

export const short = (v: number) => (v >= 1000 ? `${amount(v / 1000)}k` : amount(v));

export const percent = (value: number) => `${amount(value, 0)} %`;

export const kcal = (value: number | null) => (value === null ? "-" : `${amount(value, 0)} kcal`);

export function hours(minutes: number): string {
  const rounded = Math.round(minutes);
  const [h, min] = [Math.floor(rounded / 60), rounded % 60];
  return [h > 0 && `${h} h`, (min > 0 || h === 0) && `${min} min`].filter(Boolean).join(" ");
}

export const grams = (value: number | null) => (value === null ? "-" : `${amount(value)} g`);

export function macroParts(m: Macros): string[] {
  return [t("P {value}", { value: grams(m.protein) }), t("C {value}", { value: grams(m.carbs) }), t("F {value}", { value: grams(m.fat) })];
}

export function scale(m: Macros, factor: number): Macros {
  const by = (v: number | null) => (v === null ? null : v * factor);
  return { kcal: by(m.kcal), protein: by(m.protein), carbs: by(m.carbs), fat: by(m.fat) };
}

export function sumMacros(all: Macros[]): Macros {
  const sum = (key: keyof Macros) => all.reduce<number | null>((total, m) => (total === null || m[key] === null ? null : total + m[key]), 0);
  return { kcal: sum("kcal"), protein: sum("protein"), carbs: sum("carbs"), fat: sum("fat") };
}

export const numberText = (value: number) => (lang() === "de" ? String(value).replace(".", ",") : String(value));

export const toInput = (mg: number) => numberText(mg / 1000);

export function toMg(text: string): number | null {
  const hundredths = parseMoney(text);
  return hundredths && hundredths > 0 ? hundredths * 10 : null;
}

export function parseValue(text: string): number | null | undefined {
  const plain = text.trim().replace(",", ".");
  if (!plain) return null;
  return /^(\d+(\.\d*)?|\.\d+)$/.test(plain) ? Number(plain) : undefined;
}

export interface Measure {
  key: keyof MeasurementValues;
  label: string;
  unit: string;
  factor: number;
}

export const MEASURES: Measure[] = [
  { key: "weight_g", label: t("Weight"), unit: "kg", factor: 1000 },
  { key: "body_fat_permille", label: t("Body fat"), unit: "%", factor: 10 },
];

export function fromUnit(text: string, { factor }: Measure): number | null | undefined {
  const value = parseValue(text);
  return typeof value === "number" ? Math.round(value * factor) : value;
}

export const toUnit = (value: number | null, { factor }: Measure) => (value === null ? "" : numberText(value / factor));

export const measureText = (value: number, { factor, unit }: Measure) => `${amount(value / factor)} ${unit}`;

export function parseCount(text: string): number | null | undefined {
  const plain = text.trim();
  if (!plain) return null;
  const separator = lang() === "de" ? "\\." : ",";
  if (!new RegExp(`^(\\d+|[1-9]\\d{0,2}(${separator}\\d{3})+)$`).test(plain)) return undefined;
  return Number(plain.replace(/\D/g, ""));
}

export function parseSigned(text: string): number | null | undefined {
  const [, sign, rest] = /^([+-]?)(.*)$/.exec(text.trim()) ?? ["", "", ""];
  const value = parseCount(rest);
  if (value === null) return sign ? undefined : null;
  return value !== undefined && sign === "-" && value ? -value : value;
}

export function typeDay(text: string, before: string): string {
  const separator = lang() === "de" ? "." : "/";
  const plain = text.replace(/[^\d./]/g, "").replace(/[./]/g, separator);
  if (plain.length <= before.length) return plain;
  const parts = plain.split(separator).slice(0, 3);
  for (const i of [0, 1]) {
    if (parts[i] === undefined) break;
    if (parts[i].length > 2) {
      parts[i + 1] = parts[i].slice(2) + (parts[i + 1] ?? "");
      parts[i] = parts[i].slice(0, 2);
    }
    if (parts[i + 1] === undefined && parts[i].length === 2) parts[i + 1] = "";
    if (parts[i + 1] !== undefined && parts[i].length === 1) parts[i] = `0${parts[i]}`;
  }
  return parts.map((part, i) => part.slice(0, i === 2 ? 4 : 2)).join(separator);
}

export function parseDay(text: string): string | null | undefined {
  const plain = text.trim();
  if (!plain) return null;
  const match = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(plain);
  if (!match) return undefined;
  const iso = `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(iso) ? iso : undefined;
}

type Row = { date: string } & Partial<MeasurementValues>;

const series = (rows: Row[], key: Measure["key"]) =>
  rows.flatMap((row) => {
    const value = row[key];
    return value === null || value === undefined ? [] : [{ date: row.date, value }];
  });

export function latest(rows: Row[], key: Measure["key"]) {
  return series(rows, key).pop() ?? null;
}

export function change(rows: Row[], key: Measure["key"]) {
  const values = series(rows, key);
  const last = values[values.length - 1];
  if (!last) return null;
  const distance = (date: string) => Math.abs(Date.parse(date) - Date.parse(addDays(last.date, -30)));
  const [from, to] = [addDays(last.date, -45), addDays(last.date, -21)];
  let before: (typeof values)[number] | null = null;
  for (const entry of values) {
    if (entry.date < from || entry.date > to) continue;
    if (!before || distance(entry.date) <= distance(before.date)) before = entry;
  }
  return before && { date: before.date, diff: last.value - before.value };
}

export const KINDS: { key: WorkoutKind; label: string }[] = [
  { key: "walking", label: t("Walking") },
  { key: "running", label: t("Running") },
  { key: "cycling", label: t("Cycling") },
  { key: "hiking", label: t("Hiking") },
  { key: "swimming", label: t("Swimming") },
  { key: "strength", label: t("Strength training") },
  { key: "yoga", label: t("Yoga") },
  { key: "team_sport", label: t("Team sport") },
  { key: "other", label: t("Other") },
];

export function sourceText(source: Source | null, imported = false): string | undefined {
  if (!source) return undefined;
  if (source === "health_connect") return "Health Connect";
  return imported ? t("Health Connect, edited") : t("Manual");
}

export const monthYear = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(locale(), { month: "long", year: "numeric" });

export const shortDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(locale(), { day: "2-digit", month: "2-digit" });
