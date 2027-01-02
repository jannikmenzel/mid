import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Copy, FilePlus, FileText, FolderOpen, FolderPlus, Hash, Image, Paperclip, Pencil, SquareArrowOutUpRight, SquarePlus, Trash2 } from "lucide-react";
import { cx, IconButton, Input, PopList, t, useAttempt, useContextMenu, useFloatingPanel, useRemembered, useToast, type MenuItem, type PopItem } from "@mid/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/app";
import { folderOf, isNote, join, nameOf, titleOf } from "../lib/places";
import { FolderTagDialog } from "./FolderTagDialog";
import { kindOf } from "./FileView";

const DRAG = "application/x-midmark-path";
const ROW = "group/row relative flex min-h-8 items-center rounded-md border pr-1 text-body transition-colors duration-150 touch:min-h-11";
const numbers = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export interface Branch {
  folders: string[];
  files: string[];
}

export function treeOf(folders: readonly string[], files: readonly string[]): Map<string, Branch> {
  const tree = new Map<string, Branch>([["", { folders: [], files: [] }]]);
  for (const folder of folders) tree.set(folder, { folders: [], files: [] });
  for (const folder of folders) tree.get(folderOf(folder))?.folders.push(folder);
  for (const file of files) tree.get(folderOf(file))?.files.push(file);
  const sort = (paths: string[], read: (path: string) => string) => paths.sort((a, b) => numbers.compare(read(a), read(b)));
  for (const branch of tree.values()) {
    sort(branch.folders, nameOf);
    sort(branch.files, titleOf);
  }
  return tree;
}

const iconOf = (path: string) => (isNote(path) ? null : kindOf(path) === "image" ? Image : Paperclip);

const endingOf = (path: string) => (isNote(path) ? "" : (/(?<=.)\.[a-z][a-z0-9]*$/i.exec(nameOf(path))?.[0] ?? ""));

function Name({ value, ending = "", label, onSave }: { value: string; ending?: string; label: string; onSave: (name: string | null) => void }) {
  const [draft, setDraft] = useState(value);
  const done = useRef(false);
  const save = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onSave(name);
  };
  return (
    <Input
      autoFocus
      value={draft}
      aria-label={label}
      onFocus={(e) => e.target.setSelectionRange(0, value.length - ending.length)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => save(draft.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
        if (e.key === "Escape") save(null);
      }}
    />
  );
}

function VaultMenu({ onFolder, onCollapse }: { onFolder: () => void; onCollapse: () => void }) {
  const { vault, openVault, newNote } = useApp();
  const popover = useFloatingPanel(160, 224, t("Vault"));
  const done = (run: () => void) => () => {
    popover.hide();
    run();
  };
  const items: PopItem[] = [
    { id: "note", label: t("New note"), icon: <FilePlus className="size-3.5" />, run: done(() => void newNote()) },
    { id: "folder", label: t("New folder"), icon: <FolderPlus className="size-3.5" />, run: done(onFolder) },
    { id: "collapse", label: t("Collapse all folders"), icon: <ChevronsDownUp className="size-3.5" />, run: done(onCollapse) },
    { id: "open", label: t("Switch vault"), icon: <FolderOpen className="size-3.5" />, run: done(() => void openVault()) },
  ];
  return (
    <div ref={popover.anchor}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={popover.open}
        title={vault!.path}
        onClick={() => (popover.open ? popover.hide() : popover.show())}
        className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-body font-medium hover:bg-hover touch:h-12"
      >
        <FolderOpen className="size-4 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate">{vault!.name}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted" />
      </button>
      {popover.panel(<PopList items={items} search={false} />)}
    </div>
  );
}

export function useFileMenu() {
  const { openPath, openMade, trash } = useApp();
  const attempt = useAttempt();
  const menu = useContextMenu();
  return (event: MouseEvent, path: string, rename?: () => void) => {
    const note = isNote(path);
    const items: (MenuItem | false)[] = [
      { id: "open", label: t("Open"), icon: <FileText className="size-3.5" />, run: () => openPath(path) },
      note && { id: "tab", label: t("Open in new tab"), icon: <SquarePlus className="size-3.5" />, run: () => openPath(path, { tab: true }) },
      rename !== undefined && { id: "rename", label: t("Rename"), icon: <Pencil className="size-3.5" />, run: rename },
      note && { id: "duplicate", label: t("Duplicate"), icon: <Copy className="size-3.5" />, run: () => void attempt(() => api.duplicateNote(path)).then((copy) => (copy ? openMade(copy) : undefined)) },
      { id: "reveal", label: t("Show in folder"), icon: <SquareArrowOutUpRight className="size-3.5" />, run: () => void attempt(() => api.revealFile(path)) },
      { id: "trash", label: t("Move to trash"), icon: <Trash2 className="size-3.5" />, danger: true, run: () => void trash(path) },
    ];
    menu(event, titleOf(path), items.filter((item): item is MenuItem => item !== false));
  };
}

