import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Download, Plus, Search, Wand2 } from "lucide-react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { errorMessage, centsToInput, isoDate, money, parseMoney, relativeTime, useQuery, type Query, useDesktop, t, dataChanged, useDataChanged, DeleteButton, SyncCard, AppearanceCard, AppLockCard, McpCard, UpdatesCard, Amount, Badge, Button, Card, CategoryDot, Dialog, Empty, Field, Input, PageHeader, PickSelect, Section, Tabs, Toggle, useToast } from "@mid/ui";
import { allTransactions, saveCsv, transactionsCsv } from "../lib/export";
import { iban } from "../lib/iban";
import { IbanInput } from "../components/IbanInput";
import { api, type Account, type Category, type CategoryInput, type CategoryKind, type ImportLogEntry, type Rule, type RuleInput } from "../lib/api";
import { IMPORTS_PAGE_SIZE, queries } from "../lib/queries";
import { ACCOUNT_KINDS, categoryName, categoryOptions, DEFAULT_COLOR } from "../lib/labels";
import { useApp } from "../lib/nav";
import { AccountSheet, ColorPicker, type AccountTarget } from "../components/AccountSheet";
import { BankAutoToggle } from "../components/BankSync";
import { WealthfolioCard } from "../components/Wealthfolio";

type Tab = "general" | "accounts" | "categories" | "rules";

function HeaderAction({ slot, children }: { slot: HTMLElement | null; children: ReactNode }) {
  return (
    <>
      {slot && createPortal(<div className="max-sm:hidden">{children}</div>, slot)}
      <div className="sm:hidden">{children}</div>
    </>
  );
}

function useData<T>(query: Query<T>) {
  const state = useQuery(query);
  useDataChanged(state.reload);
  return state;
}

export function GeneralCard() {
  const { settings, updateSettings } = useApp();
  return (
    <Card title={t("General")}>
      <div className="flex flex-col gap-6 p-4">
        <Section title={t("Price service")}>
          <Toggle
            checked={settings.quotes_enabled}
            onChange={(v) => void updateSettings({ quotes_enabled: v })}
            label={t("Fetch prices from Yahoo Finance")}
            hint={t("Daily prices by ISIN")}
          />
        </Section>
        <BankAutoToggle />
      </div>
    </Card>
  );
}

function General() {
  const { settings, updateSettings } = useApp();
  return (
    <div className="flex flex-col gap-4">
      <AppearanceCard onLanguage={(language) => void updateSettings({ language })} />
      <GeneralCard />
      <AppLockCard />
      <UpdatesCard checkUpdates={settings.check_updates} onCheckUpdates={(v) => void updateSettings({ check_updates: v })} />
      <SyncCard />
      <WealthfolioCard />
      <McpCard />
    </div>
  );
}

