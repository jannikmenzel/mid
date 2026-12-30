import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { Button, cx, Empty, IconButton, isTouch, PickSelect, relativeTime, t } from "@mid/ui";
import { api, type Filter, type Kind, type PageRow, type PageType, type Property, type Size, type Value, type View, type ViewConfig } from "../lib/api";
import { useApp } from "../lib/app";
import { titleOf } from "../lib/labels";
import { groupProperty, groupsOf, regroup, sectionsOf, visible } from "../lib/rows";
import { usePageMenu } from "./ContextMenu";
import { PageIcon } from "./PageIcon";
import { PageItem } from "./PageList";
import { GroupLabel, startOf } from "./TableView";
import { listOf, ValueText, type PageMap } from "./ValueText";

export interface ViewProps {
  type: PageType;
  view: View;
  rows: PageRow[];
  every: PageRow[];
  pages: PageMap;
  fresh: string | null;
  onNamed: (id: string | null) => void;
  onSet: (page: string, property: string, value: Value) => Promise<unknown>;
  onNew: (values?: Record<string, Value>, below?: boolean) => void;
  onConfig: (patch: Partial<ViewConfig>) => unknown;
  onFilter: (filter: Filter) => void;
  onOpen: (() => void) | null;
}

const COLUMN: Record<Size, string> = { small: "w-52 shrink-0", medium: "w-64 shrink-0", large: "w-88 shrink-0", auto: "min-w-40 flex-1" };

export const PAGE_DRAG = "application/x-midashi-page";

const NAMED: Kind[] = ["number", "checkbox"];
const filled = (value: Value | undefined) => value !== undefined && value !== null && value !== "";

function details(properties: Property[], row: PageRow, pages: PageMap): ReactNode[] {
  return properties.filter((p) => filled(row.values[p.id])).map((p) => (
    <span key={p.id} className="inline-flex min-w-0 max-w-full items-center gap-1">
      {NAMED.includes(p.kind) && <span className="shrink-0">{p.name}:</span>}
      <ValueText property={p} value={row.values[p.id]} pages={pages} />
    </span>
  ));
}

export function NewRow({ onNew }: { onNew: () => void }) {
  return (
    <button type="button" onClick={onNew} className="flex h-9 w-full items-center gap-2 px-4 text-left text-body text-muted hover:bg-hover hover:text-fg touch:h-12">
      <Plus className="size-3.5" />
      {t("New")}
    </button>
  );
}

export function ListView({ type, view, rows, pages, onNew }: ViewProps) {
  const group = groupProperty(type.properties, view);
  const properties = visible(type.properties, view).filter((p) => p.id !== group?.id);
  const list = (items: PageRow[]) => (
    <ul>
      {items.map((row) => (
        <PageItem key={row.id} page={row} types={[type]} meta={details(properties, row, pages)} value={<span className="text-xs text-muted">{relativeTime(row.changed_at)}</span>} />
      ))}
    </ul>
  );
  if (!group)
    return (
      <div className="pane border-t border-line">
        {list(rows)}
        <NewRow onNew={() => onNew()} />
      </div>
    );
  return (
    <div className="pane border-t border-line">
      {sectionsOf(group, view, rows, pages).map((part) => (
        <section key={part.id}>
          <header className="flex h-8 items-center gap-2 border-b border-line bg-subtle/60 px-4 text-xs">
            <GroupLabel property={group} id={part.id} label={part.label} />
            <span className="tabular text-muted">{part.rows.length}</span>
          </header>
          {list(part.rows)}
        </section>
      ))}
      <NewRow onNew={() => onNew()} />
    </div>
  );
}

const STEP = 8;

