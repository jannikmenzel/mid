import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { ArrowLeft, ArrowRight, FilePlus, FileText, FolderOpen, FolderTree, LayoutTemplate, PanelRight, Plus, Settings as SettingsIcon, TextSearch, WandSparkles } from "lucide-react";
import {
  afterBack,
  api as coreApi,
  AppShell,
  Button,
  CommandPalette,
  ContextMenuProvider,
  dataChanged,
  errorMessage,
  ErrorNote,
  IS_MAC,
  LoadError,
  LockScreen,
  saveAll,
  Sheet,
  loadSyncInfo,
  Skeleton,
  SyncConflict,
  SyncStatusDock,
  t,
  Tabs,
  ToolButton,
  UpdateHint,
  useAppLock,
  useAppSettings,
  useAppShortcuts,
  useAutoSync,
  useCompact,
  useDarkMode,
  useDataChanged,
  useInstalledNotice,
  useQuery,
  useRemembered,
  useRoutes,
  useHistorySteps,
  stepHistory,
  stepsBack,
  keys,
  useSplash,
  useToast,
  useUpdate,
  type NavItem,
  type PaletteItem,
  WarnNote,
} from "@mid/ui";
import { FileTree } from "./components/FileTree";
import { FormatDialog, type FormatScope } from "./components/FormatDialog";
import { Side } from "./components/Side";
import { api } from "./lib/api";
import { AppContext, type AppContextValue, type Route } from "./lib/app";
import { folderOf, isNote, join, nameOf, Places, titleOf } from "./lib/places";
import { queries } from "./lib/queries";
import { closeBelow, closeTab, movedPath, moveTabs, readTabs, showTab, type TabState } from "./lib/tabs";
import { noteMode } from "./editor/context";
import { fillTemplate, isDated, titleFrom } from "./lib/template";
import { carryTags, forgetTags } from "./lib/folderTags";
import { useFolderWatch } from "./lib/watch";
import FilePage from "./pages/File";
import Onboarding from "./pages/Onboarding";
import SettingsPage from "./pages/Settings";
import StartPage from "./pages/Start";
import TagPage from "./pages/Tag";

const NotePage = lazy(() => import("./pages/Note"));

const HOME: Route = "start";
const ONE_SHOT = ["fresh", "heading"];
const SYNC_DELAY = 60_000;

const SETTINGS: NavItem = { route: "settings", label: t("Settings"), icon: SettingsIcon };
const TABS: NavItem[] = [{ route: "files", label: t("Files"), icon: FolderTree }, SETTINGS];

const PARENT: Partial<Record<string, string>> = { start: "files", note: "files", file: "files", tags: "files" };
const tabFor = (route: string) => PARENT[route] ?? route;

const step = (by: 1 | -1) => (by < 0 && stepsBack() < 2 ? undefined : stepHistory(by));

function useSteady<T>(value: T): T {
  const key = useMemo(() => JSON.stringify(value), [value]);
  return useMemo(() => value, [key]);
}

