import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Plus, Wand2 } from "lucide-react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { errorMessage, centsToInput, isoDate, money, parseMoney, relativeTime, useQuery, type Query, useDesktop, t, dataChanged, useDataChanged, DeleteButton, DeleteIcon, SyncCard, AppearanceCard, AppLockCard, McpCard, UpdatesCard, Amount, Badge, Button, Card, CardSearch, CategoryDot, Dialog, Empty, Field, Input, PageHeader, PickSelect, Section, Tabs, Toggle, useToast, Meta, ColorPicker } from "@mid/ui";
import { allTransactions, saveCsv, transactionsCsv } from "../lib/export";
import { iban } from "../lib/iban";
import { IbanInput } from "../components/IbanInput";
import { api, type Account, type AccountKind, type Category, type CategoryInput, type CategoryKind, type ImportLogEntry, type Rule, type RuleInput } from "../lib/api";
import { IMPORTS_PAGE_SIZE, queries } from "../lib/queries";
import { COLORS, ACCOUNT_KINDS, categoryName, categoryOptions, DEFAULT_COLOR, KIND_ORDER } from "../lib/labels";
import { useApp } from "../lib/nav";
import { AccountSheet, type AccountTarget } from "../components/AccountSheet";
import { BankAutoToggle } from "../components/BankSync";
import { WealthfolioCard } from "../components/Wealthfolio";
import { PaypalCard } from "../components/PayPal";
import { MoneyInput } from "../components/MoneyInput";

type Tab = "general" | "accounts" | "categories" | "rules";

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
      <PaypalCard />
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
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-body font-medium">
          {log.file_name || (log.source === "broker" ? t("Broker CSV") : log.source === "wealthfolio" ? "Wealthfolio" : log.source === "paypal" ? t("PayPal mail") : log.source === "fints" ? t("Bank sync") : t("Bank CSV"))}
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-xs text-muted">{log.account_name}</span>
          <Badge className="shrink-0">{log.source === "wealthfolio" ? t("{n} changes", { n: log.imported }) : t("{n} imported", { n: log.imported })}</Badge>
          {log.duplicates > 0 && <Badge className="shrink-0">{t("{n} duplicates", { n: log.duplicates })}</Badge>}
        </span>
      </span>
      <span className="shrink-0 text-xs text-muted">{relativeTime(log.created_at)}</span>
      {log.source !== "wealthfolio" && <DeleteIcon label={t("Undo import")} onConfirm={rollback} />}
    </li>
  );
}

export function byKind(accounts: Account[]): { kind: AccountKind; accounts: Account[] }[] {
  return KIND_ORDER.map((kind) => ({ kind, accounts: accounts.filter((a) => a.kind === kind) })).filter((g) => g.accounts.length > 0);
}

