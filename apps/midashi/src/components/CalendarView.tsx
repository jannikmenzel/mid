import { useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Button, cx, Empty, IconButton, isTouch, t, todayIso, useCompact } from "@mid/ui";
import type { PageRow } from "../lib/api";
import { useApp } from "../lib/app";
import { titleOf } from "../lib/labels";
import { dateProperty, monthOf, shiftMonth } from "../lib/rows";
import { formatDay } from "../lib/text";
import { usePageMenu } from "./ContextMenu";
import { PageIcon } from "./PageIcon";
import { PAGE_DRAG, type ViewProps } from "./Views";

const SHOWN = 4;

export function CalendarView({ type, view, rows, onSet, onNew }: ViewProps) {
  const { openPage } = useApp();
  const menu = usePageMenu();
  const compact = useCompact();
  const today = todayIso();
  const [month, setMonth] = useState(today);
  const [picked, setPicked] = useState(today);
  const [over, setOver] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const property = dateProperty(type.properties, view);
  if (!property) return <Empty title={t("A calendar needs a property of the kind date.")} />;
  const momentOf = (row: PageRow) => String(row.values[property.id] ?? "");
  const byDay = new Map<string, PageRow[]>();
  for (const row of rows) {
    const day = momentOf(row).slice(0, 10);
    if (day) byDay.set(day, [...(byDay.get(day) ?? []), row]);
  }
  byDay.forEach((list) => list.sort((a, b) => momentOf(a).localeCompare(momentOf(b))));
  const days = monthOf(month);
  const move = (id: string, day: string) => {
    const row = rows.find((item) => item.id === id);
    if (row && momentOf(row).slice(0, 10) !== day) void onSet(id, property.id, `${day}${momentOf(row).slice(10)}`);
  };
  const entry = (row: PageRow) => (
    <button
      key={row.id}
      type="button"
      draggable={!isTouch()}
      onDragStart={(e) => {
        e.dataTransfer.setData(PAGE_DRAG, row.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => openPage(row.id)}
      onContextMenu={(e) => menu(e, row)}
      title={titleOf(row)}
      className="flex w-full min-w-0 items-center gap-1 rounded bg-subtle px-1.5 py-0.5 text-left text-xs hover:bg-hover max-md:py-2.5 max-md:text-body"
    >
      <PageIcon icon={row.icon} fallback={type.icon} className="size-3" />
      <span className="min-w-0 flex-1 truncate">{titleOf(row)}</span>
      {momentOf(row).length > 10 && <span className="tabular shrink-0 text-2xs text-muted">{momentOf(row).slice(11, 16)}</span>}
    </button>
  );
  return (
    <div className="flex flex-col gap-2 pt-2">
      <header className="flex items-center gap-1">
        <h3 className="min-w-0 flex-1 truncate text-body font-medium">{formatDay(month, { month: "long", year: "numeric" })}</h3>
        <Button size="sm" variant="ghost" onClick={() => (setMonth(today), setPicked(today))}>
          {t("Today")}
        </Button>
        <IconButton label={t("Previous month")} onClick={() => setMonth(shiftMonth(month, -1))}>
          <ChevronLeft className="size-3.5" />
        </IconButton>
        <IconButton label={t("Next month")} onClick={() => setMonth(shiftMonth(month, 1))}>
          <ChevronRight className="size-3.5" />
        </IconButton>
      </header>
      <div className="pane grid grid-cols-7 overflow-hidden rounded-lg border border-line [&>*]:border-line">
        {days.slice(0, 7).map((day) => (
          <div key={day} className="border-b px-1.5 py-1 text-2xs text-muted max-md:text-center">
            {formatDay(day, { weekday: "short" })}
          </div>
        ))}
        {days.map((day, index) => {
          const list = byDay.get(day) ?? [];
          const outside = day.slice(0, 7) !== month.slice(0, 7);
          const label = formatDay(day, { day: "numeric", month: "long", year: "numeric" });
          const number = <span className={cx("tabular inline-flex size-5 items-center justify-center rounded-full text-2xs", day === today ? "bg-accent text-accent-fg" : outside ? "text-muted/60" : "text-muted")}>{Number(day.slice(8))}</span>;
          const edge = cx(index % 7 !== 6 && "border-r", index < days.length - 7 && "border-b");
          if (compact)
            return (
              <button key={day} type="button" aria-label={label} aria-pressed={picked === day} onClick={() => setPicked(day)} className={cx("flex h-12 flex-col items-center gap-1 pt-1.5", edge, picked === day && "bg-hover")}>
                {number}
                <span className={cx("size-1.5 rounded-full", list.length > 0 && "bg-fg/50")} />
              </button>
            );
          return (
            <section
              key={day}
              aria-label={label}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(PAGE_DRAG)) return;
                e.preventDefault();
                setOver(day);
              }}
              onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)}
              onDrop={(e) => {
                const id = e.dataTransfer.getData(PAGE_DRAG);
                setOver(null);
                if (!id) return;
                e.preventDefault();
                move(id, day);
              }}
              className={cx("group/day flex min-h-28 min-w-0 flex-col gap-1 p-1", edge, over === day && "bg-hover")}
            >
              <header className="flex items-center justify-between">
                {number}
                <IconButton label={`${t("New page")}: ${label}`} className="size-5! opacity-0 group-hover/day:opacity-100 focus-visible:opacity-100" onClick={() => onNew({ [property.id]: day })}>
                  <Plus className="size-3" />
                </IconButton>
              </header>
              {(open === day ? list : list.slice(0, SHOWN)).map(entry)}
              {list.length > SHOWN && open !== day && (
                <button type="button" onClick={() => setOpen(day)} className="px-1.5 text-left text-2xs text-muted hover:text-fg">
                  {t("{n} more", { n: list.length - SHOWN })}
                </button>
              )}
            </section>
          );
        })}
      </div>
      {compact && (
        <section className="flex flex-col gap-1.5" aria-label={formatDay(picked, { day: "numeric", month: "long" })}>
          <header className="flex items-center justify-between">
            <h4 className="text-body font-medium">{formatDay(picked, { weekday: "long", day: "numeric", month: "long" })}</h4>
            <IconButton label={t("New page")} onClick={() => onNew({ [property.id]: picked })}>
              <Plus className="size-4" />
            </IconButton>
          </header>
          {(byDay.get(picked) ?? []).map(entry)}
        </section>
      )}
    </div>
  );
}
