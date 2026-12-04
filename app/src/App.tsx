import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { LayoutGrid, NotebookPen, Plus, Settings as SettingsIcon } from "lucide-react";
import {
  api,
  AppShell,
  CommandPalette,
  dataChanged,
  dismissSplash,
  ErrorNote,
  errorMessage,
  isLang,
  isMasked,
  lang,
  LockScreen,
  navigateTo,
  PIN_CHANGED,
  PrivacyToggle,
  setLang,
  startHistory,
  SyncConflict,
  SyncStatusDock,
  t,
  ToolButton,
  UpdateHint,
  useAutoSync,
  useDarkMode,
  useInstalledNotice,
  usePrivacy,
  useUpdate,
  type CoreSettings,
  type NavItem,
  type PaletteItem,
  type RouteParams,
} from "@mid/ui";
import { AppContext, type Route } from "./lib/app";
import { notes } from "./lib/api";
import NotesPage from "./pages/Notes";
import KitPage from "./pages/Kit";
import SettingsPage from "./pages/Settings";
import Onboarding from "./pages/Onboarding";

const HOME: Route = "notes";

const PAGES: NavItem[] = [
  { route: "notes", label: t("Notes"), icon: NotebookPen },
  { route: "kit", label: t("Kit"), icon: LayoutGrid },
];

const SETTINGS: NavItem = { route: "settings", label: t("Settings"), icon: SettingsIcon };

const ONE_SHOT = new Set(["new", "open"]);

const lasting = (params: RouteParams): RouteParams => Object.fromEntries(Object.entries(params).filter(([k]) => !ONE_SHOT.has(k)));

export default function App() {
  const [settings, setSettings] = useState<CoreSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>(HOME);
  const [params, setParams] = useState<RouteParams>({});
  const [visit, setVisit] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [locked, setLocked] = useState<boolean | null>(null);
  const [splashGone, setSplashGone] = useState(false);
  const pinOn = useRef(false);
  const [, setMasked] = usePrivacy();
  const update = useUpdate();
  useInstalledNotice(update.current, splashGone && locked === false);
  useDarkMode();

  const reloadSettings = useCallback(async () => {
    try {
      const loaded = await api.getSettings();
      if (isLang(loaded.language) && loaded.language !== lang()) return setLang(loaded.language);
      setSettings(loaded);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }, []);

  const updateSettings = useCallback(
    async (patch: Partial<CoreSettings>) => {
      if (!settings) return;
      setSettings(await api.saveSettings({ ...settings, ...patch }));
    },
    [settings],
  );

  useEffect(() => {
    reloadSettings();
  }, [reloadSettings]);

  useAutoSync(() => {
    dataChanged();
    void reloadSettings();
  });

  useEffect(() => {
    api
      .pinEnabled()
      .then((on) => {
        pinOn.current = on === true;
        setLocked(on === true);
      })
      .catch(() => setLocked(false));
    const changed = (e: Event) => {
      pinOn.current = (e as CustomEvent<boolean>).detail;
    };
    window.addEventListener(PIN_CHANGED, changed);
    const lock = listen("app-lock", () => {
      if (pinOn.current) setLocked(true);
    });
    return () => {
      window.removeEventListener(PIN_CHANGED, changed);
      lock.then((stop) => stop());
    };
  }, []);

  const ready = Boolean(settings) && locked !== null;
  useEffect(() => {
    if (!ready && !loadError) return;
    dismissSplash().then(() => setSplashGone(true));
  }, [ready, loadError]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === "k" && !e.shiftKey) {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (key === "h" && e.shiftKey) {
        e.preventDefault();
        setMasked(!isMasked());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setMasked]);

  const show = useCallback((next: Route, nextParams: RouteParams) => {
    setRoute(next);
    setParams(nextParams);
    setVisit((v) => v + 1);
  }, []);

  const go = useCallback(
    (next: Route, nextParams: RouteParams = {}) => {
      navigateTo(next, lasting(nextParams));
      show(next, nextParams);
    },
    [show],
  );

  useEffect(() => startHistory(HOME, (next, nextParams) => show(next as Route, lasting(nextParams))), [show]);

  const paletteItems: PaletteItem[] = [
    { id: "a-note", group: t("Actions"), title: t("New note"), icon: <Plus className="size-4" />, run: () => go("notes", { new: "1" }) },
    ...[...PAGES, SETTINGS].map((p) => ({ id: `p-${p.route}`, group: t("Pages"), title: p.label, icon: <p.icon className="size-4" />, run: () => go(p.route as Route) })),
  ];

  const searchNotes = useCallback(
    async (q: string): Promise<PaletteItem[]> =>
      (await notes.list(q)).slice(0, 8).map((n) => ({
        id: `n-${n.id}`,
        group: t("Notes"),
        title: n.title,
        subtitle: n.body || null,
        icon: <NotebookPen className="size-4" />,
        run: () => go("notes", { open: String(n.id) }),
      })),
    [go],
  );

  if (loadError) {
    return (
      <div className="mx-auto max-w-md p-6 pt-14">
        <div className="fixed inset-x-0 top-0 h-12" data-tauri-drag-region />
        <ErrorNote message={loadError} />
      </div>
    );
  }
  if (!settings || locked === null) return null;
  if (locked) return <LockScreen ready={splashGone} onUnlock={() => setLocked(false)} />;

  const context = { route, params, go, settings, updateSettings };
  if (!settings.onboarded)
    return (
      <AppContext.Provider value={context}>
        <Onboarding />
      </AppContext.Provider>
    );

  return (
    <AppContext.Provider value={context}>
      <AppShell
        route={route}
        onNavigate={(r) => go(r as Route)}
        rail={PAGES}
        tabs={[...PAGES, SETTINGS]}
        settings={SETTINGS}
        onSearch={() => setPaletteOpen(true)}
        actions={
          <>
            <ToolButton onClick={() => go("notes", { new: "1" })} aria-label={t("New note")} title={t("New note")}>
              <Plus className="size-4 touch:size-5" />
            </ToolButton>
            <PrivacyToggle />
          </>
        }
        railFooter={<UpdateHint update={update} onOpen={() => go("settings")} className="mx-2 mb-2" />}
        dot={update.hinted ? "settings" : null}
        pageKey={visit}
      >
        {route === "notes" && <NotesPage />}
        {route === "kit" && <KitPage />}
        {route === "settings" && <SettingsPage />}
      </AppShell>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} search={searchNotes} />
      <SyncConflict onDownloaded={dataChanged} />
      <SyncStatusDock />
    </AppContext.Provider>
  );
}
