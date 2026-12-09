import { Fragment, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, House, Plus } from "lucide-react";
import { date, duration, isoDate, todayIso, Button, Card, Empty, IconButton, Segmented, ToolButton, cx, locale, t, Sep, TABLE_HEAD } from "@mid/ui";
import { type Entry } from "../lib/api";

type View = "calendar" | "list";

const VIEW_KEY = "tracker-view";

function readView(): View {
  try {
    if (localStorage.getItem(VIEW_KEY) === "list") return "list";
  } catch {
  }
  return "calendar";
}

const LIST_GRID = "grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)_7rem_6rem_4.5rem] items-center gap-x-4";

const listDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(locale(), { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });

const WEEKDAYS = [t("Mo"), t("Tu"), t("We"), t("Th"), t("Fr"), t("Sa"), t("Su")];
const weekdays = (mondayFirst: boolean) => (mondayFirst ? WEEKDAYS : [WEEKDAYS[6], ...WEEKDAYS.slice(0, 6)]);
const hoursMinutes = (seconds: number) => duration(seconds).replace(" h", "");

function groupByDay(entries: Entry[]) {
  const byDay = new Map<string, Entry[]>();
  for (const e of entries.filter((x) => x.stop)) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);
  for (const list of byDay.values()) list.sort((a, b) => a.start.localeCompare(b.start));
  const totals = new Map<string, number>();
  for (const [day, list] of byDay) totals.set(day, list.reduce((s, e) => s + e.duration, 0));
  return { byDay, totals };
}

const time = (ts: string) => new Date(ts).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });

function EntryStatus({ entry }: { entry: Entry }) {
  return entry.billed ? <span className="tabular truncate text-xs text-muted">{entry.invoice_number ?? t("billed")}</span> : <span className="flex items-center gap-1.5 text-xs text-muted"><span className="size-1.5 shrink-0 rounded-full bg-warn" />{t("unbilled")}</span>;
}

function EntryRow({ entry: e, onEdit, onOpenProject }: { entry: Entry; onEdit: () => void; onOpenProject: (projectId: string) => void }) {
  return (
    <div onClick={onEdit} className={cx(LIST_GRID, "relative cursor-pointer px-4 py-2.5 text-body hover:bg-subtle")}>
      <button
        type="button"
        aria-label={t("Edit time entry")}
        onClick={(ev) => {
          ev.stopPropagation();
          onEdit();
        }}
        className="absolute inset-0 focus-visible:bg-subtle focus-visible:outline-none"
      />
      <ProjectLink entry={e} onOpenProject={onOpenProject} />
      <span className="relative truncate text-muted" data-selectable>
        {e.description?.trim() || t("No description")}
      </span>
      <span className="relative min-w-0">
        <EntryStatus entry={e} />
      </span>
      <span className="relative tabular-nums text-xs text-muted">
        {time(e.start)}–{e.stop && time(e.stop)}
      </span>
      <span className="tabular relative text-right">{duration(e.duration)}</span>
    </div>
  );
}

export function calendarRange(month: string, mondayFirst = true): { from: string; to: string; days: string[] } {
  const [y, m] = month.split("-").map(Number);
  const offset = (d: Date) => (mondayFirst ? (d.getDay() + 6) % 7 : d.getDay());
  const first = new Date(y, m - 1, 1, 12);
  const days = Array.from({ length: 42 }, (_, i) => isoDate(new Date(y, m - 1, 1 - offset(first) + i, 12)));
  return { from: days[0], to: days[days.length - 1], days };
}

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  return isoDate(new Date(y, m - 1 + by, 1, 12)).slice(0, 7);
}

