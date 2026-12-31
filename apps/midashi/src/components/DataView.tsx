import { useMemo, useRef, useState } from "react";
import { Plus, SlidersHorizontal, WandSparkles } from "lucide-react";
import { Button, dataChanged, ErrorNote, IconButton, Input, keepInEntry, keptInEntry, PickSelect, Skeleton, t, Tabs, useDataChanged, useQuery } from "@mid/ui";
import { api, type Filter, type PageType, type Value, type View, type ViewConfig } from "../lib/api";
import { useApp, useTypes } from "../lib/app";
import { useAttempt } from "../lib/attempt";
import { EMPTY_CONFIG } from "../lib/labels";
import { queries } from "../lib/queries";
import { defaultsOf, nestProperty } from "../lib/rows";
import { CalendarView } from "./CalendarView";
import { ChartView } from "./ChartView";
import { useContextMenu } from "./ContextMenu";
import { MetricView } from "./MetricView";
import { PageIcon } from "./PageIcon";
import { TableView, tidyWidths } from "./TableView";
import { TimelineView } from "./TimelineView";
import { BoardView, GalleryView, ListView } from "./Views";
import { ViewSheet } from "./ViewSheet";

const SHOWN = { table: TableView, list: ListView, board: BoardView, calendar: CalendarView, gallery: GalleryView, timeline: TimelineView, chart: ChartView, metric: MetricView };

function Rows({ type, view, pageId, onConfig, onFilter, onOpen }: { type: PageType; view: View; pageId: string | null; onConfig: (patch: Partial<ViewConfig>) => unknown; onFilter: (filter: Filter) => void; onOpen: (() => void) | null }) {
  const { openPage } = useApp();
  const attempt = useAttempt();
  const nest = nestProperty(type.properties, view);
  const rows = useQuery(queries.rows(view, pageId));
  const every = useQuery(nest ? queries.every(view, pageId) : queries.none());
  const pages = useQuery(queries.pages());
  const [fresh, setFresh] = useState<string | null>(null);
  useDataChanged(() => {
    void rows.reload();
    if (nest) void every.reload();
    void pages.reload();
  });
  const byId = useMemo(() => new Map((pages.data ?? []).map((page) => [page.id, page])), [pages.data]);
  const create = async (values: Record<string, Value> = {}, below = false) => {
    const all = Object.entries({ ...defaultsOf(view, type.properties, pageId), ...values }).filter(([, value]) => value !== null);
    const id = await attempt(() => api.createPage({ title: "", type_id: type.id, space_id: type.space_id, values: Object.fromEntries(all) }));
    if (!id) return;
    if (below) return setFresh(id);
    if (nest && values[nest.id]) return openPage(id);
    const shown = view.layout === "table" ? await attempt(() => api.queryPages(type.id, view.config, pageId)) : null;
    if (shown?.some((row) => row.id === id)) setFresh(id);
    else openPage(id);
  };
  if (rows.error || every.error) return <ErrorNote message={(rows.error ?? every.error)!} />;
  if (!rows.data || (nest && !every.data)) return <Skeleton rows={3} />;
  const Shown = SHOWN[view.layout] ?? TableView;
  return (
    <Shown
      type={type}
      view={view}
      rows={rows.data}
      every={every.data ?? rows.data}
      pages={byId}
      fresh={fresh}
      onNamed={setFresh}
      onNew={(values, below) => void create(values, below)}
      onSet={(page, property, value) => attempt(() => api.setValue(page, property, value))}
      onConfig={onConfig}
      onFilter={onFilter}
      onOpen={onOpen}
    />
  );
}

function Start({ onType }: { onType: (id: string, name: string) => void }) {
  const { space } = useApp();
  const { types } = useTypes();
  const attempt = useAttempt();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    const id = await attempt(() => api.saveType({ id: null, space_id: space.id, name, icon: null, template: "", properties: [] }));
    setBusy(false);
    if (id) onType(id, name.trim());
  };
  return (
    <form
      className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && !busy) void create();
      }}
    >
      <Input value={name} aria-label={t("Name of the database")} placeholder={t("Name")} onChange={(e) => setName(e.target.value)} className="min-w-40 flex-1" />
      <Button type="submit" variant="primary" loading={busy} disabled={!name.trim()}>
        {t("New database")}
      </Button>
      {types && types.length > 0 && (
        <PickSelect
          className="w-52"
          value=""
          placeholder={t("Show an existing one")}
          aria-label={t("Show an existing one")}
          options={types.map((type) => ({ value: type.id, label: type.name, icon: <PageIcon icon={type.icon} /> }))}
          onChange={(id) => onType(id, types.find((type) => type.id === id)?.name ?? "")}
        />
      )}
    </form>
  );
}

