import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  BarChart3,
  CircleHelp,
  FileText,
  FolderLock,
  LayoutDashboard,
  Plus,
  Settings as SettingsIcon,
  Timer,
  Upload,
  User,
  Users,
} from "lucide-react";
import {
  clock,
  dataChanged,
  date,
  lang,
  maskName,
  maskText,
  money,
  setMaskedNames,
  t,
  useAppLock,
  useAppSettings,
  useAppShortcuts,
  useDarkMode,
  useInstalledNotice,
  usePrivacy,
  useRoutes,
  useSplash,
  useAutoSync,
  useDataChanged,
  useQuery,
  useTick,
  useUpdate,
  AppShell,
  CommandPalette,
  LoadError,
  LockScreen,
  ToolButton,
  SyncConflict,
  SyncPassphrase,
  UPDATE_EVENT,
  UpdateDialog,
  UpdateHint,
  type NavItem,
  type PaletteItem,
} from "@mid/ui";
import { api, type SearchHit, type Settings } from "./lib/api";
import { AppContext, useMenuBarTimerChanged, type Route } from "./lib/nav";
import { queries } from "./lib/queries";
import { NotificationsButton, NotificationsPanel, useNotifications } from "./components/Notifications";
import { Tour } from "./components/Tour";
import { tourDone } from "./lib/tour";
import Overview from "./pages/Overview";
import Ledger from "./pages/Ledger";
import Categories from "./pages/Categories";
import Invoices from "./pages/Invoices";
import Customers from "./pages/Customers";
import Tracker from "./pages/Tracker";
import Vault from "./pages/Vault";
import Reports from "./pages/Reports";
import SettingsPage from "./pages/Settings";
import Onboarding from "./pages/Onboarding";

const SYNC_DELAY = 2 * 60_000;

const NAV: (NavItem & { route: Route })[] = [
  { route: "overview", label: t("Overview"), icon: LayoutDashboard },
  { route: "invoices", label: t("Invoices"), icon: FileText },
  { route: "ledger", label: t("Income & expenses"), icon: ArrowLeftRight },
  { route: "customers", label: t("Customers"), icon: Users },
  { route: "tracker", label: t("Time tracking"), icon: Timer },
  { route: "vault", label: "Vault", icon: FolderLock },
  { route: "reports", label: t("Reports"), icon: BarChart3 },
];

const SETTINGS: NavItem = { route: "settings", label: t("Settings"), icon: SettingsIcon };

const tabFor = (route: string) => (route === "categories" ? "ledger" : route);

const PALETTE_MASK = { hide: t("Hide amounts and customer names"), show: t("Show amounts and customer names"), before: "a-tour" };


const ONE_SHOT = ["new", "open", "upload"];

const saveSettings = async (settings: Settings) => {
  const saved = await api.saveSettings(settings);
  await api.refreshMenuBar();
  return saved;
};

const KIND: Record<SearchHit["kind"], { group: string; route: Route; icon: ReactNode }> = {
  expense: { group: t("Expenses"), route: "ledger", icon: <ArrowLeftRight className="size-4" /> },
  invoice: { group: t("Invoices"), route: "invoices", icon: <FileText className="size-4" /> },
  customer: { group: t("Customers"), route: "customers", icon: <User className="size-4" /> },
  project: { group: t("Projects"), route: "tracker", icon: <Timer className="size-4" /> },
  document: { group: "Vault", route: "vault", icon: <FolderLock className="size-4" /> },
};

function RunningTimerChip({ onOpen }: { onOpen: () => void }) {
  const running = useQuery(queries.running());
  useDataChanged(running.reload);
  useEffect(() => {
    const t = setInterval(running.reload, 15000);
    return () => clearInterval(t);
  }, [running.reload]);
  const entry = running.error ? null : running.data;
  const now = useTick(1000, entry !== null);
  if (!entry) return null;
  const secs = Math.max(0, (now - new Date(entry.start).getTime()) / 1000);
  return (
    <button type="button" onClick={onOpen} className="raised mx-2 mb-2 flex items-center gap-2 rounded-md border border-line bg-panel px-2.5 py-2 text-left">
      <span className="size-2 animate-pulse rounded-full bg-neg" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs">{entry.project_name}</span>
        <span className="tabular block text-2xs text-muted">{clock(secs)}</span>
      </span>
    </button>
  );
}

