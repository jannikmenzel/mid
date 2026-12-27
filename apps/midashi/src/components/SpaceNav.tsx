import { useState, type DragEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronRight, ChevronsUpDown, FilePlus, FolderInput, FolderPlus, LayoutGrid, Pencil, PinOff, Plus, Shapes, Table2, Trash2 } from "lucide-react";
import { cx, IconButton, Input, isTouch, t, useDataChanged, useFloatingPanel, useQuery, useToast } from "@mid/ui";
import { api, type NavEntry, type NavInput, type PageType, type View } from "../lib/api";
import { useApp, usePages, useTypes } from "../lib/app";
import { useAttempt } from "../lib/attempt";
import { titleOf } from "../lib/labels";
import { childrenOf, moved, moveNav, stepNav, type Place, type Spot } from "../lib/order";
import { queries } from "../lib/queries";
import { useRemembered } from "../lib/remember";
import { useContextMenu, type MenuItem } from "./ContextMenu";
import { IconOf, PageIcon } from "./PageIcon";
import { PopList, type PopItem } from "./PopList";
import { SpaceSheet } from "./SpaceSheet";
import { TypeSheet } from "./TypeSheet";

const NAV_DRAG = "application/x-midashi-nav";
const SPACE_DRAG = "application/x-midashi-space";

const ROW = "group/row relative flex h-8 items-center rounded-md border pr-1 text-body transition-colors duration-150 touch:h-11";

function placeOf(e: DragEvent<HTMLElement>, group: boolean): Place {
  const box = e.currentTarget.getBoundingClientRect();
  const at = (e.clientY - box.top) / (box.height || 1);
  if (group && at > 0.25 && at < 0.75) return "inside";
  return at < 0.5 ? "before" : "after";
}

const mark = (place: Place | null) =>
  cx(place === "inside" && "bg-hover", (place === "before" || place === "after") && "after:absolute after:inset-x-1 after:h-0.5 after:rounded-full after:bg-fg/60", place === "before" && "after:-top-px", place === "after" && "after:-bottom-px");

function SpaceSwitcher() {
  const { space, spaces, enterSpace, go } = useApp();
  const attempt = useAttempt();
  const popover = useFloatingPanel(320, 240, t("Spaces"));
  const [sheet, setSheet] = useState<"edit" | "new" | null>(null);
  const [over, setOver] = useState<{ id: string; place: Place } | null>(null);
  const done = (run: () => void) => () => {
    popover.hide();
    run();
  };
  const actions: PopItem[] = [
    { id: "edit", label: t("Edit space"), icon: <Pencil className="size-3.5" />, run: done(() => setSheet("edit")) },
    { id: "types", label: t("Types and properties"), icon: <Shapes className="size-3.5" />, run: done(() => go("types")) },
    { id: "new", label: t("New space"), icon: <Plus className="size-3.5" />, run: done(() => setSheet("new")) },
  ];
  return (
    <div ref={popover.anchor}>
      <button
        type="button"
        aria-label={t("Space: {name}", { name: space.name })}
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        onClick={() => (popover.open ? popover.hide() : popover.show())}
        className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-body font-medium hover:bg-hover touch:h-12"
      >
        <PageIcon icon={space.icon} plain={LayoutGrid} />
        <span className="min-w-0 flex-1 truncate">{space.name}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted" />
      </button>
      {popover.panel(
        <>
          <ul className="border-b border-line p-1">
            {spaces.map((item) => (
              <li
                key={item.id}
                draggable={spaces.length > 1 && !isTouch()}
                onDragStart={(e) => e.dataTransfer.setData(SPACE_DRAG, item.id)}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(SPACE_DRAG)) return;
                  e.preventDefault();
                  setOver({ id: item.id, place: placeOf(e, false) });
                }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  const dragged = e.dataTransfer.getData(SPACE_DRAG);
                  const place = placeOf(e, false) as "before" | "after";
                  setOver(null);
                  if (dragged) void attempt(() => api.arrangeSpaces(moved(spaces.map((s) => s.id), dragged, item.id, place)));
                }}
                className={cx("relative rounded-md", mark(over?.id === item.id ? over.place : null))}
              >
                <button
                  type="button"
                  aria-current={item.id === space.id}
                  onClick={done(() => enterSpace(item.id))}
                  className={cx("flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-body hover:bg-subtle touch:min-h-12", item.id === space.id && "bg-hover font-medium")}
                >
                  <PageIcon icon={item.icon} plain={LayoutGrid} />
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  <span className="tabular text-xs font-normal text-muted">{item.pages}</span>
                </button>
              </li>
            ))}
          </ul>
          <PopList items={actions} />
        </>,
      )}
      {sheet && <SpaceSheet space={sheet === "edit" ? space : null} onClose={() => setSheet(null)} />}
    </div>
  );
}

