import { date, lang, parseMoney, t, todayIso } from "@mid/ui";

function decimalInput(n: number): string {
  const s = String(n);
  return lang() === "de" ? s.replace(".", ",") : s;
}

export function hours(seconds: number): string {
  return `${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}`;
}

export const HOURS = "HUR";

export function quantityInput(n: number, unit: string | null | undefined): string {
  if (unit !== HOURS) return decimalInput(n);
  const minutes = Math.round(Math.abs(n) * 60);
  return `${n < 0 ? "-" : ""}${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

export function parseDecimal(s: string): number | null {
  const plain = s.replace(/[\s%]/g, "");
  if (!plain) return null;
  const mark = plain.lastIndexOf(",") > plain.lastIndexOf(".") ? "," : ".";
  const value = Number(plain.replace(mark === "," ? /\./g : /,/g, "").replace(mark, "."));
  return Number.isFinite(value) ? value : null;
}

export function parseQuantity(s: string): number | null {
  const clock = s.trim().match(/^(-?)(\d+):(\d{1,2})$/);
  if (clock) return (clock[1] ? -1 : 1) * (Number(clock[2]) + Number(clock[3]) / 60);
  return parseDecimal(s);
}

export function decimalOf(s: string): number | null {
  const value = parseDecimal(s);
  if (value === null && s.trim()) throw invalidNumber(s);
  return value;
}

export function moneyOf(s: string): number | null {
  const value = parseMoney(s);
  if (value === null && s.trim()) throw invalidNumber(s);
  return value;
}

export const invalidNumber = (s: string) => t("Please check the number: {value}", { value: s.trim() });

export const STATUS_LABELS: Record<string, string> = {
  draft: t("Draft"),
  unpaid: t("Outstanding"),
  overdue: t("Overdue"),
  paid: t("Paid"),
  canceled: t("Canceled"),
  scheduled: t("Scheduled"),
  refunded: t("Refunded"),
};

export function retentionEnded(until: string | null | undefined, today = todayIso()): boolean {
  return !!until && until < today;
}

export function keepHint(until: string | null | undefined, today = todayIso()): string {
  return until && !retentionEnded(until, today) ? t("By law, keep it until {date}.", { date: date(until) }) : "";
}
