import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Button, cx, Empty, isTouch, Segmented, t, todayIso } from "@mid/ui";
import type { PageRow, Property, Value } from "../lib/api";
import { useApp } from "../lib/app";
import { addDays, days, spanOf } from "../lib/chart";
import { colorOf, titleOf } from "../lib/labels";
import { dateProperty, endProperty, groupProperty, groupsOf } from "../lib/rows";
import { formatDay } from "../lib/text";
import { usePageMenu } from "./ContextMenu";
import { PageIcon } from "./PageIcon";
import { GroupLabel } from "./TableView";
import { NewRow, type ViewProps } from "./Views";

const ZOOMS = [
  { value: "week", label: t("Weeks") },
  { value: "month", label: t("Months") },
  { value: "year", label: t("Years") },
] as const;
type Zoom = (typeof ZOOMS)[number]["value"];
const SCALE: Record<Zoom, number> = { week: 32, month: 8, year: 2 };
const PAD: Record<Zoom, number> = { week: 14, month: 45, year: 180 };
const LIMIT = 365 * 30;

type Span = { from: string; to: string };
type Drag = { id: string; edge: "start" | "end" | "both"; x: number; by: number };

function marksOf(first: string, count: number, zoom: Zoom) {
  const marks: { at: number; label: string; strong: boolean }[] = [];
  for (let at = 0; at < count; at++) {
    const day = addDays(first, at);
    const starts = day.endsWith("-01");
    if (zoom === "week") marks.push({ at, label: formatDay(day, starts || !at ? { day: "numeric", month: "short" } : { day: "numeric" }), strong: starts });
    else if (starts && zoom === "month") marks.push({ at, label: formatDay(day, { month: "short", year: "2-digit" }), strong: day.slice(5, 7) === "01" });
    else if (starts && zoom === "year" && ["01", "04", "07", "10"].includes(day.slice(5, 7))) marks.push({ at, label: formatDay(day, { month: "short", year: "2-digit" }), strong: day.slice(5, 7) === "01" });
  }
  return marks;
}

