import { useState } from "react";
import { BookOpen, Dumbbell, ListChecks, Moon, Plus, Scale, ScanBarcode, Settings as SettingsIcon, Sun, Utensils } from "lucide-react";
import {
  AppShell,
  CommandPalette,
  IS_ANDROID,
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
  useDarkMode,
  useInstalledNotice,
  useRoutes,
  useSplash,
  useUpdate,
  type NavItem,
  type PaletteItem,
} from "@mid/ui";
import { api } from "./lib/api";
import { AppContext, type Route } from "./lib/app";
import { useHealthImport } from "./lib/health";
import TodayPage from "./pages/Today";
import NutritionPage from "./pages/Nutrition";
import NutrientsPage from "./pages/Nutrients";
import FoodsPage from "./pages/Foods";
import BodyPage from "./pages/Body";
import ActivityPage from "./pages/Activity";
import SleepPage from "./pages/Sleep";
import SettingsPage from "./pages/Settings";
import Onboarding from "./pages/Onboarding";

const HOME: Route = "today";
const ONE_SHOT = ["new", "scan"];

const PAGES: NavItem[] = [
  { route: "today", label: t("Today"), icon: Sun },
  { route: "nutrition", label: t("Nutrition"), icon: Utensils },
  { route: "activity", label: t("Fitness"), icon: Dumbbell },
  { route: "sleep", label: t("Sleep"), icon: Moon },
];

const NUTRITION: string[] = ["nutrition", "nutrients", "foods"];

const FITNESS: string[] = ["activity", "body"];

const tabFor = (route: string) => (NUTRITION.includes(route) ? "nutrition" : FITNESS.includes(route) ? "activity" : route);

const NUTRIENTS: NavItem = { route: "nutrients", label: t("Nutrients"), icon: ListChecks };

const BODY: NavItem = { route: "body", label: t("Body"), icon: Scale };

const ADD: { route: Route; id: string; label: string }[] = [
  { route: "nutrition", id: "a-food", label: t("Add food") },
  { route: "body", id: "a-measurement", label: t("Add measurement") },
  { route: "activity", id: "a-workout", label: t("Add workout") },
  { route: "sleep", id: "a-sleep", label: t("Add sleep") },
];

const SETTINGS: NavItem = { route: "settings", label: t("Settings"), icon: SettingsIcon };

export default function App() {
  const { settings, error, reload: reloadSettings, update: updateSettings } = useAppSettings(api.getSettings, api.saveSettings);
  const { route, params, visit, go } = useRoutes<Route>(HOME, ONE_SHOT);
  const { locked, unlock } = useAppLock();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const compact = useCompact();
  const add = ADD.find((a) => a.route === route) ?? ADD[0];
  const splashGone = useSplash((Boolean(settings) && locked !== null) || Boolean(error));
  const update = useUpdate();
  useInstalledNotice(update.current, splashGone && locked === false);
  useDarkMode();
  useAppShortcuts(() => setPaletteOpen((o) => !o), { mask: false });

  useAutoSync(reloadSettings);
  useHealthImport();

  const paletteItems: PaletteItem[] = [
    ...ADD.map((a) => ({ id: a.id, group: t("Actions"), title: a.label, icon: <Plus className="size-4" />, run: () => go(a.route, { new: "1" }) })),
    { id: "p-foods", group: t("Pages"), title: t("Dishes"), icon: <BookOpen className="size-4" />, run: () => go("foods") },
    ...[...PAGES, NUTRIENTS, BODY, SETTINGS].map((p) => ({ id: `p-${p.route}`, group: t("Pages"), title: p.label, icon: <p.icon className="size-4" />, run: () => go(p.route as Route) })),
  ];

  if (error) return <LoadError message={error} />;
  if (!settings || locked === null) return null;
  if (locked) return <LockScreen ready={splashGone} onUnlock={unlock} />;

  const context = { route, params, go, day, setDay, settings, updateSettings };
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
        tabFor={tabFor}
        onSearch={() => setPaletteOpen(true)}
        actions={
          <>
            {compact && (
              <ToolButton onClick={() => go(add.route, { new: "1" })} aria-label={add.label}>
                <Plus className="size-4 touch:size-5" />
              </ToolButton>
            )}
            {IS_ANDROID && (
              <ToolButton onClick={() => go("nutrition", { new: "1", scan: "1" })} aria-label={t("Scan barcode")}>
                <ScanBarcode className="size-4 touch:size-5" />
              </ToolButton>
            )}
          </>
        }
        railFooter={<UpdateHint update={update} onOpen={() => go("settings")} className="mx-2 mb-2" />}
        dot={update.hinted ? "settings" : null}
        pageKey={NUTRITION.includes(route) || FITNESS.includes(route) ? tabFor(route) : visit}
      >
        {route === "today" && <TodayPage />}
        {route === "nutrition" && <NutritionPage key={visit} />}
        {route === "nutrients" && <NutrientsPage />}
        {route === "foods" && <FoodsPage />}
        {route === "body" && <BodyPage key={visit} />}
        {route === "activity" && <ActivityPage key={visit} />}
        {route === "sleep" && <SleepPage />}
        {route === "settings" && <SettingsPage />}
      </AppShell>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} mask={false} />
      <SyncConflict onDownloaded={reloadSettings} />
      <SyncPassphrase onDownloaded={reloadSettings} />
      <SyncStatusDock />
    </AppContext.Provider>
  );
}
