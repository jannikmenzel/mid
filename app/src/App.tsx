import { useState } from "react";
import { House, Settings as SettingsIcon } from "lucide-react";
import {
  api,
  AppShell,
  CommandPalette,
  LoadError,
  LockScreen,
  PrivacyToggle,
  SyncConflict,
  SyncPassphrase,
  SyncStatusDock,
  t,
  UpdateHint,
  useAppLock,
  useAppSettings,
  useAppShortcuts,
  useAutoSync,
  useDarkMode,
  useInstalledNotice,
  usePrivacy,
  useRoutes,
  useSplash,
  useUpdate,
  type NavItem,
  type PaletteItem,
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
  const { settings, error, reload: reloadSettings, update: updateSettings } = useAppSettings(api.getSettings, api.saveSettings);
  const { route, params, visit, go } = useRoutes<Route>(HOME);
  const { locked, unlock } = useAppLock();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const splashGone = useSplash((Boolean(settings) && locked !== null) || Boolean(error));
  const update = useUpdate();
  useInstalledNotice(update.current, splashGone && locked === false);
  useDarkMode();
  usePrivacy();
  useAppShortcuts(() => setPaletteOpen((o) => !o));

  useAutoSync(reloadSettings);

  const paletteItems: PaletteItem[] = [...PAGES, SETTINGS].map((p) => ({ id: `p-${p.route}`, group: t("Pages"), title: p.label, icon: <p.icon className="size-4" />, run: () => go(p.route as Route) }));

  if (error) return <LoadError message={error} />;
  if (!settings || locked === null) return null;
  if (locked) return <LockScreen ready={splashGone} onUnlock={unlock} />;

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
      <SyncConflict onDownloaded={reloadSettings} />
      <SyncPassphrase onDownloaded={reloadSettings} />
      <SyncStatusDock />
    </AppContext.Provider>
  );
}
