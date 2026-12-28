import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, House, LayoutGrid, Plus, Settings as SettingsIcon, Shapes, TextSearch } from "lucide-react";
import {
  AppShell,
  CommandPalette,
  dataChanged,
  errorMessage,
  IS_MAC,
  isTouch,
  LoadError,
  LockScreen,
  SyncConflict,
  SyncPassphrase,
  SyncStatusDock,
  t,
  ToolButton,
  UpdateHint,
  useAppLock,
  useAppSettings,
  useAppShortcuts,
  useAutoSync,
  useCompact,
  useDataChanged,
  useDarkMode,
  useInstalledNotice,
  useQuery,
  useRoutes,
  useSplash,
  useToast,
  useUpdate,
  type NavItem,
  type PaletteItem,
  keepInEntry,
  keptInEntry,
} from "@mid/ui";
import { IconOf, PageIcon } from "./components/PageIcon";
import { SpaceNav } from "./components/SpaceNav";
import { ContextMenuProvider } from "./components/ContextMenu";
import { PageView } from "./components/PageView";
import { api, type NewPage } from "./lib/api";
import { goTo, placesOf } from "./editor/find";
import { AppContext, type OpenEditor, type Route } from "./lib/app";
import { useExternalChanges } from "./lib/external";
import { titleOf } from "./lib/labels";
import { queries } from "./lib/queries";
import { useRemembered } from "./lib/remember";
import PagesPage from "./pages/Pages";
import PagePage from "./pages/Page";
import TypesPage from "./pages/Types";
import TypePage from "./pages/Type";
import SettingsPage from "./pages/Settings";
import Onboarding from "./pages/Onboarding";

const HOME: Route = "start";
const ONE_SHOT = ["new"];
const SYNC_DELAY = 60_000;

const PAGES: NavItem = { route: "pages", label: t("All pages"), icon: FileText };
const SETTINGS: NavItem = { route: "settings", label: t("Settings"), icon: SettingsIcon };
const TABS: NavItem[] = [{ route: "start", label: t("Start"), icon: House }, { route: "nav", label: t("Space"), icon: LayoutGrid }, PAGES, SETTINGS];

const PARENT: Partial<Record<string, string>> = { page: "nav", type: "nav", types: "nav" };
const tabFor = (route: string) => PARENT[route] ?? route;

