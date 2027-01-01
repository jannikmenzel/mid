import { locale, t } from "@mid/ui";

const pad = (value: number) => String(value).padStart(2, "0");

export function formatDate(date: Date, format: string): string {
  const name = (options: Intl.DateTimeFormatOptions) => date.toLocaleDateString(locale(), options);
  const parts: Record<string, () => string> = {
    YYYY: () => String(date.getFullYear()),
    YY: () => pad(date.getFullYear() % 100),
    MMMM: () => name({ month: "long" }),
    MMM: () => name({ month: "short" }),
    MM: () => pad(date.getMonth() + 1),
    M: () => String(date.getMonth() + 1),
    DD: () => pad(date.getDate()),
    D: () => String(date.getDate()),
    dddd: () => name({ weekday: "long" }),
    ddd: () => name({ weekday: "short" }),
    HH: () => pad(date.getHours()),
    mm: () => pad(date.getMinutes()),
    ss: () => pad(date.getSeconds()),
  };
  return format.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|mm|ss/g, (part, literal?: string) => literal ?? parts[part]());
}

export const fillTemplate = (text: string, title: string, now = new Date()) =>
  text.replace(/\{\{\s*(title|date|time)\s*(?::([^}]*))?\}\}/gi, (_, kind: string, format?: string) => {
    if (kind.toLowerCase() === "title") return title;
    return formatDate(now, format?.trim() || (kind.toLowerCase() === "date" ? "YYYY-MM-DD" : "HH:mm"));
  });

export const titleFrom = (pattern: string, now = new Date()) =>
  fillTemplate(pattern, t("Untitled"), now)
    .replace(/\s*[/\\|<>"?*]\s*/g, "-")
    .replace(/:/g, ".")
    .trim();

export const isDated = (pattern: string) => /\{\{\s*(?:date|time)\b/i.test(pattern);
