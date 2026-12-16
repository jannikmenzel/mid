import { useEffect, useState, type ReactNode } from "react";
import { FolderOpen, RotateCcw, Trash2 } from "lucide-react";
import { errorMessage, centsToInput, dataChanged, money, parseMoney, useAsync, useDataChanged, useQuery, AppearanceCard, Button, Card, CardBody, CurrencySelect, DateInput, Dialog, Field, Input, PageHeader, PercentInput, Select, Tabs, Textarea, Toggle, useToast, t, IS_MAC, SyncCard, AppLockCard, McpCard, UpdatesCard } from "@mid/ui";
import { api, type Limits, type Retention, type Settings, type TaxOverrides, type TaxParamKey } from "../lib/api";
import { useApp } from "../lib/nav";
import { queries } from "../lib/queries";
import LatexTemplates from "../components/LatexTemplates";
import { CountrySelect, DaysInput, PlaceInput } from "../components/fields";

type Tab = "general" | "company" | "invoices" | "latex" | "limits" | "data";


function useSettingsForm() {
  const { settings, updateSettings } = useApp();
  const toast = useToast();
  const [form, setForm] = useState<Settings>(settings);
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm(settings), [settings]);
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setForm((f) => ({ ...f, [key]: value }));
  const setMany = (patch: Partial<Settings>) => setForm((f) => ({ ...f, ...patch }));
  const text = (key: keyof Settings) => ({
    value: String(form[key] ?? ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(key, e.target.value as never),
  });
  const save = async () => {
    setBusy(true);
    if (await updateSettings(form)) toast.success(t("Settings saved"));
    setBusy(false);
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(settings);
  return { form, set, setMany, text, save, busy, dirty, settings };
}

function SaveBar({ onSave, busy, dirty, note }: { onSave: () => void; busy: boolean; dirty: boolean; note?: ReactNode }) {
  return (
    <div className="flex items-center justify-end gap-3 border-t border-line px-4 py-3">
      {note && <span className="mr-auto text-xs text-muted">{note}</span>}
      <Button variant="primary" onClick={onSave} loading={busy} disabled={!dirty}>
        {t("Save")}
      </Button>
    </div>
  );
}

function GeneralTab() {
  const { settings, updateSettings } = useApp();
  return (
    <div className="flex flex-col gap-4">
      <AppearanceCard onLanguage={(language) => void updateSettings({ language })} />
      {IS_MAC && (
        <Card title={t("Menu bar")}>
          <CardBody>
            <Toggle
              checked={settings.menu_bar_icon}
              onChange={(v) => updateSettings({ menu_bar_icon: v })}
              label={t("Show icon in the menu bar")}
              hint={t("Start and stop time tracking for a project right from the menu bar")}
            />
            <Toggle
              checked={settings.menu_bar_show_time}
              onChange={(v) => updateSettings({ menu_bar_show_time: v })}
              label={t("Show running time next to the icon")}
              hint={t("Shows how long the current timer has been running")}
            />
            <Toggle
              checked={settings.menu_bar_keep_running}
              onChange={(v) => updateSettings({ menu_bar_keep_running: v })}
              label={t("Keep running when the window is closed")}
              hint={t("Closing the window only hides it. Quit with ⌘Q or from the menu bar.")}
            />
          </CardBody>
        </Card>
      )}
      <AppLockCard />
      <AutostartCard menuBar={IS_MAC && settings.menu_bar_icon} />
      <UpdatesCard checkUpdates={settings.check_updates} onCheckUpdates={(v) => updateSettings({ check_updates: v })} />
      <McpCard options={[{ key: "private", label: t("Protect customer data"), hint: t("Customer names, addresses and contact details stay hidden.") }]} />
    </div>
  );
}

function AutostartCard({ menuBar }: { menuBar: boolean }) {
  const toast = useToast();
  const enabled = useAsync(() => api.autostartEnabled(), []);
  const toggle = async (next: boolean) => {
    try {
      enabled.setData(await api.setAutostart(next));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Card title={t("System start")}>
      <CardBody>
        <Toggle
          checked={enabled.data ?? false}
          onChange={toggle}
          label={t("Open Midnight at login")}
          hint={menuBar ? t("Starts quietly in the menu bar without opening the window") : t("Opens the window when you log in")}
        />
      </CardBody>
    </Card>
  );
}

function CompanyTab() {
  const { form, set, setMany, text, save, busy, dirty, settings } = useSettingsForm();
  const settingsKey = `${settings.company_zip} ${settings.company_city}`;
  return (
    <Card title={t("Company details")}>
      <div className="grid gap-4 p-4 md:grid-cols-2">
        <Field label={t("Company name")}>
          <Input {...text("company_name")} />
        </Field>
        <Field label={t("Owner")}>
          <Input {...text("company_owner")} />
        </Field>
        <Field label={t("Street and number")}>
          <Input {...text("company_address_line1")} />
        </Field>
        <Field label={t("Address line 2")}>
          <Input {...text("company_address_line2")} placeholder={t("optional")} />
        </Field>
        <Field label={t("Postcode and town")}>
          <PlaceInput
            key={settingsKey}
            zip={form.company_zip}
            city={form.company_city}
            onChange={(p) => setMany({ company_zip: p.zip, company_city: p.city, ...(p.country && { company_country: p.country }) })}
          />
        </Field>
        <Field label={t("Country")}>
          <CountrySelect value={form.company_country} onChange={(v) => set("company_country", v)} />
        </Field>
        <Field label={t("Email")}>
          <Input {...text("company_email")} />
        </Field>
        <Field label={t("Phone")}>
          <Input {...text("company_phone")} />
        </Field>
        <Field label={t("Website")}>
          <Input {...text("company_website")} />
        </Field>
        <Field label={t("Tax number")}>
          <Input {...text("company_tax_number")} />
        </Field>
        <Field label={t("VAT ID")}>
          <Input {...text("company_vat_id")} />
        </Field>
        <Field label={t("Bank")}>
          <Input {...text("company_bank_name")} />
        </Field>
        <Field label={t("IBAN (for invoices)")}>
          <Input {...text("company_iban")} />
        </Field>
        <Field label="BIC">
          <Input {...text("company_bic")} />
        </Field>
        <Field label={t("Base currency")}>
          <CurrencySelect value={form.base_currency} onChange={(e) => set("base_currency", e.target.value)} />
        </Field>
        <Field label={t("Maximum hours per week")}>
          <Input
            type="number"
            min={0}
            max={168}
            step={0.5}
            value={form.weekly_hours_limit > 0 ? form.weekly_hours_limit : ""}
            onChange={(e) => set("weekly_hours_limit", Math.min(168, Math.max(0, Number(e.target.value) || 0)))}
          />
        </Field>
        <div className="md:col-span-2">
          <Toggle
            checked={form.small_business}
            onChange={(v) => {
              set("small_business", v);
              if (!v && form.default_vat_rate === 0) set("default_vat_rate", 19);
            }}
            label={t("Small business (§ 19 UStG)")} hint={t("New invoices without VAT and with a notice on the PDF")} />
        </div>
      </div>
      <SaveBar onSave={save} busy={busy} dirty={dirty} />
    </Card>
  );
}

function InvoicesTab() {
  const { form, set, text, save, busy, dirty } = useSettingsForm();
  const year = new Date().getFullYear();
  const preview = `${form.invoice_prefix.replace("{YYYY}", String(year))}${"1".padStart(form.invoice_number_digits, "0")}`;
  return (
    <Card title={t("Invoice defaults")}>
      <div className="grid gap-4 p-4 sm:grid-cols-[1fr_6rem] lg:grid-cols-[minmax(0,1fr)_6rem_8rem_8rem]">
        <Field label={t("Invoice number")} hint={t("{YYYY} becomes the year. Preview: {preview}", { preview })}>
          <Input {...text("invoice_prefix")} />
        </Field>
        <Field label={t("Digits")}>
          <Input type="number" min={1} max={10} value={form.invoice_number_digits} onChange={(e) => set("invoice_number_digits", Number(e.target.value) || 4)} />
        </Field>
        <Field label={t("Sales tax")}>
          <PercentInput value={form.default_vat_rate} onChange={(v) => set("default_vat_rate", Number(v))} />
        </Field>
        <Field label={t("Payment terms")}>
          <DaysInput value={form.default_payment_terms} onChange={(v) => set("default_payment_terms", Number(v))} />
        </Field>
        <Field label={t("Note on invoices")} className="sm:col-span-2 lg:col-span-4">
          <Textarea {...text("invoice_note")} />
        </Field>
      </div>
      <div className="flex flex-col gap-4 border-t border-line p-4">
        <Toggle checked={form.notify_overdue} onChange={(v) => set("notify_overdue", v)} label={t("Report overdue invoices")} hint={t("Shows up under Activity once an invoice is overdue")} />
        <Toggle checked={form.e_invoice} onChange={(v) => set("e_invoice", v)} label={t("E-invoice (ZUGFeRD)")} hint={t("Embeds the invoice data as XML in every PDF")} />
      </div>
      <SaveBar onSave={save} busy={busy} dirty={dirty} />
    </Card>
  );
}

function DataTab() {
  const { reloadSettings } = useApp();
  const toast = useToast();
  const location = useAsync(() => api.dataLocation(), []);
  const [running, setRunning] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <ActionCard
        title={t("Storage location")}
        hint={
          <code className="block truncate font-mono text-2xs" title={location.data ?? undefined} data-selectable>
            {location.data}
          </code>
        }
      >
        <Button className="shrink-0" icon={<FolderOpen className="size-3.5" />} onClick={() => api.revealDataDir().catch((e) => toast.error(errorMessage(e)))}>
          {t("Open data folder")}
        </Button>
      </ActionCard>
      <SyncCard onDownloaded={reloadSettings} />
      <ActionCard title={t("Background jobs")} hint={t("Run every 15 minutes: mark overdue invoices and book recurring expenses.")}>
        <Button
          className="shrink-0"
          loading={running}
          onClick={async () => {
            setRunning(true);
            try {
              const r = await api.runJobs();
              toast.success(
                t("{overdue} overdue, {expenses} recurring expense(s) booked", {
                  overdue: r.overdue.length,
                  expenses: r.expenses_created.length,
                }),
              );
            } catch (e) {
              toast.error(errorMessage(e));
            } finally {
              setRunning(false);
            }
          }}
        >
          {t("Run now")}
        </Button>
      </ActionCard>
      <MidasCard />
      <RetentionCard />
      <ResetCard />
    </div>
  );
}

export function MidasCard() {
  const { settings, updateSettings } = useApp();
  const toast = useToast();
  const status = useQuery(queries.midas());
  useDataChanged(() => status.reload());
  const [syncing, setSyncing] = useState(false);
  const midas = settings.midas;
  const state = status.data?.state;
  const sync = async () => {
    setSyncing(true);
    try {
      const synced = await api.syncMidas();
      dataChanged();
      const n = synced.expenses.length;
      const paid = synced.invoices.length;
      toast.success(n === 1 ? t("1 expense taken over") : t("{n} expenses taken over", { n }));
      if (paid > 0) toast.success(paid === 1 ? t("1 invoice marked as paid") : t("{n} invoices marked as paid", { n: paid }));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSyncing(false);
    }
  };
  return (
    <Card title="Midas">
      <CardBody>
        <Toggle
          checked={midas.enabled}
          onChange={(enabled) => updateSettings({ midas: { since: midas.since || `${new Date().getFullYear()}-01-01`, enabled } })}
          label={t("Take over business expenses and income from Midas")}
          hint={t("Bookings, contracts and accounts marked as business in Midas become expenses here. Payments received there mark open invoices as paid. Checked every 15 minutes.")}
        />
        {midas.enabled && (
          <div className="flex items-end gap-3">
            <Field label={t("Bookings from")} className="flex-1">
              <DateInput value={midas.since} onChange={(since) => updateSettings({ midas: { ...midas, since } })} />
            </Field>
            <Button onClick={sync} loading={syncing} disabled={state !== "found"}>
              {t("Take over now")}
            </Button>
          </div>
        )}
        {midas.enabled && state === "missing" && <p className="text-xs text-warn">{t("Midas was not found on this computer.")}</p>}
        {midas.enabled && state === "outdated" && <p className="text-xs text-warn">{t("Please update Midas first.")}</p>}
        {midas.enabled && state === "found" && status.data && (
          <p className="text-xs text-muted">{t("{n} expenses and {m} payments taken over so far.", { n: status.data.imported, m: status.data.payments })}</p>
        )}
      </CardBody>
    </Card>
  );
}

function YearsInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (raw: string) => Math.min(99, Math.max(1, Math.round(Number(raw)) || value));
  return (
    <Input
      type="number"
      min={1}
      max={99}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        if (e.target.value.trim()) onChange(commit(e.target.value));
      }}
      onBlur={() => setText(String(value))}
    />
  );
}