export default function App() {
  const { settings, error, reload: reloadSettings, update: updateSettings } = useAppSettings(coreApi.getSettings, coreApi.saveSettings);
  const steps = useHistorySteps();
  const { route, params: asked, visit, go } = useRoutes<Route>(HOME, ONE_SHOT, true);
  const { locked, unlock } = useAppLock();
  const vaults = useQuery(queries.vault());
  const tagList = useQuery(queries.tags());
  const folders = useQuery(queries.folders());
  const steadyTags = useSteady(tagList.data);
  const vault = useSteady(vaults.data);
  useDataChanged(() => {
    void vaults.reload();
    void tagList.reload();
    void folders.reload();
  });
  const { missing, take } = useFolderWatch(vault?.path);
  const places = useMemo(() => new Places([...(vault?.notes ?? []), ...(vault?.files ?? [])]), [vault]);
  const tags = useMemo(() => (steadyTags ?? []).map((tag) => tag.name), [steadyTags]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [scope, setScope] = useState<FormatScope>({ folder: "", paths: [] });
  const [formatting, setFormatting] = useState(false);
  const [memory, setMemory] = useRemembered<string>(`midmark:tabs`, "");
  const tabs = useMemo(() => readTabs(memory), [memory]);
  const latest = useRef({ tabs, vault });
  latest.current = { tabs, vault };
  const setTabs = useCallback(
    (next: TabState) => {
      latest.current = { ...latest.current, tabs: next };
      setMemory(JSON.stringify(next));
    },
    [setMemory],
  );
  const moves = useRef(new Map<string, string>());
  const toast = useToast();
  const notice = useRef(toast);
  const compact = useCompact();
  const [docked, setDocked] = useRemembered<"open" | "closed">("midmark:side", "open", [{ value: "open" }, { value: "closed" }]);
  const [sheet, setSheet] = useState(false);
  const [side, setSide] = useState<HTMLElement | null>(null);
  const failed = error ?? (settings && !vaults.data ? null : vaults.error);
  const splashGone = useSplash((Boolean(settings) && locked !== null && (!vaults.loading || Boolean(vault))) || Boolean(failed));
  const update = useUpdate();
  useInstalledNotice(update.current, splashGone && locked === false);
  useDarkMode();
  const usable = useRef(false);
  usable.current = locked === false && settings?.onboarded === true;
  useAppShortcuts(() => usable.current && setPaletteOpen((o) => !o), { mask: false });
  useAutoSync(reloadSettings, SYNC_DELAY);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || !e.altKey || e.shiftKey || !(IS_MAC ? e.metaKey : e.ctrlKey) || !usable.current) return;
      e.preventDefault();
      e.stopPropagation();
      step(e.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const known = useMemo(() => new Set([...(vault?.notes ?? []), ...(vault?.files ?? [])]), [vault]);
  const params = useMemo(() => {
    let path = asked.path;
    for (let steps = 0; path && !known.has(path) && moves.current.has(path) && steps < 20; steps++) path = moves.current.get(path)!;
    return path === asked.path ? asked : { ...asked, path };
  }, [asked, known]);
  const shown = route === "note" || route === "file" ? params.path : null;
  useEffect(() => {
    if (shown && latest.current.tabs.open[latest.current.tabs.active] !== shown) setTabs(showTab(latest.current.tabs, shown));
  }, [shown, setTabs]);

  const attempt = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await action();
    } catch (e) {
      notice.current.error(errorMessage(e));
      return undefined;
    }
  }, []);
  const reloadVault = vaults.reload;
  const openPath = useCallback<AppContextValue["openPath"]>(
    (path, { heading, tab, fresh } = {}) => {
      setTabs(showTab(latest.current.tabs, path, tab));
      go(isNote(path) ? "note" : "file", { path, ...(heading ? { heading } : {}), ...(fresh ? { fresh: "1" } : {}) });
    },
    [go, setTabs],
  );
  const resumed = useRef(false);
  useEffect(() => {
    if (!vault || resumed.current) return;
    resumed.current = true;
    const last = tabs.open[tabs.active];
    if (route === "start" && last && known.has(last)) openPath(last);
  }, [vault]);
  const editor = useRef<{ path: string; view: EditorView } | null>(null);
  const carried = useRef<{ path: string; anchor: number; head: number } | null>(null);
  const showEditor = useCallback<AppContextValue["showEditor"]>((next) => {
    editor.current = next;
    const back = carried.current;
    if (!next || back?.path !== next.path) return;
    carried.current = null;
    const end = next.view.state.doc.length;
    next.view.dispatch({ selection: { anchor: Math.min(back.anchor, end), head: Math.min(back.head, end) }, scrollIntoView: true });
    next.view.focus();
  }, []);
  const hold = useCallback(async () => {
    const open = editor.current;
    if (!open) return () => {};
    const { freeze } = await import("./editor/create");
    freeze(open.view, true);
    return () => void (open.view.dom.isConnected && freeze(open.view, false));
  }, []);
  const openVault = useCallback(async () => {
    if (latest.current.vault && (await loadSyncInfo())?.configured) return notice.current.error(t("Disconnect the sync before you switch the vault"));
    const path = await attempt(() => api.pickFolder());
    if (!path) return;
    const release = await hold();
    await saveAll();
    const before = latest.current.vault?.path;
    const opened = await attempt(() => api.openVault(path));
    if (!opened || before === opened.path) release();
    if (!opened) return;
    if (before !== opened.path) {
      moves.current.clear();
      forgetTags();
      setTabs({ open: [], active: -1 });
      if (before) go("start");
    }
    dataChanged();
  }, [attempt, go, hold, setTabs]);
  const openMade = useCallback<AppContextValue["openMade"]>(
    async (path, fresh = false) => {
      await reloadVault();
      openPath(path, { fresh });
      dataChanged();
    },
    [openPath, reloadVault],
  );
  const newNote = useCallback<AppContextValue["newNote"]>(
    async (folder = null, template) => {
      let named = false;
      const path = await attempt(async () => {
        const text = template ? (await api.readNote(template)).text : null;
        let into = folder ?? (await api.getFolders()).notes;
        const sorted = text && folder === null ? await api.sortNote(join(into, "new.md"), text, []) : null;
        if (sorted?.to) into = folderOf(sorted.to);
        const taken = new Set((latest.current.vault?.notes ?? []).filter((path) => folderOf(path) === into).map((path) => titleOf(path).toLowerCase()));
        const pattern = template && (await api.getTemplateTitles()).find((entry) => entry.template === template)?.title;
        const base = (pattern && titleFrom(pattern)) || t("Untitled");
        named = Boolean(pattern && isDated(pattern));
        const there = named && latest.current.vault?.notes.find((path) => folderOf(path) === into && titleOf(path).toLowerCase() === base.toLowerCase());
        if (there) return there;
        let title = base;
        for (let n = 2; taken.has(title.toLowerCase()); n++) title = `${base} ${n}`;
        return api.createNote(title, into, text && fillTemplate(text, title));
      });
      if (path) await openMade(path, !named);
    },
    [attempt, openMade],
  );
  const rename = useCallback<AppContextValue["rename"]>(
    async (from, to) => {
      await new Promise((done) => setTimeout(done));
      const open = editor.current;
      const writing = open?.view.hasFocus ? open.view.state.selection.main : null;
      const release = await hold();
      await saveAll();
      const moved = await attempt(() => api.movePath(from, to));
      const target = moved && open ? movedPath(open.path, from, moved) : open?.path;
      if (target === open?.path) {
        release();
        if (writing) open?.view.focus();
      } else if (writing) carried.current = { path: target!, anchor: writing.anchor, head: writing.head };
      if (!moved || moved === from) return moved;
      const all = [...(latest.current.vault?.notes ?? []), ...(latest.current.vault?.files ?? [])];
      for (const path of all) {
        const next = movedPath(path, from, moved);
        if (next === path) continue;
        moves.current.delete(next);
        moves.current.set(path, next);
      }
      carryTags(from, moved);
      setTabs(moveTabs(latest.current.tabs, (path) => movedPath(path, from, moved)));
      await reloadVault();
      dataChanged();
      return moved;
    },
    [attempt, hold, reloadVault, setTabs],
  );
  const current = useRef(shown);
  current.current = shown;
  const keepTabs = useCallback(
    (next: TabState) => {
      setTabs(next);
      const other = next.open[next.active];
      if (!current.current || other === current.current) return;
      if (other) openPath(other);
      else go("start");
    },
    [go, openPath, setTabs],
  );
  const trash = useCallback<AppContextValue["trash"]>(
    async (path) => {
      const release = await hold();
      await saveAll();
      const done = await attempt(async () => (await api.trashPath(path), true));
      const open = editor.current?.path;
      if (!done || (open !== path && !open?.startsWith(`${path}/`))) release();
      if (!done) return;
      keepTabs(closeBelow(latest.current.tabs, path));
      await reloadVault();
      dataChanged();
      notice.current.success(t("Moved to the trash"));
    },
    [attempt, hold, keepTabs, reloadVault],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.shiftKey || e.altKey || !(IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key !== "f" && key !== "n") return;
      e.preventDefault();
      if (document.querySelector('[aria-modal="true"]') || !usable.current || !latest.current.vault) return;
      if (key === "f") setPaletteOpen(true);
      else if (!e.repeat) void newNote();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newNote]);

  const search = useCallback(
    async (query: string): Promise<PaletteItem[]> => {
      if (!latest.current.vault) return [];
      const open = editor.current?.view.dom.isConnected ? editor.current : null;
      const [{ spotsOf }, { jumpTo }] = open ? await Promise.all([import("./editor/outline"), import("./editor/create")]) : [{ spotsOf: null }, { jumpTo: null }];
      const here = open && spotsOf ? spotsOf(open.view.state, query) : [];
      const hits = await api.searchNotes(query);
      const words = query.toLowerCase().split(/\s+/);
      const files = latest.current.vault.files.filter((path) => words.every((word) => nameOf(path).toLowerCase().includes(word))).slice(0, 10);
      return [
        ...here.map((spot) => ({ id: `h-${spot.from}`, group: t("In this note"), title: spot.text, subtitle: spot.heading, icon: <TextSearch className="size-4" />, run: () => jumpTo!(open!.view, spot.from, spot.to) })),
        ...hits.filter((hit) => !here.length || hit.path !== open?.path).map((hit) => ({ id: `n-${hit.path}`, group: t("Notes"), title: titleOf(hit.path), subtitle: hit.snippet, icon: <FileText className="size-4" />, run: () => openPath(hit.path) })),
        ...files.map((path) => ({ id: `f-${path}`, group: t("Files"), title: nameOf(path), subtitle: folderOf(path), icon: <FolderOpen className="size-4" />, run: () => openPath(path) })),
      ];
    },
    [openPath],
  );

  const insertTemplate = (template: string) =>
    attempt(async () => {
      const open = editor.current;
      if (!open) return;
      const { text } = await api.readNote(template);
      const at = open.view.state.selection.main;
      const insert = open.view.state.toText(fillTemplate(text, titleOf(open.path)).replace(/\r\n?/g, "\n"));
      open.view.dispatch({ changes: { from: at.from, to: at.to, insert }, selection: { anchor: at.from + insert.length }, userEvent: "input" });
      open.view.focus();
    });
  const formatOpen = async (within = "") => {
    const open = editor.current;
    const writable = () => editor.current?.view === open?.view && (!open?.view.state.readOnly || open.view.state.facet(noteMode) === "read");
    if (!open?.path.startsWith(within) || !writable()) return null;
    const { formatNote } = await import("./lib/format");
    const read = () => formatNote(open.view.state.doc.toString());
    if (read().empty) return { path: open.path, changed: false };
    const { textOf } = await import("./editor/create");
    const kept = await attempt(async () => (await api.keepVersion(open.path, textOf(open.view.state)), true));
    if (!kept || !writable()) return null;
    open.view.dispatch({ changes: read(), userEvent: "input.format" });
    return { path: open.path, changed: true };
  };
  const format = async () => {
    const done = await formatOpen();
    if (done) notice.current.success(done.changed ? t("Note formatted") : t("Already formatted"));
  };
  const askFormat = (folder: string) => {
    setScope({ folder, paths: (vault?.notes ?? []).filter((path) => !folder || path.startsWith(`${folder}/`)) });
    setFormatting(true);
  };
  const isTemplate = (path: string) => Boolean(folders.data?.templates) && path.startsWith(`${folders.data!.templates}/`);
  const here = shown ? folderOf(shown) : "";
  const templates = (vault?.notes ?? []).filter(isTemplate);
  const paletteItems: PaletteItem[] = [
    ...(vault ? [{ id: "a-new", group: t("Actions"), title: t("New note"), icon: <FilePlus className="size-4" />, run: () => void newNote() }] : []),
    ...(route === "note" ? [{ id: "a-format", group: t("Actions"), title: t("Format note"), icon: <WandSparkles className="size-4" />, run: format }] : []),
    ...(here ? [{ id: "a-format-folder", group: t("Actions"), title: t("Format all notes in this folder"), subtitle: here, icon: <WandSparkles className="size-4" />, run: () => askFormat(here) }] : []),
    ...(vault?.notes.length ? [{ id: "a-format-all", group: t("Actions"), title: t("Format all notes"), icon: <WandSparkles className="size-4" />, run: () => askFormat("") }] : []),
    { id: "a-open", group: t("Actions"), title: vault ? t("Switch vault") : t("Open vault"), icon: <FolderOpen className="size-4" />, run: () => void openVault() },
    ...templates.map((path) => ({ id: `n-${path}`, group: t("Actions"), title: t("New note with {name}", { name: titleOf(path) }), icon: <FilePlus className="size-4" />, run: () => void newNote(null, path) })),
    ...(route === "note" ? templates : []).map((path) => ({ id: `t-${path}`, group: t("Insert template"), title: titleOf(path), icon: <LayoutTemplate className="size-4" />, run: () => void insertTemplate(path) })),
    { id: "p-settings", group: t("Go to"), title: SETTINGS.label, icon: <SettingsIcon className="size-4" />, run: () => go("settings") },
  ];

  if (error) return <LoadError message={error} />;
  if (!settings || locked === null || (vaults.loading && !vault && !vaults.error)) return null;
  if (locked) return <LockScreen ready={splashGone} onUnlock={unlock} />;

  const closeSheet = (then: () => void) => {
    setSheet(false);
    afterBack(then);
  };
  const shownSide = Boolean(vault) && !compact && docked === "open" && route !== "settings";
  const panel = vault && <Side key={vault.path} note={route === "note" && Boolean(shown)} slot={setSide} />;
  const context: AppContextValue = { route, params, go, vault, places, tags, openVault, openPath, openMade, newNote, rename, trash, isTemplate, showEditor, side, settings, updateSettings };
  if (!settings.onboarded)
    return (
      <AppContext.Provider value={context}>
        <Onboarding />
      </AppContext.Provider>
    );

  return (
    <AppContext.Provider value={context}>
      <ContextMenuProvider>
        <AppShell
          route={route}
          onNavigate={(r) => go(r as Route)}
          nav={vault ? <FileTree key={vault.path} /> : undefined}
          rail={[]}
          resizable
          tabs={TABS}
          settings={SETTINGS}
          tabFor={tabFor}
          onSearch={() => setPaletteOpen(true)}
          lead={
            vault && (
              <>
                <ToolButton disabled={steps.back < 2} onClick={() => step(-1)} aria-label={t("Back")} title={`${t("Back")} (${keys("⌥⌘←", "Ctrl+Alt+←")})`} className="disabled:opacity-40">
                  <ArrowLeft className="size-4 touch:size-5" />
                </ToolButton>
                <ToolButton disabled={steps.forward < 1} onClick={() => step(1)} aria-label={t("Forward")} title={`${t("Forward")} (${keys("⌥⌘→", "Ctrl+Alt+→")})`} className="disabled:opacity-40">
                  <ArrowRight className="size-4 touch:size-5" />
                </ToolButton>
              </>
            )
          }
          trail={
            vault && (
              <ToolButton disabled={route !== "note"} onClick={format} aria-label={t("Format note")} title={t("Format note")} className="disabled:opacity-40">
                <WandSparkles className="size-4 touch:size-5" />
              </ToolButton>
            )
          }
          actions={
            vault && (
              <>
                {compact && (
                  <ToolButton onClick={() => void newNote()} aria-label={t("New note")}>
                    <Plus className="size-4 touch:size-5" />
                  </ToolButton>
                )}
                <ToolButton onClick={() => (compact ? setSheet(true) : setDocked(shownSide ? "closed" : "open"))} aria-label={t("Sidebar")} title={t("Sidebar")} aria-expanded={compact ? sheet : shownSide}>
                  <PanelRight className="size-4 touch:size-5" />
                </ToolButton>
              </>
            )
          }
          railFooter={<UpdateHint update={update} onOpen={() => go("settings")} className="mx-2 mb-2" />}
          side={shownSide ? { label: t("Sidebar"), content: panel } : null}
          dot={update.hinted ? "settings" : null}
          pageKey={visit}
        >
          {vaults.error && (
            <div className="flex flex-col items-start gap-2 pb-4">
              <ErrorNote message={vaults.error} />
              <Button onClick={() => void openVault()}>{t("Switch vault")}</Button>
            </div>
          )}
          {missing > 0 && (
            <WarnNote className="mb-4" message={t("{n} files are missing from the vault. The sync waits until they are back.", { n: missing })}>
              <Button size="sm" onClick={() => void attempt(async () => (take(await api.acceptMissing()), dataChanged()))}>
                {t("They were deleted")}
              </Button>
            </WarnNote>
          )}
          {shown && tabs.open.length > 1 && (
            <div className="pb-4">
              <Tabs
                items={tabs.open.map((path, at) => ({ value: String(at), label: titleOf(path) }))}
                value={String(tabs.active)}
                onChange={(at) => {
                  setTabs({ ...latest.current.tabs, active: Number(at) });
                  openPath(latest.current.tabs.open[Number(at)]);
                }}
                onClose={(at) => keepTabs(closeTab(latest.current.tabs, Number(at)))}
              />
            </div>
          )}
          {(route === "start" || (route === "tags" && !params.tag)) && <StartPage />}
          {route === "files" && vault && (
            <div className="flex flex-col gap-1">
              <FileTree key={vault.path} />
            </div>
          )}
          {shown && vault && route === "note" && (
            <Suspense fallback={<Skeleton />}>
              <NotePage key={shown} path={shown} heading={params.heading} fresh={params.fresh === "1"} />
            </Suspense>
          )}
          {shown && vault && route === "file" && <FilePage key={shown} path={shown} />}
          {route === "tags" && params.tag && <TagPage key={params.tag} tag={params.tag} />}
          {route === "settings" && <SettingsPage />}
        </AppShell>
        <Sheet open={compact && sheet} onClose={() => setSheet(false)} title={t("Sidebar")}>
          <AppContext.Provider value={{ ...context, go: (...to) => closeSheet(() => go(...to)), openPath: (...to) => closeSheet(() => openPath(...to)) }}>
            <div className="-mx-3 flex flex-col">{panel}</div>
          </AppContext.Provider>
        </Sheet>
        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} search={search} mask={false} placeholder={t("Search notes or run an action…")} />
        <FormatDialog scope={scope} open={formatting} onClose={() => setFormatting(false)} formatOpen={() => formatOpen(scope.folder && `${scope.folder}/`)} />
        <SyncConflict onDownloaded={reloadSettings} />
        <SyncStatusDock />
      </ContextMenuProvider>
    </AppContext.Provider>
  );
}
