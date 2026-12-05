import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { House, Settings as SettingsIcon } from "lucide-react";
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
import HomePage from "./pages/Home";
import SettingsPage from "./pages/Settings";
import Onboarding from "./pages/Onboarding";

const HOME: Route = "home";

const PAGES: NavItem[] = [
  { route: "home", label: t("Home"), icon: House },
];

const SETTINGS: NavItem = { route: "settings", label: t("Settings"), icon: SettingsIcon };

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
      navigateTo(next, nextParams);
      show(next, nextParams);
    },
    [show],
  );

  useEffect(() => startHistory(HOME, (next, nextParams) => show(next as Route, nextParams)), [show]);

  const paletteItems: PaletteItem[] = [...PAGES, SETTINGS].map((p) => ({ id: `p-${p.route}`, group: t("Pages"), title: p.label, icon: <p.icon className="size-4" />, run: () => go(p.route as Route) }));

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
        actions={<PrivacyToggle />}
        railFooter={<UpdateHint update={update} onOpen={() => go("settings")} className="mx-2 mb-2" />}
        dot={update.hinted ? "settings" : null}
        pageKey={visit}
      >
        {route === "home" && <HomePage />}
        {route === "settings" && <SettingsPage />}
      </AppShell>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} />
      <SyncConflict onDownloaded={dataChanged} />
      <SyncStatusDock />
    </AppContext.Provider>
  );
}