const count = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("{n}", String(n)));

export function RetentionCard() {
  const { form, set, save, busy, dirty } = useSettingsForm();
  const overview = useQuery(queries.retention());
  useDataChanged(() => overview.reload());
  const r = form.retention;
  const years = (key: keyof Retention) => ({ value: r[key], onChange: (n: number) => set("retention", { ...r, [key]: n }) });
  const o = overview.data;
  const ended = o
    ? [
        o.documents.length > 0 && count(o.documents.length, t("1 document"), t("{n} documents")),
        o.invoices.length > 0 && count(o.invoices.length, t("1 invoice"), t("{n} invoices")),
        o.expenses.length > 0 && count(o.expenses.length, t("1 expense"), t("{n} expenses")),
        o.customers.length > 0 && count(o.customers.length, t("1 customer"), t("{n} customers")),
      ].filter((x): x is string => !!x)
    : [];
  return (
    <Card title={t("Retention periods")}>
      <div className="grid gap-x-6 gap-y-4 p-4 md:grid-cols-3">
          <Field label={t("Receipts")}>
            <YearsInput {...years("receipts_years")} />
          </Field>
          <Field label={t("Records and invoices")}>
            <YearsInput {...years("records_years")} />
          </Field>
          <Field label={t("Contracts and letters")}>
            <YearsInput {...years("letters_years")} />
          </Field>
      </div>
      <SaveBar
        note={o && (ended.length > 0 ? t("Retention has ended for {list}.", { list: ended.join(", ") }) : t("No retention period has ended yet."))}
        onSave={async () => {
          await save();
          dataChanged();
        }}
        busy={busy}
        dirty={dirty}
      />
    </Card>
  );
}