export function DataView({ typeId = null, blockId = null, pageId = null, first, onName }: { typeId?: string | null; blockId?: string | null; pageId?: string | null; first?: string; onName?: (name: string) => void }) {
  const { go } = useApp();
  const menu = useContextMenu();
  const attempt = useAttempt();
  const types = useQuery(queries.types());
  const views = useQuery(queries.views(typeId, blockId));
  const slot = `view:${blockId ?? typeId}`;
  const [chosen, setChosen] = useState<string | null>(() => keptInEntry(slot) ?? first ?? null);
  const choose = (id: string | null) => {
    setChosen(id);
    keepInEntry(slot, id ?? "");
  };
  const [editing, setEditing] = useState<{ view: View | null } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef<View[]>([]);
  if (views.data) latest.current = views.data;
  useDataChanged(() => {
    void types.reload();
    void views.reload();
  });
  if (types.error || views.error) return <ErrorNote message={(types.error ?? views.error)!} />;
  if (!types.data || !views.data) return <Skeleton rows={3} />;

  const show = (id: string, name: string) =>
    void attempt(() => api.saveView({ id: null, type_id: id, block_id: blockId, name: t("Table"), layout: "table", config: EMPTY_CONFIG })).then((saved) => saved && onName?.(name));
  const typeOf = (view: View) => types.data?.find((kind) => kind.id === view.type_id);
  const known = views.data.filter(typeOf);
  const view = known.find((v) => v.id === chosen) ?? known[0];
  const type = view && typeOf(view);
  if (!type) return blockId ? <Start onType={show} /> : null;

  const config = (patch: Partial<ViewConfig>) => {
    const now = latest.current.find((v) => v.id === view.id) ?? view;
    const next = { ...now, config: { ...now.config, ...patch } };
    latest.current = latest.current.map((v) => (v.id === view.id ? next : v));
    views.setData(latest.current);
    saving.current = saving.current.then(() => api.saveView(next).then(dataChanged)).catch(() => attempt(() => api.saveView(next)));
    return saving.current;
  };
  const filter = (added: Filter) => setEditing({ view: { ...view, config: { ...view.config, filters: [...view.config.filters, added] } } });
  const inBlock = blockId !== null;
  const tidy = () => {
    const table = root.current?.querySelector("table");
    if (table) void config({ widths: tidyWidths(table, type, view) });
  };
  const other = known.find((v) => v.layout !== "metric");
  const open = inBlock ? () => go("type", { id: type.id }) : other ? () => choose(other.id) : null;
  const alone = inBlock && known.length === 1 && view.layout === "metric";
  const edit = () => setEditing({ view });
  const create = () => setEditing({ view: null });
  const settings = (
    <IconButton label={t("Edit view")} active={!alone && view.config.filters.length > 0} onClick={edit}>
      <SlidersHorizontal className="size-3.5" />
    </IconButton>
  );
  const actions = (
    <>
      {view.layout === "table" && (
        <IconButton label={t("Tidy up")} onClick={tidy}>
          <WandSparkles className="size-3.5" />
        </IconButton>
      )}
      {settings}
      <IconButton label={t("New view")} onClick={create}>
        <Plus className="size-3.5" />
      </IconButton>
    </>
  );
  return (
    <div
      ref={root}
      data-tile={alone}
      onContextMenu={
        alone
          ? (e) =>
              menu(e, view.name, [
                { id: "edit", label: t("Edit view"), icon: <SlidersHorizontal className="size-3.5" />, run: edit },
                { id: "new", label: t("New view"), icon: <Plus className="size-3.5" />, run: create },
              ])
          : undefined
      }
      className="group/data relative flex min-w-0 flex-col"
    >
      {!alone && (
        <Tabs
          lead={
            inBlock && (
              <button type="button" onClick={() => go("type", { id: type.id })} className="flex h-7 max-w-52 items-center gap-2 rounded-md px-1.5 text-body font-medium hover:bg-hover touch:h-10">
                <PageIcon icon={type.icon} />
                <span className="truncate">{type.name}</span>
              </button>
            )
          }
          value={view.id}
          onChange={choose}
          items={known.map((v) => ({ value: v.id, label: v.name }))}
          actions={actions}
        />
      )}
      <Rows key={view.id} type={type} view={view} pageId={pageId} onConfig={config} onFilter={filter} onOpen={open} />
      {alone && <div className="absolute top-2.5 right-2 z-10 flex opacity-0 transition-opacity group-focus-within/data:opacity-100 group-hover/data:opacity-100 touch:top-1 touch:right-1 touch:opacity-100">{settings}</div>}
      {editing && (
        <ViewSheet
          type={type}
          types={inBlock ? types.data.filter((kind) => kind.space_id === type.space_id) : [type]}
          blockId={blockId}
          view={editing.view}
          views={known}
          onClose={() => setEditing(null)}
          onSaved={choose}
        />
      )}
    </div>
  );
}
