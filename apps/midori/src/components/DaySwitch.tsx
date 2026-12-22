import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, DateInput, IconButton, addDays, locale, t, todayIso } from "@mid/ui";
import { useApp } from "../lib/app";

const dayText = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00`).toLocaleDateString(locale(), options);

export function DaySwitch({ days = 1 }: { days?: number }) {
  const { day, setDay } = useApp();
  const today = todayIso();
  const date = day ?? today;
  const show = (next: string) => setDay(next && next !== today ? next : null);
  const first = addDays(date, 1 - days);
  const span: Intl.DateTimeFormatOptions = first.slice(0, 4) === date.slice(0, 4) ? { day: "numeric", month: "short" } : { day: "2-digit", month: "2-digit", year: "2-digit" };
  const label =
    days === 1
      ? dayText(date, { weekday: "short", day: "numeric", month: "long" })
      : `${dayText(first, span)} - ${dayText(date, span)}`;
  return (
    <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
      <DateInput aria-label={t("Date")} className="min-w-0" label={label} value={date} onChange={show} />
      <div className="-mr-2 flex shrink-0 items-center gap-1">
        <IconButton label={days === 1 ? t("Previous day") : t("Previous period")} onClick={() => show(addDays(date, -days))}>
          <ChevronLeft className="size-3.5 touch:size-5" />
        </IconButton>
        <Button size="sm" variant="ghost" onClick={() => setDay(null)}>
          {t("Today")}
        </Button>
        <IconButton label={days === 1 ? t("Next day") : t("Next period")} onClick={() => show(addDays(date, days))}>
          <ChevronRight className="size-3.5 touch:size-5" />
        </IconButton>
      </div>
    </div>
  );
}