function CentsInput({ cents, onChange, placeholder }: { cents: number | null | undefined; onChange: (cents: number | null) => void; placeholder?: string }) {
  const [text, setText] = useState(centsToInput(cents));
  useEffect(() => setText(centsToInput(cents)), [cents]);
  return (
    <div className="relative">
      <Input
        value={text}
        placeholder={placeholder}
        className="w-full pr-7 tabular-nums text-right"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => onChange(parseMoney(text))}
      />
      <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-muted">€</span>
    </div>
  );
}

const TAX_FIELDS: { key: TaxParamKey; label: string; unit: "money" | "days" }[] = [
  { key: "home_office_per_day", label: t("Home office allowance per day"), unit: "money" },
  { key: "home_office_max_days", label: t("Home office days per year, maximum"), unit: "days" },
  { key: "commute_first_20", label: t("Commuter allowance per km, up to 20 km"), unit: "money" },
  { key: "commute_beyond", label: t("Commuter allowance per km, from 21 km"), unit: "money" },
  { key: "employee_allowance", label: t("Employee lump-sum allowance"), unit: "money" },
  { key: "special_allowance", label: t("Special expenses lump sum"), unit: "money" },
  { key: "trainer_allowance", label: t("Coaching allowance"), unit: "money" },
  { key: "volunteer_allowance", label: t("Volunteer allowance"), unit: "money" },
  { key: "family_insurance_limit", label: t("Family insurance, monthly income limit"), unit: "money" },
  { key: "study_cost_max", label: t("First degree, maximum amount"), unit: "money" },
];

