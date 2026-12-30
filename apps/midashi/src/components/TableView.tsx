import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowDownAZ, ArrowLeft, ArrowRight, ArrowUpAZ, ArrowUpRight, ChevronRight, EyeOff, ListFilter, ListTree, Pencil, Plus, Rows3, Trash2, WandSparkles } from "lucide-react";
import { Checkbox, cx, IconButton, Input, isTouch, t, useFloatingPanel, useRemembered } from "@mid/ui";
import type { PageRow, PageType, Property, Value, View } from "../lib/api";
import { api } from "../lib/api";
import { useApp } from "../lib/app";
import { useAttempt } from "../lib/attempt";
import { useBeforeLeave } from "../lib/leave";
import type { Columns } from "../lib/formula";
import { opsOf, TITLE, titleOf } from "../lib/labels";
import { moved } from "../lib/order";
import { GROUPS, groupProperty, nestProperty, ordered, sectionsOf, treeOf, visible } from "../lib/rows";
import { usePageMenu } from "./ContextMenu";
import { PageIcon } from "./PageIcon";
import { PopList, type PopItem } from "./PopList";
import { PropertyField } from "./PropertyField";
import { PropertySheet } from "./PropertySheet";
import { columnsOf, outcome, sortOf } from "../lib/totals";
import { FormulaSheet, totalItems, TotalText } from "./Totals";
import { listOf, ValueText } from "./ValueText";
import type { ViewProps } from "./Views";

const COLUMN_DRAG = "application/x-midashi-column";
const TITLE_WIDTH = 260;
const WIDTH = 160;
const NARROW: Partial<Record<Property["kind"], number>> = { checkbox: 90, number: 110, date: 150 };
const MIN = 72;
const MAX = 800;
const TIDY = 420;
const INDENT = 20;

interface Line {
  row: PageRow;
  key: string;
  depth: number;
  open: boolean | null;
}

const widthOf = (property: Property, widths: Record<string, number>) => widths[property.id] ?? (property.id === TITLE.id ? TITLE_WIDTH : (NARROW[property.kind] ?? WIDTH));

export function tidyWidths(table: HTMLTableElement, type: PageType, view: View): Record<string, number> {
  const columns = [TITLE, ...visible(type.properties, view)];
  const copy = table.cloneNode(true) as HTMLTableElement;
  copy.querySelectorAll("colgroup, tr:has([colspan]), [data-hint]").forEach((element) => element.remove());
  Object.assign(copy.style, { position: "absolute", visibility: "hidden", tableLayout: "auto", width: "max-content", minWidth: "0" });
  table.after(copy);
  const heads = [...copy.querySelectorAll("thead th")].map((head) => head.getBoundingClientRect().width);
  copy.remove();
  const fitted = columns.map((property, at) => [property.id, Math.round(Math.max(MIN, Math.min(TIDY, heads[at] + 8)))]);
  return { ...view.config.widths, ...Object.fromEntries(fitted) };
}

function Resize({ width, onWidth, onDone }: { width: number; onWidth: (width: number) => void; onDone: (width: number) => void }) {
  const start = useRef<{ x: number; width: number; now: number } | null>(null);
  const move = (e: ReactPointerEvent) => {
    if (!start.current) return;
    start.current.now = Math.round(Math.max(MIN, Math.min(MAX, start.current.width + e.clientX - start.current.x)));
    onWidth(start.current.now);
  };
  return (
    <span
      aria-hidden
      draggable
      onDragStart={(e) => (e.preventDefault(), e.stopPropagation())}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, width, now: width };
      }}
      onPointerMove={move}
      onPointerUp={() => {
        const from = start.current;
        start.current = null;
        if (from && from.now !== from.width) onDone(from.now);
      }}
      className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none after:absolute after:inset-y-1 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded-full after:transition-colors hover:after:bg-fg/30 active:after:bg-fg/70"
    />
  );
}

