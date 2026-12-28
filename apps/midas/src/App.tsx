import "./lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeftRight, ChartColumn, Landmark, LayoutDashboard, Plus, Repeat, Settings as SettingsIcon, Upload, Wallet, type LucideIcon } from "lucide-react";
import { dataChanged, type NavItem, type RouteParams, useDarkMode, AppShell, LoadError, PrivacyToggle, Sheet, ToolButton, t, isTouch, useCompact, afterBack, prefetch, afterFirstSync, useAutoSync, CommandPalette, type PaletteItem, date, money, LockScreen, SyncConflict, SyncPassphrase, SyncStatusDock, UpdateDialog, UpdateHint, useAppLock, useAppSettings, useAppShortcuts, useInstalledNotice, usePrivacy, useRoutes, useSplash, useUpdate } from "@mid/ui";
import { api } from "./lib/api";
import { AppContext, type Route } from "./lib/nav";
import { laterQueries, startQueries } from "./lib/queries";
import { BankSyncHost, useBankAutoSync } from "./components/BankSync";
import { ImportHost, openImport } from "./components/ImportDialog";
import { useWealthfolioAutoSync } from "./components/Wealthfolio";
import { usePaypalAutoSync } from "./components/PayPal";
import Overview from "./pages/Overview";
import Statistics from "./pages/Statistics";
import Transactions from "./pages/Transactions";
import Contracts from "./pages/Contracts";
import Wealth from "./pages/Wealth";
import SettingsPage from "./pages/Settings";
import Onboarding from "./pages/Onboarding";

const NAV: (NavItem & { route: Route })[] = [
  { route: "overview", label: t("Overview"), icon: LayoutDashboard },
  { route: "transactions", label: t("Transactions"), icon: ArrowLeftRight },
  { route: "contracts", label: t("Contracts"), icon: Repeat },
  { route: "wealth", label: t("Wealth"), icon: Landmark },
  { route: "settings", label: t("Settings"), icon: SettingsIcon },
];

const RAIL = [...NAV.slice(0, 4), { route: "statistics" as const, label: t("Statistics"), icon: ChartColumn }];

const SETTINGS = NAV[4];

const tabFor = (route: string) => (route === "statistics" ? "overview" : route);

const ADD: { label: string; icon: LucideIcon; params?: RouteParams }[] = [
  { label: t("New transaction"), icon: Plus, params: { new: "1" } },
  { label: t("Import"), icon: Upload },
];

const ONE_SHOT = ["new", "open", "draft", "review"];

