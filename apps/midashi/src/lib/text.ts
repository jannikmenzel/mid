import { locale } from "@mid/ui";

export { locale, t } from "@mid/ui";

export const formatDay = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(locale(), options);

export function formatMoment(value: string): string {
  const day = formatDay(value, { day: "numeric", month: "short", year: "numeric" });
  return value.length > 10 ? `${day}, ${value.slice(11, 16)}` : day;
}