function ColumnHead({ property, props, width, setWidth, onTidy }: { property: Property; props: ViewProps; width: number; onTidy: () => void; setWidth: (width: number) => void }) {
  const { type, view, onConfig, onFilter } = props;
  const { config } = view;
  const popover = useFloatingPanel(320, 220, property.name);
  const [editing, setEditing] = useState(false);
  const [over, setOver] = useState<"before" | "after" | null>(null);
  const own = property.id !== TITLE.id;
  const shown = visible(type.properties, view).map((p) => p.id);
  const all = ordered(type.properties, view).map((p) => p.id);
  const at = shown.indexOf(property.id);
  const hide = (run: () => void) => () => {
    popover.hide();
    run();
  };
  const sorted = config.sorts.find((sort) => sort.property === property.id);
  const sort = (descending: boolean) => hide(() => onConfig({ sorts: sorted?.descending === descending ? config.sorts.filter((s) => s !== sorted) : [{ property: property.id, descending }, ...config.sorts.filter((s) => s !== sorted)] }));
  const items: PopItem[] = [
    ...(own ? [{ id: "edit", label: t("Edit property"), icon: <Pencil className="size-3.5" />, run: hide(() => setEditing(true)) }] : []),
    { id: "up", label: t("Ascending"), icon: <ArrowUpAZ className="size-3.5" />, checked: sorted?.descending === false, run: sort(false) },
    { id: "down", label: t("Descending"), icon: <ArrowDownAZ className="size-3.5" />, checked: sorted?.descending === true, run: sort(true) },
    { id: "filter", label: t("Filter"), icon: <ListFilter className="size-3.5" />, run: hide(() => onFilter({ property: property.id, op: opsOf(property.kind)[0].value, value: null })) },
    ...(GROUPS.includes(property.kind) ? [{ id: "group", label: t("Group"), icon: <Rows3 className="size-3.5" />, checked: config.group === property.id, run: hide(() => onConfig({ group: config.group === property.id ? null : property.id })) }] : []),
    ...(own && at > 0 ? [{ id: "left", label: t("Move left"), icon: <ArrowLeft className="size-3.5" />, run: hide(() => onConfig({ order: moved(all, property.id, shown[at - 1], "before") })) }] : []),
    ...(own && at < shown.length - 1 ? [{ id: "right", label: t("Move right"), icon: <ArrowRight className="size-3.5" />, run: hide(() => onConfig({ order: moved(all, property.id, shown[at + 1], "after") })) }] : []),
    ...(own ? [{ id: "hide", label: t("Hide"), icon: <EyeOff className="size-3.5" />, run: hide(() => onConfig({ hidden: [...config.hidden, property.id] })) }] : []),
    { id: "tidy", label: t("Tidy up"), icon: <WandSparkles className="size-3.5" />, run: hide(onTidy) },
  ];
  return (
    <th
      scope="col"
      aria-sort={sorted ? (sorted.descending ? "descending" : "ascending") : undefined}
      onDragOver={(e) => {
        if (!own || !e.dataTransfer.types.includes(COLUMN_DRAG)) return;
        e.preventDefault();
        const box = e.currentTarget.getBoundingClientRect();
        setOver(e.clientX < box.left + box.width / 2 ? "before" : "after");
      }}
      onDragLeave={() => setOver(null)}
      onDrop={(e) => {
        const dragged = e.dataTransfer.getData(COLUMN_DRAG);
        if (dragged && over) {
          e.preventDefault();
          void onConfig({ order: moved(all, dragged, property.id, over) });
        }
        setOver(null);
      }}
      className={cx("relative p-0 text-left font-medium", over && "after:absolute after:inset-y-0 after:w-0.5 after:rounded-full after:bg-fg/60", over === "before" && "after:left-0", over === "after" && "after:right-0")}
    >
      <div
        ref={popover.anchor}
        onContextMenu={(e) => {
          e.preventDefault();
          popover.show({ x: e.clientX, y: e.clientY });
        }}
        draggable={own && !isTouch()}
        onDragStart={(e) => {
          e.dataTransfer.setData(COLUMN_DRAG, property.id);
          e.dataTransfer.effectAllowed = "move";
        }}
      >
        <button type="button" aria-haspopup="menu" aria-expanded={popover.open} onClick={() => (popover.open ? popover.hide() : popover.show())} className="flex h-8 w-full min-w-0 items-center gap-1 px-2.5 text-left text-xs text-muted hover:bg-hover hover:text-fg touch:h-11">
          <span className="truncate">{property.name}</span>
          {sorted && <span aria-hidden>{sorted.descending ? "↓" : "↑"}</span>}
        </button>
        {popover.panel(<PopList items={items} search={false} />)}
      </div>
      <Resize width={width} onWidth={setWidth} onDone={(next) => void onConfig({ widths: { ...config.widths, [property.id]: next } })} />
      {editing && <PropertySheet property={property} type={type} onClose={() => setEditing(false)} />}
    </th>
  );
}