function LimitsTab() {
  const { form, set, save, busy, dirty } = useSettingsForm();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const knownYears = useQuery(queries.taxYears());
  const years = knownYears.data ?? [thisYear];
  useEffect(() => {
    if (years.length > 0 && !years.includes(year)) setYear(years.find((y) => y <= thisYear) ?? years[0]);
  }, [knownYears.data]);
  const defaults = useAsync(() => api.defaultTaxParams(year), [year]);
  const limits = form.limits;
  const setLimit = (patch: Partial<Limits>) => set("limits", { ...limits, ...patch });
  const overrides = form.tax_overrides[year] ?? {};
  const setOverride = (key: TaxParamKey, value: number | null) => {
    const next: TaxOverrides = { ...overrides, [key]: value };
    if (value === null) delete next[key];
    const all: Record<string, TaxOverrides> = { ...form.tax_overrides, [year]: next };
    if (Object.keys(next).length === 0) delete all[year];
    set("tax_overrides", all);
  };
  const changed = Object.keys(overrides).length;

  return (
    <div className="flex flex-col gap-4">
      <Card title={t("VAT and expenses")}>
        <div className="grid gap-x-6 gap-y-4 p-4 md:grid-cols-2">
          <Field label={t("Small business limit, previous year")}>
            <CentsInput cents={limits.small_business_cents} onChange={(c) => setLimit({ small_business_cents: c ?? 0 })} />
          </Field>
          <Field label={t("Small business limit, current year")}>
            <CentsInput cents={limits.small_business_upper_cents} onChange={(c) => setLimit({ small_business_upper_cents: c ?? 0 })} />
          </Field>
          <Field label={t("Low-value asset limit (GWG), gross")}>
            <CentsInput cents={limits.gwg_gross_cents} onChange={(c) => setLimit({ gwg_gross_cents: c ?? 0 })} />
          </Field>
          <Field label={t("Business meals, deductible share")}>
            <PercentInput
              value={limits.meals_deductible_percent}
              onChange={(v) => setLimit({ meals_deductible_percent: Math.min(100, Math.max(0, Math.round(Number(v) || 0))) })}
            />
          </Field>
        </div>
        <SaveBar onSave={save} busy={busy} dirty={dirty} />
      </Card>

      <Card
        title={t("Tax allowances")}
        actions={
          <Select value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-7 w-24" aria-label={t("Year")}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
        }
      >
        {changed > 0 && (
          <div className="flex justify-end px-4 pt-4">
            <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3" />} onClick={() => set("tax_overrides", Object.fromEntries(Object.entries(form.tax_overrides).filter(([y]) => Number(y) !== year)))}>
              {t("Defaults")}
            </Button>
          </div>
        )}
        <div className="grid gap-x-6 gap-y-4 p-4 md:grid-cols-2">
          {TAX_FIELDS.map(({ key, label, unit }) => {
            const fallback = defaults.data?.[key];
            const value = overrides[key];
            const hint = fallback === undefined ? undefined : t("Default: {value}", { value: unit === "days" ? t("{n} days", { n: fallback }) : money(fallback) });
            return (
              <Field key={key} label={label} hint={hint}>
                {unit === "days" ? (
                  <Input
                    type="number"
                    min={0}
                    value={value ?? ""}
                    placeholder={fallback === undefined ? "" : String(fallback)}
                    className="w-full tabular-nums text-right"
                    onChange={(e) => setOverride(key, e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value) || 0)))}
                  />
                ) : (
                  <CentsInput cents={value} placeholder={fallback === undefined ? "" : centsToInput(fallback)} onChange={(c) => setOverride(key, c)} />
                )}
              </Field>
            );
          })}
        </div>
        <SaveBar onSave={save} busy={busy} dirty={dirty} />
      </Card>
    </div>
  );
}