export function TrackerCalendar({
  month,
  onMonth,
  selected,
  onSelect,
  entries,
  onOpenProject,
  onNewEntry,
  onEditEntry,
  onHomeOffice,
  canAdd,
  mondayFirst,
  weeklyLimitHours,
}: {
  month: string;
  onMonth: Dispatch<SetStateAction<string>>;
  selected: string;
  onSelect: (day: string) => void;
  entries: Entry[];
  onOpenProject: (projectId: string) => void;
  onNewEntry: (day: string) => void;
  onEditEntry: (e: Entry) => void;
  onHomeOffice: (day: string, applies: boolean) => void;
  canAdd: boolean;
  mondayFirst: boolean;
  weeklyLimitHours: number;
}) {
  const { days } = calendarRange(month, mondayFirst);
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
  const showWeeks = weeklyLimitHours > 0;
  const columns = showWeeks ? "grid-cols-[repeat(7,minmax(0,1fr))_4.5rem]" : "grid-cols-7";
  const today = todayIso();

  const { byDay, totals } = useMemo(() => groupByDay(entries), [entries]);
  const dayTotal = (day: string) => totals.get(day) ?? 0;
  const monthDays = useMemo(() => [...byDay.keys()].filter((d) => d.startsWith(month)).sort().reverse(), [byDay, month]);

  const monthTotal = days.filter((d) => d.startsWith(month)).reduce((s, d) => s + dayTotal(d), 0);
  const title = new Date(`${month}-01T12:00:00`).toLocaleDateString(locale(), { month: "long", year: "numeric" });
  const dayEntries = byDay.get(selected) ?? [];
  const [view, setViewState] = useState<View>(readView);
  const setView = (v: View) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
    }
  };

  const toolbar = (
    <div className="flex flex-1 items-center justify-between gap-3">
      <Segmented
        items={[
          { value: "calendar", label: t("Calendar") },
          { value: "list", label: t("List") },
        ]}
        value={view}
        onChange={setView}
      />
      <div className="flex items-center gap-1">
        <span className="mr-2 text-xs text-muted">
          <span className="text-fg">{title}</span>
          <Sep />
          <span className="tabular">{duration(monthTotal)}</span>
        </span>
        <IconButton label={t("Previous month")} onClick={() => onMonth((m) => shiftMonth(m, -1))}>
          <ChevronLeft className="size-3.5" />
        </IconButton>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onMonth(today.slice(0, 7));
            onSelect(today);
          }}
        >
          {t("Today")}
        </Button>
        <IconButton label={t("Next month")} onClick={() => onMonth((m) => shiftMonth(m, 1))}>
          <ChevronRight className="size-3.5" />
        </IconButton>
      </div>
    </div>
  );

  if (view === "list") {
    return (
      <Card actions={toolbar} className="overflow-hidden">
        <EntryList
          days={monthDays}
          byDay={byDay}
          dayTotal={dayTotal}
          emptyDay={month === today.slice(0, 7) ? today : `${month}-01`}
          onOpenProject={onOpenProject}
          onNewEntry={onNewEntry}
          onEditEntry={onEditEntry}
          onHomeOffice={onHomeOffice}
          canAdd={canAdd}
        />
      </Card>
    );
  }

  return (
    <Card actions={toolbar}>
      <div className={cx("grid border-b border-line text-2xs text-muted", columns)}>
        {weekdays(mondayFirst).map((w) => (
          <div key={w} className="px-2 py-1.5">
            {w}
          </div>
        ))}
        {showWeeks && <div className="border-l-2 border-line px-2 py-1.5 text-right font-medium text-fg">{t("Week")}</div>}
      </div>

      <div className={cx("grid", columns)}>
        {weeks.map((week, row) => {
          const current = week.some((d) => d.startsWith(month));
          const weekTotal = week.reduce((s, d) => s + dayTotal(d), 0);
          const over = current && weekTotal > weeklyLimitHours * 3600;
          const lastRow = row === weeks.length - 1;
          return (
            <Fragment key={week[0]}>
        {week.map((day, col) => {
          const list = byDay.get(day) ?? [];
          const total = dayTotal(day);
          const projects = [...new Map(list.map((e) => [e.project_id, e.project_name])).values()];
          const inMonth = day.startsWith(month);
          const isSel = day === selected;
          return (
            <button
              key={day}
              type="button"
              onClick={() => onSelect(day)}
              onDoubleClick={() => canAdd && onNewEntry(day)}
              aria-label={`${date(day)}${total ? `, ${duration(total)}` : ""}`}
              aria-pressed={isSel}
              className={cx(
                "flex min-h-24 min-w-0 flex-col gap-1 border-line p-2 text-left outline-none hover:bg-subtle focus-visible:bg-subtle",
                col !== 6 && "border-r",
                !lastRow && "border-b",
                !inMonth && "bg-subtle/50",
                isSel && "bg-subtle shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--muted)_35%,transparent)]",
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  className={cx(
                    "tabular-nums inline-flex size-5 items-center justify-center rounded-full text-2xs",
                    day === today ? "bg-accent/15 font-semibold text-accent" : inMonth ? "text-fg" : "text-muted",
                  )}
                >
                  {Number(day.slice(8))}
                </span>
                {total > 0 && <span className="tabular text-2xs text-muted">{duration(total).replace(" h", "")}</span>}
              </div>
              {projects.slice(0, 2).map((name) => (
                <span key={name} className="truncate rounded bg-info/12 px-1 py-px text-[10px] font-medium text-info">
                  {name}
                </span>
              ))}
              {projects.length > 2 && <span className="px-1 text-[10px] text-muted">{t("+{n} more", { n: projects.length - 2 })}</span>}
            </button>
          );
        })}
              {showWeeks && (
                <div
                  className={cx("flex flex-col items-end gap-1 border-l-2 border-line p-2 text-right", !lastRow && "border-b", over && "bg-neg/8")}
                  title={over ? t("{time} over the weekly limit", { time: duration(weekTotal - weeklyLimitHours * 3600) }) : undefined}
                >
                  <span className={cx("tabular text-body font-semibold", over ? "text-neg" : weekTotal > 0 ? "text-fg" : "text-muted")}>
                    {current && (weekTotal > 0 ? hoursMinutes(weekTotal) : "–")}
                  </span>
                  {over && <AlertTriangle className="size-3.5 text-neg" aria-label={t("{time} over the weekly limit", { time: duration(weekTotal - weeklyLimitHours * 3600) })} />}
                </div>
              )}
            </Fragment>
          );
        })}
      </div>

      <div className="border-t border-line">
        <div className="flex items-center gap-3 border-b border-line bg-subtle px-4 py-1.5 text-xs text-muted">
          <span>
            <span className="text-fg">{selected === today ? t("Today") : date(selected)}</span>
            {dayEntries.length > 0 && (
              <span className="tabular">
                <Sep />
                {duration(dayTotal(selected))}
              </span>
            )}
          </span>
          {dayEntries.length > 0 && <HomeOfficeToggle day={selected} entries={dayEntries} onHomeOffice={onHomeOffice} />}
          <AddButton onClick={() => onNewEntry(selected)} disabled={!canAdd} />
        </div>
        {dayEntries.length === 0 ? (
          <Empty title={t("No entries on this day")} />
        ) : (
          <div className="divide-y divide-line">
            {dayEntries.map((e) => (
              <EntryRow key={e.id} entry={e} onEdit={() => onEditEntry(e)} onOpenProject={onOpenProject} />
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

function ProjectLink({ entry, onOpenProject }: { entry: Entry; onOpenProject: (projectId: string) => void }) {
  return (
    <button
      type="button"
      className="relative truncate text-left font-medium hover:underline"
      onClick={(ev) => {
        ev.stopPropagation();
        onOpenProject(entry.project_id);
      }}
    >
      {entry.project_name}
    </button>
  );
}

function HomeOfficeToggle({ day, entries, onHomeOffice }: { day: string; entries: Entry[]; onHomeOffice: (day: string, applies: boolean) => void }) {
  const on = entries[0].home_office;
  return (
    <button
      type="button"
      aria-pressed={on}
      title={t("Counts towards the home office allowance in the tax return")}
      onClick={() => onHomeOffice(day, !on)}
      className={cx(
        "-my-1 inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2 text-2xs font-medium touch:h-9 touch:px-3",
        on ? "bg-info/12 text-info hover:bg-info/18" : "text-muted hover:bg-hover hover:text-fg",
      )}
    >
      <House className="size-3" fill={on ? "currentColor" : "none"} fillOpacity={on ? 0.25 : 0} />
      {t("Home office")}
    </button>
  );
}

function AddButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <ToolButton aria-label={t("Add time")} title={t("Add time")} onClick={onClick} disabled={disabled} className="-my-1 ml-auto size-6 disabled:opacity-40 disabled:hover:bg-transparent">
      <Plus className="size-4" />
    </ToolButton>
  );
}

function EntryList({
  days,
  byDay,
  dayTotal,
  emptyDay,
  onOpenProject,
  onNewEntry,
  onEditEntry,
  onHomeOffice,
  canAdd,
}: {
  days: string[];
  byDay: Map<string, Entry[]>;
  dayTotal: (day: string) => number;
  emptyDay: string;
  onOpenProject: (projectId: string) => void;
  onNewEntry: (day: string) => void;
  onEditEntry: (e: Entry) => void;
  onHomeOffice: (day: string, applies: boolean) => void;
  canAdd: boolean;
}) {
  if (days.length === 0) {
    return (
      <Empty
        title={t("No time tracked this month")}
        action={
          <Button size="sm" icon={<Plus className="size-3" />} onClick={() => onNewEntry(emptyDay)} disabled={!canAdd}>
            {t("Add time")}
          </Button>
        }
      />
    );
  }
  return (
    <>
      <div className={cx(LIST_GRID, TABLE_HEAD, "px-4")}>
        <span>{t("Project")}</span>
        <span>{t("Description")}</span>
        <span>{t("Status")}</span>
        <span>{t("Time")}</span>
        <span className="text-right">{t("Tracked")}</span>
      </div>
      {days.map((day) => {
        const list = byDay.get(day)!;
        return (
          <div key={day} className="divide-y divide-line border-b border-line last:border-0">
            <div className="flex items-center gap-3 bg-subtle px-4 py-1.5 text-xs text-muted">
              <span>
                <span className="tabular-nums text-fg">{listDay(day)}</span>
                <span className="tabular">
                  <Sep />
                  {duration(dayTotal(day))}
                </span>
              </span>
              <HomeOfficeToggle day={day} entries={list} onHomeOffice={onHomeOffice} />
              <AddButton onClick={() => onNewEntry(day)} disabled={!canAdd} />
            </div>
            {list.map((e) => (
              <EntryRow key={e.id} entry={e} onEdit={() => onEditEntry(e)} onOpenProject={onOpenProject} />
            ))}
          </div>
        );
      })}
    </>
  );
}
