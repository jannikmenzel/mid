import { addDays, date, periodLabel, t } from "@mid/ui";

export interface DayBar {
  key: string;
  label: string;
  title: string;
  average: boolean;
  value: number | null;
}

type Step = "day" | "week" | "month" | "quarter" | "year";

interface Day {
  date: string;
  value: number | null;
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const monthNumber = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

export function monthStart(day: string, back: number): string {
  const month = monthNumber(day) - back;
  return `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}-01`;
}

export function barStep(from: string, to: string, phone = false): Step {
  const days = daysBetween(from, to) + 1;
  if (days <= (phone ? 14 : 31)) return "day";
  if (days <= 92) return "week";
  const months = monthNumber(to) - monthNumber(from) + 1;
  const [monthly, quarterly] = phone ? [12, 36] : [36, 96];
  return months > quarterly ? "year" : months > monthly ? "quarter" : "month";
}

function keyOf(day: string, to: string, step: Step): string {
  if (step === "day") return day;
  if (step === "week") return addDays(to, -7 * Math.floor(daysBetween(day, to) / 7));
  if (step === "month") return day.slice(0, 7);
  return step === "year" ? day.slice(0, 4) : `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
}

function names(key: string, step: Step, from: string) {
  if (step === "day") return { label: date(key).slice(0, 5), title: date(key) };
  if (step === "week") {
    const start = addDays(key, -6);
    return { label: date(key).slice(0, 5), title: `${date(start < from ? from : start)} - ${date(key)}` };
  }
  return { label: periodLabel(key), title: periodLabel(key, true) };
}

export function dayBars(days: Day[], from: string, to: string, phone = false): DayBar[] {
  const step = barStep(from, to, phone);
  const groups = new Map<string, number[]>();
  for (let day = from; day <= to; day = addDays(day, 1)) groups.set(keyOf(day, to, step), []);
  for (const d of days) if (d.value !== null && d.date >= from && d.date <= to) groups.get(keyOf(d.date, to, step))?.push(d.value);
  return [...groups].map(([key, values]) => ({
    key,
    ...names(key, step, from),
    average: step !== "day",
    value: values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : null,
  }));
}

export type Range = "week" | "month" | "3m" | "6m" | "1y" | "all";

export const RANGES: { value: Range; label: string }[] = [
  { value: "week", label: t("1W") },
  { value: "month", label: t("1M") },
  { value: "3m", label: t("3M") },
  { value: "6m", label: t("6M") },
  { value: "1y", label: t("1Y") },
  { value: "all", label: t("All") },
];

export const AVERAGES: Record<Range, string> = {
  week: t("Avg. {n} days", { n: 7 }),
  month: t("Avg. {n} days", { n: 30 }),
  "3m": t("Avg. 3 months"),
  "6m": t("Avg. 6 months"),
  "1y": t("Avg. 1 year"),
  all: t("Avg. overall"),
};

export const EARLIEST = "2000-01-01";

export function rangeStart(days: Day[], range: Range, to: string): string {
  if (range === "all") return days.find((d) => d.value !== null)?.date ?? to;
  if (range === "6m") return monthStart(to, 5);
  if (range === "1y") return monthStart(to, 11);
  return addDays(to, { week: -6, month: -29, "3m": -90 }[range]);
}

export const rangeBars = (days: Day[], range: Range, to: string, phone = false) => dayBars(days, rangeStart(days, range, to), to, phone);