const RESET_WORD = t("RESET");

function ResetCard() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => {
    setOpen(false);
    setConfirm("");
  };
  const reset = async () => {
    setBusy(true);
    try {
      await api.resetAllData();
      try {
        localStorage.clear();
      } catch {
      }
      window.location.reload();
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <>
      <ActionCard title={t("Reset all data")} hint={t("Deletes all data and settings irreversibly.")}>
        <Button variant="danger" icon={<Trash2 className="size-3.5" />} className="shrink-0" onClick={() => setOpen(true)}>
          {t("Reset")}
        </Button>
      </ActionCard>
      <Dialog
        open={open}
        onClose={close}
        title={t("Reset all data?")}
        footer={
          <>
            <Button onClick={close}>{t("Cancel")}</Button>
            <Button variant="danger" loading={busy} disabled={confirm !== RESET_WORD} onClick={reset}>
              {t("Delete permanently")}
            </Button>
          </>
        }
      >
        <p className="text-body">{t("All data in this app will be deleted. If you want to keep it, back up the data folder first.")}</p>
        <Field label={t("Type \"{word}\" to confirm", { word: RESET_WORD })}>
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoFocus />
        </Field>
      </Dialog>
    </>
  );
}

export default function SettingsPage() {
  const { params } = useApp();
  const [tab, setTab] = useState<Tab>((params.tab as Tab) ?? "general");
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("Settings")} subtitle={t("General settings, company details, invoice defaults, PDF templates and tax limits.")} />
      <Tabs
        items={[
          { value: "general", label: t("General") },
          { value: "company", label: t("Company") },
          { value: "invoices", label: t("Invoices") },
          { value: "latex", label: "LaTeX" },
          { value: "limits", label: t("Limits & allowances") },
          { value: "data", label: t("Data") },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "general" && <GeneralTab />}
      {tab === "company" && <CompanyTab />}
      {tab === "invoices" && <InvoicesTab />}
      {tab === "latex" && <LatexTemplates />}
      {tab === "limits" && <LimitsTab />}
      {tab === "data" && <DataTab />}
    </div>
  );
}

function ActionCard({ title, hint, children }: { title: string; hint: ReactNode; children: ReactNode }) {
  return (
    <Card className="flex items-center gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-body font-medium">{title}</h2>
        <div className="text-xs text-muted">{hint}</div>
      </div>
      {children}
    </Card>
  );
}