function Total({ property, formula, columns, rows, onChange, onEdit }: { property: Property; formula: string; columns: Columns; rows: number; onChange: (formula: string) => void; onEdit: () => void }) {
  const sort = sortOf(property.kind);
  const popover = useFloatingPanel(320, 200, property.name);
  const hide = <T extends unknown[]>(run: (...args: T) => void) => (...args: T) => {
    popover.hide();
    run(...args);
  };
  return (
    <td className="p-0">
      <div ref={popover.anchor}>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={popover.open}
          aria-label={`${t("Calculate")}: ${property.name}`}
          onClick={() => (popover.open ? popover.hide() : popover.show())}
          className="group/total flex h-8 w-full min-w-0 items-center px-2.5 text-left text-body hover:bg-hover touch:h-11"
        >
          {formula ? <TotalText result={outcome(formula, sort, property.id, columns, rows)} /> : <span data-hint className={cx("truncate text-xs text-muted group-focus-visible/total:opacity-100 group-hover/total:opacity-100", !popover.open && "opacity-0 touch:opacity-60")}>{t("Calculate")}</span>}
        </button>
        {popover.panel(<PopList items={totalItems({ formula, sort, own: property }, hide(onChange), hide(onEdit))} search={false} />)}
      </div>
    </td>
  );
}

function useKept(key: string) {
  const [text, setText] = useRemembered<string>(key, "[]");
  const kept = useMemo<ReadonlySet<string>>(() => {
    try {
      return new Set<string>(JSON.parse(text));
    } catch {
      return new Set();
    }
  }, [text]);
  const keep = (id: string, on: boolean) => setText(JSON.stringify(on ? [...new Set([...kept, id])] : [...kept].filter((other) => other !== id)));
  return [kept, keep] as const;
}

function TitleInput({ row, icon, onDone }: { row: PageRow; icon: string | null; onDone: () => void }) {
  const attempt = useAttempt();
  const [draft, setDraft] = useState(row.title);
  const saved = useRef(row.title);
  const done = useRef(false);
  const save = () => {
    if (done.current || draft.trim() === saved.current) return;
    saved.current = draft.trim();
    return attempt(() => api.updatePage({ id: row.id, title: draft }));
  };
  const finish = (keep: boolean) => {
    if (done.current) return;
    if (keep) void save();
    done.current = true;
    onDone();
  };
  const latest = useRef(save);
  latest.current = save;
  useBeforeLeave(save);
  useEffect(() => () => void latest.current(), []);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <PageIcon icon={row.icon} fallback={icon} />
      <Input
        ref={input}
        value={draft}
        aria-label={t("Title")}
        placeholder={t("Untitled")}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) finish(true);
          if (e.key === "Escape") finish(false);
        }}
      />
    </div>
  );
}