function ImportLogRow({ log }: { log: ImportLogEntry }) {
  const toast = useToast();
  const rollback = async () => {
    try {
      await api.rollbackImport(log.id);
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <li className="flex h-14 shrink-0 items-center gap-3 px-4">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-medium">
          {log.file_name || (log.source === "broker" ? t("Broker CSV") : log.source === "wealthfolio" ? "Wealthfolio" : log.source === "fints" ? t("Bank sync") : t("Bank CSV"))}
        </span>
        <span className="block truncate text-xs text-muted">
          {log.account_name} · {relativeTime(log.created_at)} · {log.source === "wealthfolio" ? t("{n} changes", { n: log.imported }) : t("{n} imported", { n: log.imported })}
          {log.duplicates > 0 && ` · ${t("{n} duplicates", { n: log.duplicates })}`}
        </span>
      </span>
      {log.source !== "wealthfolio" && <DeleteButton size="sm" label={t("Undo import")} onConfirm={rollback} collapse />}
    </li>
  );
}

function Accounts({ slot }: { slot: HTMLElement | null }) {
  const accounts = useData(queries.accounts());
  const imports = useData(queries.imports());
  const toast = useToast();
  const [sheet, setSheet] = useState<AccountTarget>(null);
  const [olderImports, setOlderImports] = useState<ImportLogEntry[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const desktop = useDesktop();
  const importScroller = useRef<HTMLDivElement>(null);
  const importMore = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);
  const pageVersion = useRef(0);
  const list = accounts.data ?? [];
  const importLogs = [...(imports.data?.items ?? []), ...olderImports];
  const hasMoreImports = Boolean(imports.data && importLogs.length < imports.data.total_count);

  useEffect(() => {
    pageVersion.current++;
    setOlderImports([]);
  }, [imports.data]);

  const loadMoreImports = useCallback(async () => {
    if (!hasMoreImports || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const version = pageVersion.current;
    try {
      const page = await api.listImportsPage(IMPORTS_PAGE_SIZE, importLogs.length);
      if (pageVersion.current === version) setOlderImports((logs) => [...logs, ...page.items]);
    } catch (e) {
      if (pageVersion.current === version) toast.error(errorMessage(e));
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hasMoreImports, importLogs.length, toast]);

  const exportCsv = async () => {
    const path = await saveDialog({ defaultPath: `${t("Transactions")}-${isoDate(new Date())}.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (!path) return;
    setExporting(true);
    try {
      const [items, categories] = await Promise.all([allTransactions(), api.listCategories()]);
      await saveCsv(path, transactionsCsv(items, categories));
      toast.success(t("{n} transactions exported", { n: items.length }));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  const clearImportLog = async () => {
    try {
      await api.clearImportLog();
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  useEffect(() => {
    const root = importScroller.current;
    const sentinel = importMore.current;
    if (!desktop || !root || !sentinel || !hasMoreImports || loadingMore || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void loadMoreImports();
    }, { root });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [desktop, hasMoreImports, loadingMore, loadMoreImports]);

  return (
    <div className="flex flex-col gap-4">
      <HeaderAction slot={slot}>
        <div className="flex gap-2 max-sm:flex-col">
          <Button icon={<Download className="size-3.5" />} className="w-full sm:w-auto" loading={exporting} onClick={() => void exportCsv()}>
            {t("Export CSV")}
          </Button>
          <Button variant="primary" icon={<Plus className="size-3.5" />} className="w-full sm:w-auto" onClick={() => setSheet({ kind: "checking" })}>
            {t("Add account")}
          </Button>
        </div>
      </HeaderAction>
      <Card>
        {list.length === 0 ? (
          <Empty title={t("No accounts yet")} />
        ) : (
          <ul className="divide-y divide-line">
            {list.map((a: Account) => (
              <li key={a.id}>
                <button type="button" onClick={() => setSheet(a)} className="group flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-subtle">
                  <CategoryDot color={a.color} className="size-2.5" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-body font-medium">
                      {a.name}
                      {a.archived && <Badge>{t("Archived")}</Badge>}
                    </span>
                    <span className="block truncate text-xs text-muted">{[ACCOUNT_KINDS[a.kind], a.institution].filter(Boolean).join(" · ")}</span>
                  </span>
                  <Amount cents={a.balance_cents} currency={a.currency} signed={false} className="text-right text-body" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card
        title={t("Import log")}
        actions={Boolean(imports.data?.total_count) && (
          <DeleteButton size="sm" label={t("Clear")} onConfirm={clearImportLog} variant="ghost" icon={null} />
        )}
      >
        {imports.data === null ? null : importLogs.length ? (
          <>
            <div ref={importScroller} className="md:max-h-[17.5rem] md:overflow-y-auto md:overscroll-contain">
              <ul className="divide-y divide-line">
                {importLogs.map((log) => (
                  <ImportLogRow key={log.id} log={log} />
                ))}
              </ul>
              <div ref={importMore} className="hidden h-px md:block" />
            </div>
            {hasMoreImports && !desktop && (
              <div className="flex justify-center border-t border-line p-4">
                <Button onClick={() => void loadMoreImports()} loading={loadingMore} className="w-full sm:w-auto">
                  {t("Show more ({n} left)", { n: imports.data!.total_count - importLogs.length })}
                </Button>
              </div>
            )}
            {loadingMore && desktop && (
              <span role="status" className="block border-t border-line py-2 text-center text-xs text-muted">
                {t("Loading…")}
              </span>
            )}
          </>
        ) : (
          <Empty title={t("No imports yet")} />
        )}
      </Card>
      <AccountSheet target={sheet} onClose={() => setSheet(null)} />
    </div>
  );
}

function CategoryDialog({ target, categories, onClose }: { target: CategoryInput | null; categories: Category[]; onClose: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<CategoryInput | null>(target);
  useEffect(() => setForm(target), [target]);
  if (!form) return null;
  const parents = categories.filter((c) => !c.parent_id && c.id !== form.id && c.kind === form.kind);
  const save = async () => {
    try {
      await api.saveCategory(form);
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Dialog
      open={target !== null}
      onClose={onClose}
      title={form.id ? t("Edit category") : t("New category")}
      footer={
        <>
          {form.id && (
            <div className="mr-auto">
              <DeleteButton
                onConfirm={async () => {
                  await api.deleteCategory(form.id!);
                  dataChanged();
                  onClose();
                }}
              />
            </div>
          )}
          <Button onClick={onClose} className="max-md:hidden">{t("Cancel")}</Button>
          <Button variant="primary" onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <Field label={t("Name")}>
        <Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </Field>
      <Field label={t("Type")}>
        <PickSelect
          options={[
            { value: "expense", label: t("Expense") },
            { value: "income", label: t("Income") },
            { value: "transfer", label: t("Transfer") },
          ]}
          value={form.kind}
          onChange={(v) => setForm({ ...form, kind: v as CategoryKind, parent_id: null })}
        />
      </Field>
      <Field label={t("Parent category")}>
        <PickSelect
          value={form.parent_id ?? ""}
          onChange={(v) => setForm({ ...form, parent_id: v || null })}
          options={[
            { value: "", label: t("None (main category)") },
            ...parents.map((c) => ({
              value: c.id,
              label: categoryName(c),
              color: c.color,
            })),
          ]}
        />
      </Field>
      <Field label={t("Color")}>
        <ColorPicker value={form.color} onChange={(c) => setForm({ ...form, color: c })} />
      </Field>
    </Dialog>
  );
}

function Categories({ slot }: { slot: HTMLElement | null }) {
  const categories = useData(queries.categories());
  const [edit, setEdit] = useState<CategoryInput | null>(null);
  const list = categories.data ?? [];
  const sections: { kind: CategoryKind; title: string }[] = [
    { kind: "expense", title: t("Expenses") },
    { kind: "income", title: t("Income") },
    { kind: "transfer", title: t("Transfers") },
  ];
  return (
    <div className="flex flex-col gap-4">
      <HeaderAction slot={slot}>
        <Button
          variant="primary"
          icon={<Plus className="size-3.5" />}
          className="w-full sm:w-auto"
          onClick={() =>
            setEdit({
              name: "",
              kind: "expense",
              parent_id: null,
              color: DEFAULT_COLOR,
            })
          }
        >
          {t("New category")}
        </Button>
      </HeaderAction>
      {sections.map((s) => (
        <Card key={s.kind} title={s.title}>
          <ul className="divide-y divide-line">
            {list
              .filter((c) => c.kind === s.kind)
              .map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() =>
                      setEdit({
                        id: c.id,
                        name: categoryName(c),
                        kind: c.kind,
                        parent_id: c.parent_id,
                        color: c.color,
                      })
                    }
                    className="group flex w-full items-center gap-3 py-2 pr-4 text-left text-body hover:bg-subtle"
                    style={{ paddingLeft: c.parent_id ? 40 : 16 }}
                  >
                    <CategoryDot color={c.color} className="size-2.5" />
                    <span className={c.parent_id ? "flex-1" : "flex-1 font-medium"}>{categoryName(c)}</span>
                    {c.transaction_count > 0 && <span className="tabular text-right text-xs text-muted">{c.transaction_count}</span>}
                  </button>
                </li>
              ))}
          </ul>
        </Card>
      ))}
      <CategoryDialog target={edit} categories={list} onClose={() => setEdit(null)} />
    </div>
  );
}

function emptyRule(): RuleInput {
  return {
    name: "",
    enabled: true,
    match_counterparty: null,
    match_purpose: null,
    match_iban: null,
    match_account_id: null,
    direction: "out",
    min_cents: null,
    max_cents: null,
    set_name: null,
    set_category_id: null,
  };
}

function RuleDialog({ target, categories, accounts, onClose }: { target: RuleInput | null; categories: Category[]; accounts: Account[]; onClose: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<RuleInput | null>(target);
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [matches, setMatches] = useState<number | null>(null);
  useEffect(() => {
    setForm(target);
    setMin(target?.min_cents ? centsToInput(target.min_cents) : "");
    setMax(target?.max_cents ? centsToInput(target.max_cents) : "");
  }, [target]);
  const full = form
    ? {
        ...form,
        name: form.name || form.match_counterparty || form.match_purpose || t("Rule"),
        min_cents: parseMoney(min),
        max_cents: parseMoney(max),
      }
    : null;
  useEffect(() => {
    if (!full) return;
    const id = setTimeout(() => {
      api
        .previewRule(full)
        .then(setMatches)
        .catch(() => setMatches(null));
    }, 300);
    return () => clearTimeout(id);
  }, [JSON.stringify(full)]);
  if (!form || !full) return null;
  const set = <K extends keyof RuleInput>(key: K, value: RuleInput[K]) => setForm({ ...form, [key]: value });
  const save = async () => {
    try {
      await api.saveRule(full);
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Dialog
      open={target !== null}
      onClose={onClose}
      wide
      title={form.id ? t("Edit rule") : t("New rule")}
      footer={
        <>
          {form.id && (
            <div className="mr-auto">
              <DeleteButton
                onConfirm={async () => {
                  await api.deleteRule(form.id!);
                  dataChanged();
                  onClose();
                }}
              />
            </div>
          )}
          <Button onClick={onClose} className="max-md:hidden">{t("Cancel")}</Button>
          <Button variant="primary" onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <Field label={t("Name")}>
        <Input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder={full.name} />
      </Field>
      <Section title={t("When")} framed>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t("Recipient contains")}>
            <Input value={form.match_counterparty ?? ""} onChange={(e) => set("match_counterparty", e.target.value || null)} />
          </Field>
          <Field label={t("Purpose contains")}>
            <Input value={form.match_purpose ?? ""} onChange={(e) => set("match_purpose", e.target.value || null)} />
          </Field>
          <Field label="IBAN">
            <IbanInput value={form.match_iban ?? ""} onChange={(v) => set("match_iban", v || null)} />
          </Field>
          <Field label={t("Account")}>
            <PickSelect
              value={form.match_account_id ?? ""}
              onChange={(v) => set("match_account_id", v || null)}
              options={[
                { value: "", label: t("All accounts") },
                ...accounts.map((a) => ({
                  value: a.id,
                  label: a.name,
                  color: a.color,
                })),
              ]}
            />
          </Field>
          <Field label={t("Direction")}>
            <PickSelect
              options={[
                { value: "any", label: t("All") },
                { value: "in", label: t("In") },
                { value: "out", label: t("Out") },
              ]}
              value={form.direction}
              onChange={(v) => set("direction", v as typeof form.direction)}
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t("Min. amount")}>
              <Input inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} />
            </Field>
            <Field label={t("Max. amount")}>
              <Input inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} />
            </Field>
          </div>
        </div>
      </Section>
      <Section title={t("Then")} framed>
        <div className="grid grid-cols-1 gap-3">
          <Field label={t("Set name")}>
            <Input value={form.set_name ?? ""} onChange={(e) => set("set_name", e.target.value || null)} placeholder={t("Keep")} />
          </Field>
          <Field label={t("Set category")}>
            <PickSelect value={form.set_category_id ?? ""} onChange={(v) => set("set_category_id", v || null)} options={categoryOptions(categories, undefined, t("Keep"))} />
          </Field>
        </div>
      </Section>
      <div className="flex items-center justify-between gap-3">
        <Toggle checked={form.enabled} onChange={(v) => set("enabled", v)} label={t("Active")} />
        {matches !== null && <span className="text-xs text-muted">{t("Matches {n} existing transactions", { n: matches })}</span>}
      </div>
    </Dialog>
  );
}

function Rules() {
  const toast = useToast();
  const rules = useData(queries.rules());
  const categories = useData(queries.categories());
  const accounts = useData(queries.accounts());
  const [edit, setEdit] = useState<RuleInput | null>(null);
  const [query, setQuery] = useState("");
  const all = rules.data ?? [];
  const needle = query.trim().toLowerCase();
  const list = all.filter((r) => !needle || [r.name, r.match_counterparty, r.match_purpose, r.set_name].some((v) => v?.toLowerCase().includes(needle)));
  const cats = new Map((categories.data ?? []).map((c) => [c.id, c]));
  const applyAll = async () => {
    try {
      const n = await api.applyRules();
      toast.success(n === 1 ? t("1 transaction updated") : t("{n} transactions updated", { n }));
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const describe = (r: Rule) =>
    [
      r.match_counterparty && t('recipient contains "{text}"', { text: r.match_counterparty }),
      r.match_purpose && t('purpose contains "{text}"', { text: r.match_purpose }),
      r.match_iban && `IBAN ${iban(r.match_iban)}`,
      r.min_cents !== null && `≥ ${money(r.min_cents)}`,
      r.max_cents !== null && `≤ ${money(r.max_cents)}`,
    ]
      .filter(Boolean)
      .join(", ");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search…")} className="flex-1 max-sm:hidden" />
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button className="shrink-0" icon={<Wand2 className="size-3.5" />} onClick={applyAll} disabled={!all.length}>
            {t("Apply to all")}
          </Button>
          <Button variant="primary" className="shrink-0" icon={<Plus className="size-3.5" />} onClick={() => setEdit(emptyRule())}>
            {t("New rule")}
          </Button>
        </div>
      </div>
      <Card>
        {all.length > 0 && (
          <label className="flex h-12 items-center gap-3 border-b border-line px-4 focus-within:bg-subtle sm:hidden">
            <Search className="size-4 shrink-0 text-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Search…")}
              aria-label={t("Search")}
              enterKeyHint="search"
              className="min-w-0 flex-1 bg-transparent text-body text-fg outline-none placeholder:text-muted"
            />
          </label>
        )}
        {all.length === 0 ? (
          <Empty title={t("No rules yet")} text={t("Create one here, or sort new bookings in the review after an import.")} />
        ) : list.length === 0 ? (
          <Empty title={t("No results")} />
        ) : (
          <ul className="divide-y divide-line border-b border-line last:border-0">
            {list.map((r) => {
              const cat = r.set_category_id ? cats.get(r.set_category_id) : undefined;
              const info = [describe(r), r.set_name && t('name "{name}"', { name: r.set_name })].filter(Boolean);
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setEdit(r)}
                    className="group flex w-full items-center gap-3 px-4 py-2.5 text-left text-body hover:bg-subtle touch:py-3.5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-2 font-medium">
                        <span className="truncate">{r.name}</span>
                        <span className="shrink-0 font-normal text-muted">({r.matches})</span>
                        {!r.enabled && <Badge>{t("Off")}</Badge>}
                      </span>
                      <span className="block truncate text-xs text-muted">{info.join(" · ")}</span>
                    </span>
                    <span className="flex flex-wrap justify-end gap-1">
                      {cat && (
                        <Badge>
                          <CategoryDot color={cat.color} />
                          {categoryName(cat)}
                        </Badge>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <RuleDialog target={edit} categories={categories.data ?? []} accounts={accounts.data ?? []} onClose={() => setEdit(null)} />
    </div>
  );
}

export default function SettingsPage() {
  const { params } = useApp();
  const [tab, setTab] = useState<Tab>((params.tab as Tab) ?? "general");
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("Settings")} subtitle={t("Accounts, categories and rules.")} />
      <div className="overflow-x-auto">
        <Tabs
          items={[
            { value: "general", label: t("General") },
            { value: "accounts", label: t("Accounts") },
            { value: "categories", label: t("Categories") },
            { value: "rules", label: t("Rules") },
          ]}
          value={tab}
          onChange={setTab}
          actions={<div ref={setSlot} className="contents" />}
        />
      </div>
      {tab === "general" && <General />}
      {tab === "accounts" && <Accounts slot={slot} />}
      {tab === "categories" && <Categories slot={slot} />}
      {tab === "rules" && <Rules />}
    </div>
  );
}
