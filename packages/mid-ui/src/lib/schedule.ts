import { addDays, isoDate } from "./format";
import { t } from "./i18n";

export type Frequency = "weekly" | "biweekly" | "monthly" | "monthly_last_day" | "quarterly" | "half_yearly" | "yearly" | "custom";

export const FREQUENCIES: Record<Frequency, string> = {
  weekly: t("Weekly"),
  biweekly: t("Every 2 weeks"),
  monthly: t("Monthly"),
  monthly_last_day: t("Monthly on the last day"),
  quarterly: t("Quarterly"),
  half_yearly: t("Every 6 months"),
  yearly: t("Yearly"),
  custom: t("Every X days"),
};

const MONTHS: Partial<Record<Frequency, number>> = { monthly: 1, monthly_last_day: 1, quarterly: 3, half_yearly: 6, yearly: 12 };

export function frequencyLabel(frequency: Frequency, intervalDays?: number | null): string {
  return frequency === "custom" ? t("Every {n} days", { n: intervalDays ?? 0 }) : FREQUENCIES[frequency];
}

export function nextDue(frequency: Frequency, from: string, intervalDays?: number | null): string {
  const months = MONTHS[frequency];
  if (!months) return addDays(from, frequency === "weekly" ? 7 : frequency === "biweekly" ? 14 : Math.max(1, intervalDays || 30));
  const [y, m, d] = from.split("-").map(Number);
  const last = new Date(y, m - 1 + months + 1, 0, 12).getDate();
  return isoDate(new Date(y, m - 1 + months, frequency === "monthly_last_day" ? last : Math.min(d, last), 12));
}