export function TableView(props: ViewProps) {
  const { type, view, rows, every, pages, onSet, onNew, fresh, onNamed } = props;
  const { openPage } = useApp();
  const menu = usePageMenu();
  const attempt = useAttempt();
  const [editing, setEditing] = useState<{ row: string; property: string; key: string } | null>(null);
  const opened = useRef<HTMLTableCellElement | null>(null);
  const table = useRef<HTMLTableElement>(null);
  const cols = useRef(new Map<string, HTMLTableColElement | null>());
  const [folded, fold] = useKept(`midashi:folded:${view.id}`);
  const [unfolded, unfold] = useKept(`midashi:unfolded:${view.id}`);
  const [adding, setAdding] = useState(false);
  const [formula, setFormula] = useState<Property | null>(null);
  const properties = visible(type.properties, view);
  const columns = [TITLE, ...properties];
  const { widths } = view.config;
  const total = columns.reduce((sum, property) => sum + widthOf(property, widths), 0);
  const group = groupProperty(type.properties, view);
  const nest = nestProperty(type.properties, view);
  const { mains, children } = useMemo(() => (nest ? treeOf(nest, rows, every) : { mains: rows, children: new Map<string, PageRow[]>() }), [nest, rows, every]);
  const linesOf = (list: PageRow[], part = "", path: string[] = []): Line[] =>
    list.flatMap((row) => {
      const key = `${part}/${row.id}`;
      const own = [...path, row.id];
      const below = (children.get(row.id) ?? []).filter((child) => !own.includes(child.id));
      return [{ row, key, depth: path.length, open: below.length ? unfolded.has(key) : null }, ...(unfolded.has(key) ? linesOf(below, key, own) : [])];
    });
  const groups = group ? sectionsOf(group, view, mains, pages).map((part) => ({ ...part, lines: folded.has(part.id) ? [] : linesOf(part.rows, part.id) })) : null;
  const lines = groups ? groups.flatMap((part) => part.lines) : linesOf(mains);
  const span = columns.length + 1;
  const freshKey = lines.find((line) => line.row.id === fresh)?.key;
  const stretch = (property: Property, width: number) => {
    const col = cols.current.get(property.id);
    if (col) col.style.width = `${width}px`;
    if (table.current) table.current.style.minWidth = `${total - widthOf(property, widths) + width + 40}px`;
  };
  const edit = (cell: HTMLTableCellElement, row: string, property: string, key: string) => {
    opened.current = cell;
    setEditing({ row, property, key });
  };
  const close = (row: string, property: string) => {
    setEditing((now) => (now?.row === row && now.property === property ? null : now));
    setTimeout(() => document.activeElement === document.body && opened.current?.isConnected && opened.current.focus({ preventScroll: true }));
  };

  const cell = (row: PageRow, property: Property, key: string) => {
    const value: Value = row.values[property.id] ?? null;
    if (property.kind === "checkbox")
      return (
        <td key={property.id} className="px-2.5">
          <Checkbox label={`${property.name}: ${titleOf(row)}`} checked={value === true} onChange={(on) => void onSet(row.id, property.id, on || null)} />
        </td>
      );
    if (editing?.row === row.id && editing.property === property.id && editing.key === key)
      return (
        <td key={property.id} className={cx("cell-edit bg-hover px-2.5", ["date", "number"].includes(property.kind) && "cell-figures")}>
          <PropertyField mode="cell" property={property} value={value} self={row.id} onChange={(next) => onSet(row.id, property.id, next)} onDone={() => close(row.id, property.id)} />
        </td>
      );
    const linked = pages.get(listOf(value)[0]);
    return (
      <td
        key={property.id}
        tabIndex={0}
        aria-label={value === null ? `${property.name}: ${titleOf(row)}` : undefined}
        onClick={(e) => edit(e.currentTarget, row.id, property.id, key)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.target !== e.currentTarget) return;
          e.preventDefault();
          edit(e.currentTarget, row.id, property.id, key);
        }}
        className={cx("group/cell relative cursor-default truncate px-2.5 hover:bg-hover focus-visible:bg-hover focus-visible:outline-none", linked && property.kind === "relation" && "hover:pr-8 focus-within:pr-8")}
      >
        <ValueText property={property} value={value} pages={pages} />
        {property.kind === "relation" && linked && (
          <IconButton
            size="sm"
            label={`${t("Open")}: ${titleOf(linked)}`}
            className="absolute! top-1/2 right-1 -translate-y-1/2 opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100"
            onClick={(e) => (e.stopPropagation(), openPage(linked.id))}
          >
            <ArrowUpRight className="size-3.5" />
          </IconButton>
        )}
      </td>
    );
  };

  const { totals } = view.config;
  const fields = useMemo(() => [TITLE, ...type.properties], [type]);
  const all = useMemo(() => columnsOf(fields, mains, pages), [fields, mains, pages]);
  const setTotal = (id: string) => (formula: string) => void props.onConfig({ totals: Object.fromEntries(Object.entries({ ...totals, [id]: formula }).filter(([, text]) => text)) });
  const summary = (part: PageRow[] = mains) => {
    const values = part === mains ? all : columnsOf(fields, part, pages);
    return (
      <tr className="border-b border-line last:border-b-0 [tfoot>&]:border-t">
        {columns.map((property) => (
          <Total key={property.id} property={property} formula={totals[property.id] ?? ""} columns={values} rows={part.length} onChange={setTotal(property.id)} onEdit={() => setFormula(property)} />
        ))}
        <td />
      </tr>
    );
  };
  const summed = columns.some((property) => totals[property.id]);

  const addBelow = (row: PageRow, key: string, property: Property) => {
    unfold(key, true);
    onNew({ [property.id]: [row.id] }, true);
  };
  const line = ({ row, key, depth, open }: Line) => (
    <tr
      key={key}
      onContextMenu={(e) =>
        menu(e, row, [
          { id: "rename", label: t("Rename"), icon: <Pencil className="size-3.5" />, run: () => onNamed(row.id) },
          ...(nest ? [{ id: "subrow", label: t("New subrow"), icon: <ListTree className="size-3.5" />, run: () => addBelow(row, key, nest) }] : []),
        ])
      }
      className="group/line border-b border-line *:h-9 touch:*:h-12"
    >
      <td style={depth ? { paddingLeft: 10 + depth * INDENT } : undefined} className={cx("relative px-2.5", key === freshKey ? "cell-edit bg-hover" : "hover:bg-hover has-[button:focus-visible]:bg-hover")}>
        {key === freshKey ? (
          <TitleInput row={row} icon={type.icon} onDone={() => onNamed(null)} />
        ) : (
          <div className="flex min-w-0 items-center gap-2 group-hover/line:pr-12 group-has-[:focus-visible]/line:pr-12">
            {open !== null && (
              <IconButton size="sm" label={`${t("Subrows")}: ${titleOf(row)}`} aria-expanded={open} className="relative z-10 -mx-1" onClick={() => unfold(key, !open)}>
                <ChevronRight className={cx("size-3.5 transition-transform", open && "rotate-90")} />
              </IconButton>
            )}
            {nest && open === null && <span aria-hidden className="w-4 shrink-0 touch:w-8" />}
            <PageIcon icon={row.icon} fallback={type.icon} />
            <button type="button" onClick={() => openPage(row.id)} className={cx("min-w-0 flex-1 truncate text-left after:absolute after:inset-0 focus-visible:outline-none", !row.title && "text-muted")}>
              {titleOf(row)}
            </button>
            {!isTouch() && (
              <span className="absolute inset-y-0 right-1 z-10 flex items-center opacity-0 group-hover/line:opacity-100 focus-within:opacity-100">
                <IconButton label={t("Rename")} onClick={() => onNamed(row.id)}>
                  <Pencil className="size-3" />
                </IconButton>
                <IconButton label={t("Move to trash")} onClick={() => void attempt(() => api.trashPage(row.id))}>
                  <Trash2 className="size-3" />
                </IconButton>
              </span>
            )}
          </div>
        )}
      </td>
      {properties.map((property) => cell(row, property, key))}
      <td />
    </tr>
  );

  const more = (values?: Record<string, Value>) => (
    <tr className="border-b border-line last:border-0">
      <td colSpan={span} className="p-0">
        <button type="button" onClick={() => onNew(values)} className="flex h-8 w-full items-center gap-2 px-2.5 text-left text-body text-muted hover:bg-hover hover:text-fg touch:h-11">
          <Plus className="size-3.5" />
          {t("New")}
        </button>
      </td>
    </tr>
  );

  return (
    <div className="pane overflow-x-auto">
      <table ref={table} className="w-full table-fixed text-body" style={{ minWidth: total + 40 }}>
        <colgroup>
          {columns.map((property) => (
            <col key={property.id} ref={(col) => void cols.current.set(property.id, col)} style={{ width: widthOf(property, widths) }} />
          ))}
          <col />
        </colgroup>
        <thead>
          <tr className="border-y border-line">
            {columns.map((property) => (
              <ColumnHead key={property.id} property={property} props={props} width={widthOf(property, widths)} setWidth={(width) => stretch(property, width)} onTidy={() => table.current && void props.onConfig({ widths: tidyWidths(table.current, type, view) })} />
            ))}
            <th className="p-0">
              <button type="button" aria-label={t("New property")} title={t("New property")} onClick={() => setAdding(true)} className="flex h-8 w-9 items-center justify-center text-muted hover:bg-hover hover:text-fg touch:h-11">
                <Plus className="size-3.5" />
              </button>
            </th>
          </tr>
        </thead>
        {groups && group ? (
          groups.map((part) => {
            const shut = folded.has(part.id);
            return (
              <tbody key={part.id}>
                <tr className="border-b border-line bg-subtle/60">
                  <td colSpan={span} className="p-0">
                    <button
                      type="button"
                      aria-expanded={!shut}
                      onClick={() => fold(part.id, !shut)}
                      className="flex h-8 w-full items-center gap-2 px-2.5 text-left text-xs touch:h-11"
                    >
                      <ChevronRight className={cx("size-3.5 text-muted transition-transform", !shut && "rotate-90")} />
                      <GroupLabel property={group} id={part.id} label={part.label} />
                      <span className="tabular text-muted">{part.rows.length}</span>
                    </button>
                  </td>
                </tr>
                {!shut && part.lines.map(line)}
                {!shut && more({ [group.id]: startOf(group, part.id) })}
                {!shut && summed && summary(part.rows)}
              </tbody>
            );
          })
        ) : (
          <tbody>
            {lines.map(line)}
            {more()}
          </tbody>
        )}
        {groups && !groups.length && <tbody>{more()}</tbody>}
        <tfoot>{summary()}</tfoot>
      </table>
      {formula && (
        <FormulaSheet
          title={`${t("Formula")}: ${formula.name}`}
          input={{ formula: totals[formula.id] ?? "", sort: sortOf(formula.kind), own: formula, fields, columns: all, rows: mains.length }}
          onSave={setTotal(formula.id)}
          onClose={() => setFormula(null)}
        />
      )}
      {adding && <PropertySheet property={null} type={type} onClose={() => setAdding(false)} />}
    </div>
  );
}

export const startOf = (property: Property, id: string): Value => (!id ? null : property.kind === "checkbox" ? true : property.kind === "select" ? id : [id]);

export function GroupLabel({ property, id, label }: { property: Property; id: string; label: string }) {
  if (id && property.kind.includes("select")) return <ValueText property={property} value={id} pages={new Map()} />;
  return <span className={cx("truncate", !id && "text-muted")}>{label}</span>;
}