function Accounts() {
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
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = list.filter((a) => !needle || [a.name, a.institution, ACCOUNT_KINDS[a.kind], a.iban].some((v) => v?.toLowerCase().includes(needle)));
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
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {list.length > 0 && <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search…")} className="flex-1 max-sm:hidden" />}
        <div className="flex gap-2 sm:ml-auto">
          <Button icon={<Download className="size-3.5" />} className="max-sm:flex-1" loading={exporting} onClick={() => void exportCsv()}>
            <span className="sm:hidden">{t("Export")}</span>
            <span className="max-sm:hidden">{t("Export CSV")}</span>
          </Button>
          <Button variant="primary" icon={<Plus className="size-3.5" />} className="max-sm:flex-1" onClick={() => setSheet({ kind: "checking" })}>
            {t("Add account")}
          </Button>
        </div>
      </div>
      <Card>
        {list.length > 0 && <CardSearch value={query} onChange={setQuery} className="sm:hidden" />}
        {list.length === 0 ? (
          <Empty title={t("No accounts yet")} />
        ) : shown.length === 0 ? (
          <Empty title={t("No results")} />
        ) : (
          <div className="divide-y divide-line">
            {byKind(shown).map((g) => (
              <section key={g.kind} aria-label={ACCOUNT_KINDS[g.kind]}>
                <h3 className="px-4 pt-3 pb-1 text-xs text-muted">{ACCOUNT_KINDS[g.kind]}</h3>
                <ul className="divide-y divide-line">
                  {g.accounts.map((a) => (
                    <li key={a.id}>
                      <button type="button" onClick={() => setSheet(a)} className="group flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-subtle">
                        <CategoryDot color={a.color} className="size-2.5" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2 text-body font-medium">
                            {a.name}
                            {a.archived && <Badge>{t("Archived")}</Badge>}
                          </span>
                          <Meta className="text-xs text-muted" parts={[a.institution]} />
                        </span>
                        <Amount cents={a.balance_cents} currency={a.currency} signed={false} className="text-right text-body" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Card>
      <Card
        title={t("Import log")}
        actions={Boolean(imports.data?.total_count) && (
          <DeleteButton size="sm" label={t("Clear")} onConfirm={clearImportLog} variant="ghost" icon={null} className="touch:h-8! touch:px-3!" />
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
        <ColorPicker colors={COLORS} value={form.color} onChange={(c) => setForm({ ...form, color: c })} />
      </Field>
    </Dialog>
  );
}

function Categories() {
  const categories = useData(queries.categories());
  const [edit, setEdit] = useState<CategoryInput | null>(null);
  const [query, setQuery] = useState("");
  const list = categories.data ?? [];
  const needle = query.trim().toLowerCase();
  const hit = (c: Category) => categoryName(c).toLowerCase().includes(needle);
  const byId = new Map(list.map((c) => [c.id, c]));
  const shown = list.filter((c) => {
    if (!needle || hit(c)) return true;
    const parent = c.parent_id ? byId.get(c.parent_id) : undefined;
    return (parent && hit(parent)) || list.some((child) => child.parent_id === c.id && hit(child));
  });
  const search = list.length > 0 && <CardSearch value={query} onChange={setQuery} className="sm:hidden" />;
  const sections: { kind: CategoryKind; title: string }[] = [
    { kind: "expense", title: t("Expenses") },
    { kind: "income", title: t("Income") },
    { kind: "transfer", title: t("Transfers") },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {list.length > 0 && <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search…")} className="flex-1 max-sm:hidden" />}
        <Button
          variant="primary"
          icon={<Plus className="size-3.5" />}
          className="shrink-0 max-sm:w-full sm:ml-auto"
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
      </div>
      <Card className="overflow-hidden">
        {search}
        {needle && shown.length === 0 ? (
          <Empty title={t("No results")} />
        ) : (
          <div className="divide-y divide-line">
            {sections
              .filter((s) => shown.some((c) => c.kind === s.kind))
              .map((s) => (
                <section key={s.kind}>
                  <h2 className="border-b border-line bg-subtle px-4 py-1.5 text-xs font-medium text-muted touch:py-2">{s.title}</h2>
                  <ul className="divide-y divide-line">
                    {shown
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
                </section>
              ))}
          </div>
        )}
      </Card>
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
              <MoneyInput value={min} onChange={setMin} />
            </Field>
            <Field label={t("Max. amount")}>
              <MoneyInput value={max} onChange={setMax} />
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

export function byAction(rules: Rule[]): Rule[] {
  const rank = (r: Rule) => (r.set_category_id && r.set_name ? 0 : r.set_category_id ? 1 : r.set_name ? 2 : 3);
  return [...rules].sort((x, y) => rank(x) - rank(y));
}

function Rules() {
  const toast = useToast();
  const { params } = useApp();
  const rules = useData(queries.rules());
  const categories = useData(queries.categories());
  const accounts = useData(queries.accounts());
  const [edit, setEdit] = useState<RuleInput | null>(null);
  const [query, setQuery] = useState("");
  const all = rules.data ?? [];
  const opened = useRef<string | null>(null);
  useEffect(() => {
    const wanted = params.rule;
    if (!wanted || opened.current === wanted || !rules.data) return;
    opened.current = wanted;
    const rule = rules.data.find((r) => r.id === wanted);
    if (rule) setEdit(rule);
  }, [params.rule, rules.data]);
  const needle = query.trim().toLowerCase();
  const list = byAction(all).filter((r) => !needle || [r.name, r.match_counterparty, r.match_purpose, r.set_name].some((v) => v?.toLowerCase().includes(needle)));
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
        {all.length > 0 && <CardSearch value={query} onChange={setQuery} className="sm:hidden" />}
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
                      <Meta className="text-xs text-muted" parts={info} />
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
        />
      </div>
      {tab === "general" && <General />}
      {tab === "accounts" && <Accounts />}
      {tab === "categories" && <Categories />}
      {tab === "rules" && <Rules />}
    </div>
  );
}