function AddEntry({ types, onAdd, onGroup }: { types: PageType[]; onAdd: (kind: NavInput["kind"], target: string) => void; onGroup: () => void }) {
  const { newPage, go } = useApp();
  const { pages } = usePages();
  const popover = useFloatingPanel(380, 260, t("Add"));
  const views = useQuery(queries.views(null, null));
  const [creating, setCreating] = useState(false);
  const hide = (run: () => void) => () => {
    popover.hide();
    run();
  };
  const open = () => {
    void views.reload();
    popover.show();
  };
  const own = (view: View) => types.find((type) => type.id === view.type_id);
  const items: PopItem[] = [
    { id: "page", group: t("New"), label: t("New page"), icon: <FilePlus className="size-4" />, run: hide(() => void newPage()) },
    { id: "type", group: t("New"), label: t("New type"), icon: <Shapes className="size-4" />, run: hide(() => setCreating(true)) },
    { id: "group", group: t("New"), label: t("New group"), icon: <FolderPlus className="size-4" />, run: hide(onGroup) },
    ...types.map((type) => ({ id: `t-${type.id}`, group: t("Types"), label: type.name, icon: <PageIcon icon={type.icon} plain={Table2} />, run: hide(() => onAdd("type", type.id)) })),
    ...(views.data ?? []).flatMap((view) => {
      const type = own(view);
      return type ? [{ id: `v-${view.id}`, group: t("Views"), label: view.name, hint: type.name, icon: <PageIcon icon={type.icon} plain={Table2} />, run: hide(() => onAdd("view", view.id)) }] : [];
    }),
    ...(pages ?? []).filter((page) => !page.unlisted).map((page) => ({ id: `p-${page.id}`, group: t("Pages"), label: titleOf(page), icon: <IconOf page={page} />, run: hide(() => onAdd("page", page.id)) })),
  ];
  return (
    <div ref={popover.anchor}>
      <button type="button" onClick={() => (popover.open ? popover.hide() : open())} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-body text-muted hover:bg-hover hover:text-fg touch:h-11">
        <Plus className="size-4" />
        {t("Add")}
      </button>
      {popover.panel(<PopList items={items} search />)}
      <TypeSheet
        open={creating}
        type={null}
        onClose={() => setCreating(false)}
        onSaved={(id) => {
          onAdd("type", id);
          go("type", { id });
        }}
        onDeleted={() => {}}
      />
    </div>
  );
}

function EntryMenu({ entry, items }: { entry: NavEntry; items: MenuItem[] }) {
  const popover = useFloatingPanel(260, 220, entry.name || t("Untitled"));
  const shown = items.map((item) => ({ ...item, run: () => (popover.hide(), item.run()) }));
  return (
    <div ref={popover.anchor} className={cx("shrink-0", !popover.open && "md:opacity-0 md:group-hover/row:opacity-100 md:focus-within:opacity-100")}>
      <IconButton
        size="sm"
        label={t("Edit {name}", { name: entry.name || t("Untitled") })}
        aria-haspopup="menu"
        aria-expanded={popover.open}
        onClick={() => (popover.open ? popover.hide() : popover.show())}
      >
        <span aria-hidden className="text-base leading-none">⋯</span>
      </IconButton>
      {popover.panel(<PopList items={shown} search={false} />)}
    </div>
  );
}

function GroupName({ name, onSave }: { name: string; onSave: (name: string | null) => void }) {
  const [draft, setDraft] = useState(name);
  return (
    <Input
      autoFocus
      value={draft}
      aria-label={t("Name of the group")}
      placeholder={t("Name")}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onSave(draft.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") onSave(null);
      }}
    />
  );
}