export default function App() {
  const { settings, error, reload: reloadSettings, update: updateSettings } = useAppSettings(api.getSettings, api.saveSettings);
  const { route, params, visit, go } = useRoutes<Route>("overview", ONE_SHOT);
  const { locked, unlock } = useAppLock();
  const [warm, setWarm] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState({ visit: -1, search: "" });
  const query = typed.visit === visit ? typed.search : (params.search ?? "");
  const setQuery = useCallback((next: string) => setTyped({ visit, search: next }), [visit]);
  const compact = useCompact();
  const add = (a: (typeof ADD)[number]) => {
    setAdding(false);
    const params = a.params;
    afterBack(params ? () => go("transactions", params) : openImport);
  };
  const update = useUpdate();
  const [updateOpen, setUpdateOpen] = useState(false);
  useInstalledNotice(update.current);
  useDarkMode();
  usePrivacy();
  useAppShortcuts(() => setPaletteOpen((o) => !o));

  useAutoSync(reloadSettings);

  useBankAutoSync(Boolean(settings) && locked === false);
  useWealthfolioAutoSync(Boolean(settings) && locked === false);
  usePaypalAutoSync(Boolean(settings) && locked === false);

  const quotesOn = Boolean(settings?.quotes_enabled);
  const quotesAsked = useRef(false);
  useEffect(() => {
    if (!quotesOn || quotesAsked.current) return;
    quotesAsked.current = true;
    afterFirstSync()
      .then(() => api.refreshQuotes())
      .then(() => {
        dataChanged();
        reloadSettings();
      })
      .catch(() => {});
  }, [quotesOn, reloadSettings]);

  const ready = Boolean(settings);
  useEffect(() => {
    if (!ready) return;
    if (isTouch()) return setWarm(true);
    let live = true;
    Promise.race([prefetch(startQueries()), new Promise((resolve) => setTimeout(resolve, 1500))]).then(() => {
      if (live) setWarm(true);
    });
    return () => {
      live = false;
    };
  }, [ready]);

  const splashGone = useSplash((warm && locked !== null) || Boolean(error));
  useEffect(() => {
    if (!splashGone || !warm) return;
    laterQueries().reduce((chain, query) => chain.then(() => prefetch([query])), Promise.resolve());
  }, [splashGone, warm]);

  const paletteItems: PaletteItem[] = [
    { id: "a-transaction", group: t("Actions"), title: t("New transaction"), icon: <Plus className="size-4" />, run: () => go("transactions", { new: "1" }) },
    { id: "a-import", group: t("Actions"), title: t("Import"), icon: <Upload className="size-4" />, run: openImport },
    { id: "a-contract", group: t("Actions"), title: t("New contract"), icon: <Plus className="size-4" />, run: () => go("contracts", { new: "1" }) },
    ...[...RAIL, SETTINGS].map((p) => ({ id: `p-${p.route}`, group: t("Pages"), title: p.label, icon: <p.icon className="size-4" />, run: () => go(p.route) })),
  ];

  const search = useCallback(
    async (q: string): Promise<PaletteItem[]> => {
      const needle = q.toLowerCase();
      const hit = (...fields: (string | null | undefined)[]) => fields.some((f) => f?.toLowerCase().includes(needle));
      const [page, accounts, contracts] = await Promise.all([
        api.listTransactions({ search: q, limit: 8 }).catch(() => ({ items: [] })),
        api.listAccounts().catch(() => []),
        api.listContracts().catch(() => []),
      ]);
      return [
        ...page.items.map((tx) => ({
          id: `t-${tx.id}`,
          group: t("Transactions"),
          title: tx.name || tx.counterparty || tx.purpose || t("Transaction"),
          subtitle: tx.name || tx.counterparty ? tx.purpose : null,
          meta: money(tx.amount_cents, tx.currency),
          note: date(tx.date),
          icon: <ArrowLeftRight className="size-4" />,
          run: () => go("transactions", compact ? { open: tx.id } : { search: q, open: tx.id }),
        })),
        ...accounts
          .filter((a) => !a.archived && hit(a.name, a.institution))
          .map((a) => ({
            id: `a-${a.id}`,
            group: t("Accounts"),
            title: a.name,
            subtitle: a.institution,
            meta: money(a.balance_cents, a.currency),
            icon: <Wallet className="size-4" />,
            run: () => go("transactions", { account: a.id }),
          })),
        ...contracts
          .filter((c) => hit(c.name, c.match_counterparty))
          .map((c) => ({
            id: `c-${c.id}`,
            group: t("Contracts"),
            title: c.name,
            subtitle: c.match_counterparty,
            meta: money(c.amount_cents, c.currency),
            icon: <Repeat className="size-4" />,
            run: () => go("contracts", { open: c.id }),
          })),
      ];
    },
    [go, compact],
  );

  if (error) return <LoadError message={error} />;
  if (!settings || !warm || locked === null) return null;
  if (locked) return <LockScreen ready={splashGone} onUnlock={unlock} />;
  const context = { route, params, go, search: query, setSearch: setQuery, settings, reloadSettings, updateSettings };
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
      case "statistics":
        return <Statistics />;
      case "transactions":
        return <Transactions />;
      case "contracts":
        return <Contracts />;
      case "wealth":
        return <Wealth />;
      case "settings":
        return <SettingsPage />;
    }
  })();

  return (
    <AppContext.Provider value={context}>
      <AppShell
        route={route}
        onNavigate={(r) => go(r as Route)}
        rail={RAIL}
        tabs={NAV}
        settings={SETTINGS}
        tabFor={tabFor}
        onSearch={() => setPaletteOpen(true)}
        searchQuery={compact && route === "transactions" ? query : undefined}
        actions={
          <>
            <ToolButton onClick={() => (compact ? setAdding(true) : openImport())} aria-label={compact ? t("Add") : t("Import")} title={compact ? undefined : t("Import")}>
              <Plus className="size-4 touch:size-5" />
            </ToolButton>
            <PrivacyToggle />
          </>
        }
        railFooter={<UpdateHint update={update} onOpen={() => setUpdateOpen(true)} className="mx-2 mb-2" />}
        dot={update.hinted ? "settings" : null}
        pageKey={visit}
      >
        {page}
      </AppShell>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={paletteItems} search={search} onSubmit={compact ? (q) => go("transactions", { search: q }) : undefined} />
      <SyncConflict onDownloaded={reloadSettings} />
      <SyncPassphrase onDownloaded={reloadSettings} />
      <BankSyncHost />
      <ImportHost />
      <SyncStatusDock />
      <UpdateDialog update={update} open={updateOpen} onClose={() => setUpdateOpen(false)} />
      <Sheet open={adding && compact} onClose={() => setAdding(false)} title={t("Add")}>
        <div className="flex flex-col gap-1">
          {ADD.map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={() => add(a)}
              className="flex h-12 items-center gap-3 rounded-lg px-3 text-left text-body active:bg-hover"
            >
              <a.icon className="size-5 text-fg/70" />
              {a.label}
            </button>
          ))}
        </div>
      </Sheet>
    </AppContext.Provider>
  );
}