export function FileTree() {
  const { vault, route, params, openPath, newNote, rename, trash } = useApp();
  const attempt = useAttempt();
  const toast = useToast();
  const menu = useContextMenu();
  const fileMenu = useFileMenu();
  const [opened, setOpened] = useRemembered<string>("midmark:folders", "");
  const [naming, setNaming] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [tagging, setTagging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const tree = useMemo(() => treeOf(vault!.folders, [...vault!.notes, ...vault!.files]), [vault]);
  const open = useMemo(() => new Set(opened.split("\n").filter(Boolean)), [opened]);
  const active = route === "note" || route === "file" ? params.path : null;

  const show = (folders: string[], shown: boolean) => {
    const next = new Set(open);
    folders.forEach((folder) => (shown ? next.add(folder) : next.delete(folder)));
    setOpened([...next].join("\n"));
  };
  useEffect(() => {
    if (!active) return;
    const above: string[] = [];
    for (let folder = folderOf(active); folder; folder = folderOf(folder)) above.push(folder);
    if (above.some((folder) => !open.has(folder))) show(above, true);
    requestAnimationFrame(() => list.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest" }));
  }, [active]);

  const move = (path: string, folder: string) => {
    if (path && folderOf(path) !== folder && path !== folder) void rename(path, join(folder, nameOf(path)));
  };
  const target = (folder: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(folder);
    },
    onDragLeave: () => setOver(null),
    onDrop: (e: DragEvent) => {
      const path = e.dataTransfer.getData(DRAG);
      setOver(null);
      if (!path) return;
      e.preventDefault();
      e.stopPropagation();
      move(path, folder);
    },
  });
  const drag = (path: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(DRAG, path);
      e.dataTransfer.effectAllowed = "move";
    },
  });
  const addFolder = (parent: string) => {
    if (parent) show([parent], true);
    setAdding(parent);
  };
  const saveFolder = (parent: string, name: string | null) => {
    setAdding(null);
    if (name) void attempt(() => api.createFolder(join(parent, name)));
  };
  const saveName = (path: string, name: string | null, ending = "") => {
    setNaming(null);
    if (name?.includes("/")) return toast.error(t("A name cannot contain a slash"));
    const next = name && join(folderOf(path), isNote(path) ? `${name}.md` : endingOf(name) ? name : name + ending);
    if (next && next !== path) void rename(path, next);
  };

  const folderRow = (folder: string): ReactNode => {
    const shown = open.has(folder);
    if (naming === folder)
      return (
        <li key={folder}>
          <Name value={nameOf(folder)} label={t("Name of the folder")} onSave={(name) => saveName(folder, name)} />
        </li>
      );
    const items: MenuItem[] = [
      { id: "note", label: t("New note"), icon: <FilePlus className="size-3.5" />, run: () => void newNote(folder) },
      { id: "folder", label: t("New folder"), icon: <FolderPlus className="size-3.5" />, run: () => addFolder(folder) },
      { id: "rename", label: t("Rename"), icon: <Pencil className="size-3.5" />, run: () => setNaming(folder) },
      { id: "tag", label: t("Folder tag"), icon: <Hash className="size-3.5" />, run: () => setTagging(folder) },
      { id: "reveal", label: t("Show in folder"), icon: <SquareArrowOutUpRight className="size-3.5" />, run: () => void attempt(() => api.revealFile(folder)) },
      { id: "trash", label: t("Move to trash"), icon: <Trash2 className="size-3.5" />, danger: true, confirm: true, run: () => void trash(folder) },
    ];
    return (
      <li key={folder}>
        <div {...drag(folder)} {...target(folder)} onContextMenu={(e) => menu(e, nameOf(folder), items)} className={cx(ROW, "border-transparent text-fg/70 hover:bg-hover hover:text-fg", over === folder && "bg-hover")}>
          <button type="button" aria-expanded={shown} onClick={() => show([folder], !shown)} className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1 text-left">
            <ChevronRight className={cx("size-4 shrink-0 text-muted transition-transform", shown && "rotate-90")} />
            <span className="truncate">{nameOf(folder)}</span>
          </button>
          <div className="hidden shrink-0 group-hover/row:block group-focus-within/row:block">
            <IconButton size="sm" label={t("New note in {name}", { name: nameOf(folder) })} onClick={() => void newNote(folder)}>
              <FilePlus className="size-3.5" />
            </IconButton>
          </div>
        </div>
        {shown && <ul className="flex flex-col gap-0.5 pt-0.5 pl-3">{rows(folder)}</ul>}
      </li>
    );
  };
  const fileRow = (path: string) => {
    if (naming === path)
      return (
        <li key={path}>
          <Name value={titleOf(path)} ending={endingOf(path)} label={t("Name of the file")} onSave={(name) => saveName(path, name, endingOf(path))} />
        </li>
      );
    const Icon = iconOf(path);
    const current = active === path;
    return (
      <li key={path} className="tree-row">
        <div {...drag(path)} onContextMenu={(e) => fileMenu(e, path, () => setNaming(path))} className={cx(ROW, current ? "nav-active font-medium text-fg" : "border-transparent text-fg/70 hover:bg-hover hover:text-fg")}>
          <button type="button" title={titleOf(path)} aria-current={current ? "page" : undefined} onClick={(e) => openPath(path, { tab: e.metaKey || e.ctrlKey })} className={cx("flex min-w-0 flex-1 items-center gap-2.5 py-1 pr-2.5 text-left", Icon ? "pl-2.5" : "pl-9")}>
            {Icon && <Icon className="size-4 shrink-0 text-muted" />}
            <span className="line-clamp-2 min-w-0 leading-snug wrap-anywhere">{titleOf(path)}</span>
          </button>
        </div>
      </li>
    );
  };
  const rows = (folder: string): ReactNode => {
    const branch = tree.get(folder);
    return (
      <>
        {adding === folder && (
          <li>
            <Name value="" label={t("Name of the folder")} onSave={(name) => saveFolder(folder, name)} />
          </li>
        )}
        {branch?.folders.map(folderRow)}
        {branch?.files.map(fileRow)}
      </>
    );
  };

  return (
    <>
      <VaultMenu onFolder={() => addFolder("")} onCollapse={() => setOpened("")} />
      <ul ref={list} {...target("")} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-scroll md:-mr-2 md:-ml-1 md:pl-1 [&::-webkit-scrollbar]:w-2!" aria-label={t("Files")}>
        {rows("")}
      </ul>
      {tagging && <FolderTagDialog key={tagging} folder={tagging} onClose={() => setTagging(null)} />}
    </>
  );
}