export default function App() {
  const { settings, error, reload: reloadSettings, update: updateSettings } = useAppSettings(api.getSettings, saveSettings);
  const { route, params, visit, go } = useRoutes<Route>("overview", ONE_SHOT);
  const { locked, unlock } = useAppLock();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(() => !tourDone());
  const [masked] = usePrivacy();
  const notifications = useNotifications();
  const update = useUpdate();
  const [updateOpen, setUpdateOpen] = useState(false);
  const splashGone = useSplash((Boolean(settings) && locked !== null) || Boolean(error));
  useInstalledNotice(update.current, locked === false);
  useDarkMode();
  useAppShortcuts(() => {
    if (!tourOpen) setPaletteOpen((o) => !o);
  });

  useAutoSync(reloadSettings, SYNC_DELAY);
  useMenuBarTimerChanged(dataChanged);

  useEffect(() => {
    if (!masked || locked !== false) return;
    api
      .listCustomers(undefined, true)
      .then((list) => setMaskedNames(list.flatMap((c) => [c.name, c.contact ?? "", ...(c.contacts ?? []).map((k) => k.name ?? "")])))
      .catch(() => {});
  }, [masked, locked, visit]);

  useEffect(() => {
    document.documentElement.lang = lang();
  }, []);

  useEffect(() => {
    const open = (e: Event) => (e as CustomEvent<unknown>).detail && setUpdateOpen(true);
    window.addEventListener(UPDATE_EVENT, open);
    return () => window.removeEventListener(UPDATE_EVENT, open);
  }, []);

  const closePalette = useCallback(() => setPaletteOpen(false), []);

  const paletteItems: PaletteItem[] = useMemo(
    () => [
      { id: "a-invoice", group: t("Actions"), title: t("New invoice"), icon: <Plus className="size-4" />, run: () => go("invoices", { new: "1" }) },
      { id: "a-expense", group: t("Actions"), title: t("Record expense"), icon: <Plus className="size-4" />, run: () => go("ledger", { new: "1" }) },
      { id: "a-receipt", group: t("Actions"), title: t("Upload receipt"), icon: <Upload className="size-4" />, run: () => go("ledger", { upload: "1" }) },
      { id: "a-timer", group: t("Actions"), title: t("Open time tracking"), icon: <Timer className="size-4" />, run: () => go("tracker") },
      { id: "a-customer", group: t("Actions"), title: t("New customer"), icon: <User className="size-4" />, run: () => go("customers", { new: "1" }) },
      { id: "a-tour", group: t("Actions"), title: t("Start tutorial"), icon: <CircleHelp className="size-4" />, run: () => setTourOpen(true) },
    ],
    [go],
  );

  const search = useCallback(
    async (q: string): Promise<PaletteItem[]> =>
      (await api.search(q)).map((h) => ({
        id: `${h.kind}-${h.id}`,
        group: KIND[h.kind].group,
        title: h.kind === "customer" ? (maskName(h.title) ?? "") : maskText(h.title),
        subtitle: h.kind === "invoice" || h.kind === "customer" ? maskName(h.subtitle) : maskText(h.subtitle ?? ""),
        meta: [h.date ? date(h.date) : null, h.amount_cents !== null ? money(h.amount_cents, h.currency ?? "EUR") : null].filter(Boolean).join(", "),
        icon: KIND[h.kind].icon,
        run: () => go(KIND[h.kind].route, { open: h.id }),
      })),
    [go],
  );

  if (error) return <LoadError message={`${t("The database could not be loaded:")} ${error}`} />;
  if (!settings || locked === null) return null;
  if (locked) return <LockScreen ready={splashGone} onUnlock={unlock} />;
  const context = { route, params, go, settings, reloadSettings, updateSettings };
  if (!settings.onboarded)
    return (
      <AppContext.Provider value={context}>
        <Onboarding />
      </AppContext.Provider>
    );

  const page = (() => {
    switch (route) {
      case "overview":
        return <Overview />;
      case "ledger":
        return <Ledger />;
      case "categories":
        return <Categories />;
      case "invoices":
        return <Invoices />;
      case "customers":
        return <Customers />;
      case "tracker":
        return <Tracker />;
      case "vault":
        return <Vault />;
      case "reports":
        return <Reports />;
      case "settings":
        return <SettingsPage />;
    }
  })();

  return (
    <AppContext.Provider value={context}>
      <AppShell
        route={route}
        onNavigate={(r) => go(r as Route)}
        rail={NAV}
        settings={SETTINGS}
        tabFor={tabFor}
        onSearch={() => setPaletteOpen(true)}
        actions={
          <>
            <ToolButton data-tour="tour" onClick={() => setTourOpen(true)} aria-label={t("Start tutorial")}>
              <CircleHelp className="size-4" />
            </ToolButton>
            <span data-tour="notifications" className="inline-flex">
              <NotificationsButton state={notifications} update={update} />
            </span>
          </>
        }
        railFooter={
          <>
            <RunningTimerChip onOpen={() => go("tracker")} />
            <UpdateHint update={update} onOpen={() => setUpdateOpen(true)} className="mx-2 mb-2" />
          </>
        }
        pageKey={visit}
        inert={tourOpen}
      >
        {page}
      </AppShell>
      <NotificationsPanel state={notifications} update={update} onUpdate={() => setUpdateOpen(true)} />
      <UpdateDialog update={update} open={updateOpen} onClose={() => setUpdateOpen(false)} />
      <CommandPalette open={paletteOpen} onClose={closePalette} items={paletteItems} search={search} placeholder={t("Expenses, invoices, customers, projects, documents…")} mask={PALETTE_MASK} />
      <Tour open={tourOpen} onClose={() => setTourOpen(false)} />
      <SyncConflict onDownloaded={reloadSettings} />
      <SyncPassphrase onDownloaded={reloadSettings} />
    </AppContext.Provider>
  );
}