export function BoardView({ type, view, rows, pages, onSet, onNew }: ViewProps) {
  const { openPage } = useApp();
  const menu = usePageMenu();
  const [over, setOver] = useState<string | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const group = groupProperty(type.properties, view);
  if (!group) return <Empty title={t("A board needs a property to group by.")} />;
  const properties = visible(type.properties, view).filter((p) => p.id !== group.id);
  const columns = groupsOf(group, rows, pages);
  const touch = isTouch();
  return (
    <div className="flex snap-x gap-3 overflow-x-auto pt-2 pb-2">
      {columns.map((column) => (
        <section
          key={column.id}
          aria-label={column.label}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(PAGE_DRAG)) return;
            e.preventDefault();
            setOver(column.id);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)}
          onDrop={(e) => {
            const [page, from = ""] = e.dataTransfer.getData(PAGE_DRAG).split(" ");
            setOver(null);
            if (!page) return;
            e.preventDefault();
            const row = rows.find((item) => item.id === page);
            if (row && from !== column.id) void onSet(page, group.id, regroup(group, row.values[group.id], from, column.id));
          }}
          className={cx("flex snap-start flex-col gap-2 rounded-lg", COLUMN[view.config.size], over === column.id && "bg-hover")}
        >
          <header className="flex h-7 items-center gap-2 px-1 text-xs touch:h-10">
            <GroupLabel property={group} id={column.id} label={column.label} />
            <span className="tabular text-xs text-muted">{column.rows.length}</span>
            <IconButton label={t("New page")} className="ml-auto" onClick={() => onNew({ [group.id]: startOf(group, column.id) })}>
              <Plus className="size-3.5" />
            </IconButton>
          </header>
          {column.rows.slice(0, limits[column.id] ?? STEP).map((row) => (
            <article
              key={row.id}
              onContextMenu={(e) => menu(e, row)}
              draggable={!touch}
              onDragStart={(e) => {
                e.dataTransfer.setData(PAGE_DRAG, `${row.id} ${column.id}`);
                e.dataTransfer.effectAllowed = "move";
              }}
              className="surface relative flex min-h-11 flex-col gap-1.5 rounded-lg border border-line bg-panel p-3 hover:bg-subtle"
            >
              <button
                type="button"
                aria-label={row.title ? undefined : titleOf(row)}
                onClick={() => openPage(row.id)}
                className={cx("flex items-start gap-2 text-left text-body after:absolute after:inset-0", !row.title && !row.icon && "absolute inset-0")}
              >
                {row.icon && <PageIcon icon={row.icon} className="mt-0.5" />}
                {row.title && <span className="min-w-0 wrap-anywhere">{row.title}</span>}
              </button>
              {details(properties, row, pages).map((detail, at) => (
                <span key={at} className="flex min-w-0 text-xs text-muted">
                  {detail}
                </span>
              ))}
              <div className={cx("relative z-10", !touch && "sr-only focus-within:not-sr-only")}>
                <PickSelect
                  aria-label={group.name}
                  value={column.id}
                  options={columns.map((c) => ({ value: c.id, label: c.label }))}
                  onChange={(next) => void onSet(row.id, group.id, regroup(group, row.values[group.id], column.id, next))}
                />
              </div>
            </article>
          ))}
          {column.rows.length > (limits[column.id] ?? STEP) && (
            <Button size="sm" variant="ghost" className="self-center text-muted" onClick={() => setLimits((now) => ({ ...now, [column.id]: (now[column.id] ?? STEP) + STEP }))}>
              {t("Load more")}
            </Button>
          )}
        </section>
      ))}
    </div>
  );
}

function Cover({ id }: { id: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const watcher = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setNear(true), { rootMargin: "300px" });
    if (frame.current) watcher.observe(frame.current);
    return () => watcher.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let live = true;
    let made: string | null = null;
    void Promise.all([api.getFile(id), api.readFile(id)])
      .then(([file, bytes]) => {
        if (!live || !file.mime.startsWith("image/")) return;
        made = URL.createObjectURL(new Blob([bytes], { type: file.mime }));
        setUrl(made);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id, near]);
  return (
    <div ref={frame} className="h-full w-full">
      {url && <img src={url} alt="" className="h-full w-full object-cover" />}
    </div>
  );
}

export function GalleryView({ type, view, rows, pages, onNew }: ViewProps) {
  const { openPage } = useApp();
  const menu = usePageMenu();
  const files = type.properties.find((p) => p.kind === "files");
  const properties = visible(type.properties, view).filter((p) => p.id !== files?.id);
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3 pt-3">
      {rows.map((row) => {
        const cover = files && listOf(row.values[files.id])[0];
        return (
          <article key={row.id} onContextMenu={(e) => menu(e, row)} className="surface relative flex flex-col overflow-hidden rounded-lg border border-line bg-panel hover:bg-subtle">
            {files && <div className="flex h-28 items-center justify-center border-b border-line bg-subtle">{cover ? <Cover id={cover} /> : null}</div>}
            <div className="flex flex-col gap-1.5 p-3">
              <button type="button" onClick={() => openPage(row.id)} className="flex items-start gap-2 text-left text-body after:absolute after:inset-0">
                <PageIcon icon={row.icon} fallback={type.icon} className="mt-0.5" />
                <span className="min-w-0 wrap-anywhere">{titleOf(row)}</span>
              </button>
              {details(properties, row, pages).map((detail, at) => (
                <span key={at} className="flex min-w-0 text-xs text-muted">
                  {detail}
                </span>
              ))}
            </div>
          </article>
        );
      })}
      <button type="button" onClick={() => onNew()} className="flex min-h-20 items-center justify-center gap-2 rounded-lg border border-dashed border-line text-body text-muted hover:bg-hover hover:text-fg">
        <Plus className="size-3.5" />
        {t("New")}
      </button>
    </div>
  );
}