export function TimelineView({ type, view, rows, pages, onSet, onNew }: ViewProps) {
  const { openPage } = useApp();
  const menu = usePageMenu();
  const [zoom, setZoom] = useState<Zoom>("month");
  const [drag, setDrag] = useState<Drag | null>(null);
  const moved = useRef(false);
  const area = useRef<HTMLDivElement>(null);
  const start = dateProperty(type.properties, view);
  const end = endProperty(type.properties, view);
  const today = todayIso();
  const spans = useMemo(() => new Map(start ? rows.flatMap((row) => ((span) => (span ? [[row.id, span] as const] : []))(spanOf(row, start, end))) : []), [rows, start, end]);
  const group = groupProperty(type.properties, view);
  const shown = rows.filter((row) => spans.has(row.id)).sort((a, b) => spans.get(a.id)!.from.localeCompare(spans.get(b.id)!.from));
  const near = [today, ...[...spans.values()].flatMap((span) => [span.from, span.to])].filter((day) => Math.abs(days(today, day)) < LIMIT / 2).sort();
  const first = addDays(near[0], -PAD[zoom]);
  const count = days(first, near[near.length - 1]) + PAD[zoom] + 1;
  const scale = SCALE[zoom];
  const marks = useMemo(() => marksOf(first, count, zoom), [first, count, zoom]);
  const [seen, setSeen] = useState<[from: number, to: number] | null>(null);
  const look = () => {
    const box = area.current;
    if (!box?.clientWidth) return;
    const page = Math.floor(box.scrollLeft / box.clientWidth);
    const next: [number, number] = [((page - 1) * box.clientWidth) / scale, ((page + 3) * box.clientWidth) / scale];
    setSeen((before) => (before?.[0] === next[0] && before[1] === next[1] ? before : next));
  };
  const visible = seen ? marks.filter((mark) => mark.at >= seen[0] && mark.at <= seen[1]) : marks;
  const jump = () => {
    const box = area.current;
    if (box) box.scrollLeft = days(first, today) * scale - box.clientWidth / 3;
    look();
  };
  useLayoutEffect(jump, [zoom, Boolean(start)]);
  useEffect(() => {
    if (!drag) return;
    const cancel = (e: KeyboardEvent) => e.key === "Escape" && setDrag(null);
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [drag]);
  if (!start) return <Empty title={t("A timeline needs a property of the kind date.")} />;

  const during = (row: PageRow): Span => {
    const { from, to } = spans.get(row.id)!;
    if (drag?.id !== row.id) return { from, to };
    if (drag.edge === "both") return { from: addDays(from, drag.by), to: addDays(to, drag.by) };
    if (drag.edge === "start") return { from: [addDays(from, drag.by), to].sort()[0], to };
    return { from, to: [addDays(to, drag.by), from].sort()[1] };
  };
  const grab = (row: PageRow, edge: Drag["edge"]) => (e: PointerEvent<HTMLElement>) => {
    if (e.button || isTouch()) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    moved.current = false;
    setDrag({ id: row.id, edge, x: e.clientX, by: 0 });
  };
  const pull = (e: PointerEvent) => {
    if (!drag) return;
    const by = Math.round((e.clientX - drag.x) / scale);
    if (by) moved.current = true;
    if (by !== drag.by) setDrag({ ...drag, by });
  };
  const drop = (row: PageRow) => {
    if (!drag) return;
    const before = spans.get(row.id)!;
    const after = during(row);
    const ends = Boolean(end && row.values[end.id]);
    const longer = drag.edge === "both" ? ends && after.to !== before.to : after.to !== before.to || (!ends && after.to > after.from);
    setDrag(null);
    const write = async (property: Property, day: string) => {
      const old: Value = row.values[property.id] ?? null;
      await onSet(row.id, property.id, day + (typeof old === "string" ? old.slice(10) : ""));
    };
    void (async () => {
      if (after.from !== before.from) await write(start, after.from);
      if (end && longer) await write(end, after.to);
    })();
  };
  const grips = { onPointerMove: pull, onPointerCancel: () => setDrag(null) };

  const line = (row: PageRow) => {
    const { from, to } = during(row);
    const width = Math.max(8, (days(from, to) + 1) * scale);
    const tone = group?.kind === "select" ? colorOf(group.options.find((option) => option.id === row.values[group.id])?.color) : null;
    const color = tone ?? "var(--fg)";
    const roomy = width > 140;
    const text = (
      <span className="sticky left-2 flex w-fit max-w-full min-w-0 items-center gap-1.5">
        <PageIcon icon={row.icon} fallback={type.icon} className="size-3" />
        <span className="truncate">{titleOf(row)}</span>
      </span>
    );
    return (
      <div key={row.id} className="relative h-9 touch:h-12">
        <div className="absolute inset-y-1 flex items-center" style={{ left: days(first, from) * scale }}>
          <button
            type="button"
            title={`${titleOf(row)}: ${formatDay(from, { day: "numeric", month: "short", year: "numeric" })}${to > from ? ` - ${formatDay(to, { day: "numeric", month: "short", year: "numeric" })}` : ""}`}
            onClick={() => !moved.current && openPage(row.id)}
            onContextMenu={(e) => menu(e, row)}
            onPointerDown={grab(row, "both")}
            onPointerUp={() => drop(row)}
            {...grips}
            className={cx("group/span relative h-full shrink-0 touch-pan-x rounded-md border px-2 text-left text-xs", drag?.id === row.id ? "cursor-grabbing" : "cursor-pointer")}
            style={{ width, background: `color-mix(in srgb, ${color} 14%, var(--panel))`, borderColor: `color-mix(in srgb, ${color} 34%, transparent)` }}
          >
            {roomy && text}
            {(["start", "end"] as const).map(
              (edge) =>
                (edge === "start" || end) &&
                width > 20 && <span key={edge} aria-hidden onPointerDown={grab(row, edge)} onPointerUp={(e) => (e.stopPropagation(), drop(row))} {...grips} className={cx("absolute inset-y-0 w-2 cursor-ew-resize", edge === "start" ? "left-0" : "right-0")} />,
            )}
          </button>
          {!roomy && (
            <span aria-hidden className="pointer-events-none ml-1.5 max-w-60 text-xs whitespace-nowrap">
              {text}
            </span>
          )}
        </div>
      </div>
    );
  };
  const groups = group ? groupsOf(group, shown, pages).filter((part) => part.rows.length) : null;
  return (
    <div className="flex flex-col gap-2 pt-2">
      <header className="flex items-center justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={jump}>
          {t("Today")}
        </Button>
        <Segmented items={[...ZOOMS]} value={zoom} onChange={setZoom} />
      </header>
      <div className="pane rounded-lg border border-line">
        <div ref={area} onScroll={look} className="overflow-x-auto">
          <div className="relative min-w-full overflow-clip pb-2" style={{ width: count * scale }}>
            <div aria-hidden className="relative h-7 border-b border-line text-2xs text-muted">
              {visible.map((mark) => (
                <span key={mark.at} className={cx("tabular absolute top-1.5 pl-1.5 whitespace-nowrap", mark.strong && "font-medium text-fg")} style={{ left: mark.at * scale }}>
                  {mark.label}
                </span>
              ))}
            </div>
            <div aria-hidden className="pointer-events-none absolute inset-0 top-7">
              {visible.map((mark) => (
                <span key={mark.at} className={cx("absolute inset-y-0 w-px bg-line", !mark.strong && "opacity-50")} style={{ left: mark.at * scale }} />
              ))}
              <span className="absolute inset-y-0 w-px bg-neg" style={{ left: (days(first, today) + 0.5) * scale }} />
            </div>
            {groups && group
              ? groups.map((part) => (
                  <section key={part.id} aria-label={part.label} className="pt-1">
                    <h4 className="sticky left-0 z-10 flex w-fit max-w-60 items-center px-2.5 py-1 text-xs">
                      <GroupLabel property={group} id={part.id} label={part.label} />
                    </h4>
                    {part.rows.map(line)}
                  </section>
                ))
              : shown.map(line)}
          </div>
        </div>
        <NewRow onNew={() => onNew({ [start.id]: today })} />
      </div>
    </div>
  );
}