export function SpaceNav() {
  const { space, route, params, go, openPage } = useApp();
  const { types } = useTypes();
  const attempt = useAttempt();
  const toast = useToast();
  const menu = useContextMenu();
  const nav = useQuery(queries.nav(space.id));
  const [closed, setClosed] = useRemembered("closed-groups");
  const [naming, setNaming] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; place: Place } | null>(null);
  useDataChanged(nav.reload);
  const entries = nav.data ?? [];
  const folded = new Set(closed.split(" ").filter(Boolean));
  const fold = (id: string) => {
    if (!folded.delete(id)) folded.add(id);
    setClosed([...folded].join(" "));
  };
  const arrange = (spots: Spot[] | null) => spots && void attempt(() => api.arrangeNav(space.id, spots));
  const add = (kind: NavInput["kind"], target: string) => void attempt(() => api.saveNav({ id: null, space_id: space.id, parent: null, kind, target, name: null }));
  const saveGroup = (id: string | null, name: string | null) => {
    setNaming(null);
    if (name) void attempt(() => api.saveNav({ id, space_id: space.id, parent: null, kind: "group", target: null, name }));
  };
  const open = (entry: NavEntry) => {
    if (entry.kind === "group") fold(entry.id);
    else if (entry.kind === "page") openPage(entry.target!);
    else if (entry.kind === "type") go("type", { id: entry.target! });
    else go("type", { id: entry.type_id!, view: entry.target! });
  };
  const isActive = (entry: NavEntry) =>
    entry.kind === "page"
      ? (route === "page" && params.id === entry.target) || (route === "start" && space.home === entry.target)
      : route === "type" && (entry.kind === "type" ? params.id === entry.target && !params.view : entry.kind === "view" && params.view === entry.target);

  const itemsOf = (entry: NavEntry): MenuItem[] => {
    const up = stepNav(entries, entry.id, -1);
    const down = stepNav(entries, entry.id, 1);
    const groups = entry.kind === "group" ? [] : entries.filter((other) => other.kind === "group" && other.id !== entry.parent);
    const parent = entries.find((other) => other.id === entry.parent);
    return [
      ...(entry.kind === "group" ? [{ id: "rename", label: t("Rename"), icon: <Pencil className="size-3.5" />, run: () => setNaming(entry.id) }] : []),
      ...(up ? [{ id: "up", label: t("Move up"), icon: <ArrowUp className="size-3.5" />, run: () => arrange(up) }] : []),
      ...(down ? [{ id: "down", label: t("Move down"), icon: <ArrowDown className="size-3.5" />, run: () => arrange(down) }] : []),
      ...groups.map((group) => ({ id: group.id, label: t("Move to {name}", { name: group.name }), icon: <FolderInput className="size-3.5" />, run: () => arrange(moveNav(entries, entry.id, group.id, "inside")) })),
      ...(parent ? [{ id: "out", label: t("Out of the group"), icon: <FolderInput className="size-3.5" />, run: () => arrange(moveNav(entries, entry.id, parent.id, "after")) }] : []),
      { id: "remove", label: entry.kind === "group" ? t("Remove group") : t("Remove from navigation"), icon: <PinOff className="size-3.5" />, run: () => void attempt(() => api.deleteNav(entry.id)) },
      ...(entry.kind === "page" ? [{ id: "trash", label: t("Move to trash"), icon: <Trash2 className="size-3.5" />, danger: true, run: () => void attempt(() => api.trashPage(entry.target!).then(() => toast.success(t("Moved to the trash")))) }] : []),
    ];
  };

  const row = (entry: NavEntry): ReactNode => {
    const items = itemsOf(entry);
    const group = entry.kind === "group";
    if (naming === entry.id) return <GroupName key={entry.id} name={entry.name} onSave={(name) => saveGroup(entry.id, name)} />;
    const active = isActive(entry);
    const inside = group ? childrenOf(entries, entry.id) : [];
    const shut = folded.has(entry.id);
    return (
      <li key={entry.id}>
        <div
          onContextMenu={(e) => menu(e, entry.name || t("Untitled"), items)}
          draggable={!isTouch()}
          onDragStart={(e) => {
            e.dataTransfer.setData(NAV_DRAG, entry.id);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(NAV_DRAG)) return;
            e.preventDefault();
            setOver({ id: entry.id, place: placeOf(e, group) });
          }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => {
            const dragged = e.dataTransfer.getData(NAV_DRAG);
            setOver(null);
            if (!dragged) return;
            e.preventDefault();
            arrange(moveNav(entries, dragged, entry.id, placeOf(e, group)));
          }}
          className={cx(ROW, active ? "nav-active font-medium text-fg" : "border-transparent text-fg/70 hover:bg-hover hover:text-fg", mark(over?.id === entry.id ? over.place : null))}
        >
          <button type="button" aria-current={active ? "page" : undefined} aria-expanded={group ? !shut : undefined} onClick={() => open(entry)} className="flex h-full min-w-0 flex-1 items-center gap-2.5 px-2.5 text-left">
            {group ? <ChevronRight className={cx("size-4 shrink-0 text-muted transition-transform", !shut && "rotate-90")} /> : <PageIcon icon={entry.icon} plain={entry.kind === "page" ? undefined : Table2} />}
            <span className={cx("truncate", group && "text-xs font-medium text-muted")}>{entry.name || t("Untitled")}</span>
          </button>
          <EntryMenu entry={entry} items={items} />
        </div>
        {group && !shut && inside.length > 0 && <ul className="flex flex-col gap-0.5 pl-3">{inside.map(row)}</ul>}
      </li>
    );
  };

  return (
    <>
      <SpaceSwitcher />
      <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto md:-mx-1 md:px-1" aria-label={t("Navigation of the space")}>
        {childrenOf(entries, null).map(row)}
        {naming === "new" && <GroupName name="" onSave={(name) => saveGroup(null, name)} />}
        <li>
          <AddEntry types={types ?? []} onAdd={add} onGroup={() => setNaming("new")} />
        </li>
      </ul>
      <div className="flex-1" />
    </>
  );
}