export default function App() {
  const { settings, error, reload: reloadSettings, update: updateSettings } = useAppSettings(api.getSettings, api.saveSettings);
  const { route, params, visit, go } = useRoutes<Route>(HOME, ONE_SHOT, true);
  const { locked, unlock } = useAppLock();
  const spaces = useQuery(queries.spaces());
  const types = useQuery(queries.types());
  useDataChanged(() => {
    void spaces.reload();
    void types.reload();
  });
  const icons = useMemo(() => new Map((types.data ?? []).map((type) => [type.id, type.icon])), [types.data]);
  const [spaceId, setSpaceId] = useRemembered("space");
  const space = spaces.data?.find((item) => item.id === spaceId) ?? spaces.data?.[0];
  const [paletteOpen, setPaletteOpen] = useState(false);
  const toast = useToast();
  const compact = useCompact();
  const splashGone = useSplash((Boolean(settings) && locked !== null && Boolean(space)) || Boolean(error ?? spaces.error));
  const update = useUpdate();
  useInstalledNotice(update.current, splashGone && locked === false);
  useDarkMode();
  useAppShortcuts(() => setPaletteOpen((o) => !o), { mask: false });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || e.shiftKey || e.altKey || !(IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey)) return;
      e.preventDefault();
      if (!document.querySelector('[aria-modal="true"]')) setPaletteOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useAutoSync(reloadSettings, SYNC_DELAY);
  useExternalChanges();

  const current = space?.id;
  const home = space?.home;
  useEffect(() => {
    if (route !== "start" || !current) return;
    const was = keptInEntry("space");
    if (was && was !== current && spaces.data?.some((item) => item.id === was)) setSpaceId(was);
    else keepInEntry("space", current);
  }, [route, visit, current]);

  const openPage = useCallback((id: string) => (id === home ? go("start") : go("page", { id })), [go, home]);
  const enterSpace = useCallback(
    (id: string) => {
      setSpaceId(id);
      go("start");
    },
    [go, setSpaceId],
  );
  const newPage = useCallback(
    async (input: Partial<NewPage> = {}) => {
      try {
        const id = await api.createPage({ title: "", space_id: current, ...input });
        dataChanged();
        go("page", { id, new: "1" });
      } catch (e) {
        toast.error(errorMessage(e));
      }
    },
    [go, toast, current],
  );
  const names = spaces.data;
  const open = useRef<OpenEditor | null>(null);
  const showEditor = useCallback((next: OpenEditor | null) => void (open.current = next), []);
  const search = useCallback(
    async (query: string): Promise<PaletteItem[]> => {
      const shown = open.current?.editor.isDestroyed ? null : open.current;
      const places = shown ? placesOf(shown.editor, query) : [];
      const hits = (await api.searchPages(query)).filter((hit) => !places.length || hit.id !== shown?.page);
      const own = hits.filter((hit) => hit.space_id === current);
      const here = places.map((place) => ({
        id: `h-${place.from}`,
        group: t("On this page"),
        title: place.text,
        subtitle: place.heading,
        icon: <TextSearch className="size-4" />,
        run: () => goTo(shown!.editor, place, !isTouch()),
      }));
      const found = [...own, ...hits.filter((hit) => hit.space_id !== current)].map((hit) => ({
        id: `s-${hit.id}`,
        group: hit.space_id === current ? t("Found") : (names?.find((item) => item.id === hit.space_id)?.name ?? t("Found")),
        title: titleOf(hit),
        subtitle: hit.snippet,
        icon: <IconOf page={hit} />,
        run: () => openPage(hit.id),
      }));
      return [...here, ...found];
    },
    [openPage, current, names],
  );

  const paletteItems: PaletteItem[] = [
    { id: "a-new", group: t("Actions"), title: t("New page"), icon: <Plus className="size-4" />, run: () => void newPage() },
    ...(spaces.data ?? []).filter((item) => item.id !== current).map((item) => ({ id: `space-${item.id}`, group: t("Spaces"), title: item.name, icon: <PageIcon icon={item.icon} plain={LayoutGrid} />, run: () => enterSpace(item.id) })),
    ...[PAGES, { route: "types", label: t("Types and properties"), icon: Shapes }, SETTINGS].map((p) => ({ id: `p-${p.route}`, group: t("Go to"), title: p.label, icon: <p.icon className="size-4" />, run: () => go(p.route as Route) })),
  ];

  if (error ?? spaces.error) return <LoadError message={(error ?? spaces.error)!} />;
  if (!settings || locked === null || !space) return null;
  if (locked) return <LockScreen ready={splashGone} onUnlock={unlock} />;

  const context = { route, params, go, openPage, newPage, space, spaces: spaces.data ?? [], enterSpace, followSpace: setSpaceId, showEditor, icons, settings, updateSettings };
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
        nav={<SpaceNav key={space.id} />}
        rail={[PAGES]}
        tabs={TABS}
        settings={SETTINGS}
        tabFor={tabFor}
        onSearch={() => setPaletteOpen(true)}
        actions={
          compact && (
            <ToolButton onClick={() => void newPage(route === "type" ? { type_id: params.id } : {})} aria-label={t("New page")}>
              <Plus className="size-4 touch:size-5" />
            </ToolButton>
          )
        }
        railFooter={<UpdateHint update={update} onOpen={() => go("settings")} className="mx-2 mb-2" />}
        dot={update.hinted ? "settings" : null}
        pageKey={visit}
      >
        {route === "start" && (space.home ? <PageView key={space.home} id={space.home} /> : <PagesPage key={space.id} />)}
        {route === "nav" && (
          <div className="flex flex-col gap-1 md:hidden">
            <SpaceNav key={space.id} />
          </div>
        )}
        {route === "pages" && <PagesPage key={space.id} />}
        {route === "page" && <PagePage />}
        {route === "types" && <TypesPage key={space.id} />}
        {route === "type" && <TypePage key={`${params.id}:${params.view ?? ""}`} />}
        {route === "settings" && <SettingsPage />}
      </AppShell>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} search={search} mask={false} placeholder={t("Search pages or run an action…")} />
      <SyncConflict onDownloaded={reloadSettings} />
      <SyncPassphrase onDownloaded={reloadSettings} />
      <SyncStatusDock />
      </ContextMenuProvider>
    </AppContext.Provider>
  );
}
