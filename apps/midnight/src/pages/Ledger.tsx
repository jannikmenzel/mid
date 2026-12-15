import { useEffect, useMemo, useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { CircleAlert, Download, ExternalLink, FileText, Paperclip, Pause, Play, Plus, Receipt as ReceiptIcon, Repeat, Shapes, Tags, Upload, X } from "lucide-react";
import { errorMessage, addDays, centsToInput, date, money, parseMoney, todayIso, useQuery, dataChanged, useDataChanged, useDebounced, useFileDrop, ActionMenu, Amount, AnimatedMoney, Button, Card, CategoryDot, DateInput, DeleteButton, Empty, ErrorNote, Field, IconButton, Input, PageHeader, PercentInput, PickSelect, Select, Sheet, Skeleton, Tabs, Textarea, cx, useToast, type PickOption, t, maskName, FREQUENCIES, frequencyLabel, nextDue, type Frequency, Placeholder, PERIODS, periodRange, type PeriodKey, ListGroup, ListRow, CardSearch } from "@mid/ui";
import { api, type Category, type ExpenseRecurring, type ExpenseRecurringUpdate, type LedgerFilter, type Receipt } from "../lib/api";
import { useApp } from "../lib/nav";
import { queries } from "../lib/queries";
import { Focus, groupBy, monthLabel } from "../components/layout";
import { CategorySelect } from "../components/fields";
import { RetentionValue, retentionTint } from "../components/StatusBadge";
import { MidasNote } from "../components/Midas";

const PAGE = 300;
const RECEIPT_TYPES = [{ name: t("Receipts"), extensions: ["pdf", "png", "jpg", "jpeg", "heic"] }];

interface Draft {
  date: string;
  name: string;
  amount: string;
  category: string;
  deductible: string;
  description: string;
  note: string;
}

function draftError(draft: Draft): string | null {
  const cents = parseMoney(draft.amount);
  if (cents === null || cents <= 0) return t("Please enter an amount greater than 0.");
  const percent = Number(draft.deductible);
  if (draft.deductible.trim() === "" || !Number.isInteger(percent) || percent < 0 || percent > 100) return t("Please enter a deductible share from 0 to 100.");
  return null;
}

function useDraftCategory(setDraft: (f: (d: Draft) => Draft) => void) {
  const { settings } = useApp();
  const suggested = (category: string) => String(category === "meals" ? settings.limits.meals_deductible_percent : 100);
  return (category: string) => setDraft((d) => ({ ...d, category, deductible: d.deductible === suggested(d.category) ? suggested(category) : d.deductible }));
}

const emptyDraft = (): Draft => ({ date: todayIso(), name: "", amount: "", category: "", deductible: "100", description: "", note: "" });

type SheetTarget = { id: string } | { draft: Draft; files: string[] };

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

interface Repeat {
  frequency: Frequency | "";
  interval: string;
  next: string;
  end_type: string;
  end_date: string;
  end_count: string;
}

const noRepeat = (): Repeat => ({ frequency: "", interval: "30", next: "", end_type: "never", end_date: "", end_count: "12" });

const repeatNext = (r: Repeat, from: string) => r.next || (r.frequency && from ? nextDue(r.frequency, from, Number(r.interval)) : "");

function RepeatFields({
  value,
  onChange,
  from,
  optional = true,
  countLabel = t("Number including this one"),
}: {
  value: Repeat;
  onChange: (r: Repeat) => void;
  from: string;
  optional?: boolean;
  countLabel?: string;
}) {
  const set = (patch: Partial<Repeat>) => onChange({ ...value, ...patch });
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label={t("Repeat")}>
        <Select value={value.frequency} onChange={(e) => set({ frequency: e.target.value as Repeat["frequency"], next: "" })}>
          {optional && <option value="">{t("Never")}</option>}
          {Object.entries(FREQUENCIES).map(([f, label]) => (
            <option key={f} value={f}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      {value.frequency === "custom" && (
        <Field label={t("Every how many days?")}>
          <Input type="number" min={1} value={value.interval} onChange={(e) => set({ interval: e.target.value })} />
        </Field>
      )}
      {value.frequency && (
        <>
          <Field label={t("Next booking")}>
            <DateInput value={repeatNext(value, from)} min={from ? addDays(from, 1) : undefined} onChange={(v) => set({ next: v })} />
          </Field>
          <Field label={t("Ends")}>
            <Select value={value.end_type} onChange={(e) => set({ end_type: e.target.value })}>
              <option value="never">{t("Never")}</option>
              <option value="on_date">{t("On a date")}</option>
              <option value="after_count">{t("After a number of expenses")}</option>
            </Select>
          </Field>
          {value.end_type === "on_date" && (
            <Field label={t("Last date")}>
              <DateInput value={value.end_date} onChange={(v) => set({ end_date: v })} />
            </Field>
          )}
          {value.end_type === "after_count" && (
            <Field label={countLabel}>
              <Input type="number" min={1} value={value.end_count} onChange={(e) => set({ end_count: e.target.value })} />
            </Field>
          )}
        </>
      )}
    </div>
  );
}

function ExpenseSheet({
  target,
  categories,
  onClose,
  onShowSeries,
}: {
  target: SheetTarget | null;
  categories: Category[];
  onClose: () => void;
  onShowSeries: () => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [repeat, setRepeat] = useState<Repeat>(noRepeat);
  const [seriesId, setSeriesId] = useState<string | null>(null);
  const [fromMidas, setFromMidas] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const id = target && "id" in target ? target.id : null;

  useEffect(() => {
    setError(null);
    setRepeat(noRepeat());
    setSeriesId(null);
    setFromMidas(false);
    setCreatedId(null);
    if (!target) return;
    if ("id" in target) {
      setPending([]);
      api
        .getExpense(target.id)
        .then((e) => {
          setDraft({ date: e.date, name: e.name, amount: centsToInput(e.amount_cents), category: e.category_slug ?? "", deductible: String(e.deductible_percent), description: e.description ?? "", note: e.note ?? "" });
          setSeriesId(e.expense_recurring_id);
          setFromMidas(e.from_midas);
        })
        .catch((e) => setError(errorMessage(e)));
      api.listReceipts(target.id).then(setReceipts).catch(() => setReceipts([]));
    } else {
      setDraft(target.draft);
      setPending(target.files);
      setReceipts([]);
    }
  }, [target]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const setCategory = useDraftCategory(setDraft);

  const attach = async () => {
    const files = await openDialog({ multiple: true, filters: RECEIPT_TYPES });
    if (!files) return;
    const paths = Array.isArray(files) ? files : [files];
    if (id) {
      await api.addReceipts(id, paths);
      setReceipts(await api.listReceipts(id));
      dataChanged();
    } else {
      setPending((p) => [...p, ...paths]);
    }
  };

  const save = async () => {
    const invalid = draftError(draft);
    if (invalid) return setError(invalid);
    setBusy(true);
    setError(null);
    try {
      const saved = await api.saveExpense({
        id: id ?? createdId ?? undefined,
        date: draft.date,
        name: draft.name,
        amount_cents: parseMoney(draft.amount) ?? 0,
        category_slug: draft.category || null,
        deductible_percent: Number(draft.deductible),
        description: draft.description || null,
        note: draft.note || null,
      });
      setCreatedId(saved.id);
      if (pending.length) {
        await api.addReceipts(saved.id, pending);
        setPending([]);
      }
      if (repeat.frequency && !seriesId) {
        const series = await api.saveExpenseRecurring({
          expense_id: saved.id,
          frequency: repeat.frequency,
          frequency_interval: repeat.frequency === "custom" ? Number(repeat.interval) : null,
          end_type: repeat.end_type,
          end_date: repeat.end_type === "on_date" ? repeat.end_date : null,
          end_count: repeat.end_type === "after_count" ? Number(repeat.end_count) : null,
          next_date: repeat.next || null,
        });
        toast.success(
          series.caught_up > 0 ? t("Recurring expense set up, {n} past date(s) booked", { n: series.caught_up }) : t("Recurring expense set up"),
        );
      } else {
        toast.success(id ? t("Expense saved") : t("Expense recorded"));
      }
      dataChanged();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      dataChanged();
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!id) return;
    try {
      await api.deleteExpense(id);
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const noReceipt = receipts.length === 0 && pending.length === 0;

  return (
    <Sheet
      open={target !== null}
      onClose={onClose}
      title={id ? draft.name || t("Expense") : t("New expense")}
      pinned={fromMidas && <MidasNote>{t("Expense imported from Midas.")}</MidasNote>}
      footer={
        <>
          {id && (
            <div className="mr-auto">
              <DeleteButton onConfirm={remove} />
            </div>
          )}
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" loading={busy} onClick={save} disabled={!draft.name.trim()}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-3 rounded-lg bg-subtle px-3.5 py-3">
          <Field label={t("What for?")}>
            <Input value={draft.name} onChange={(e) => set("name", e.target.value)} autoFocus={!id} disabled={fromMidas} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Paid on")}>
              <DateInput value={draft.date} onChange={(v) => set("date", v)} disabled={fromMidas} />
            </Field>
            <Field label={t("Amount")}>
              <Input value={draft.amount} onChange={(e) => set("amount", e.target.value)} placeholder={centsToInput(0)} className="tabular-nums" disabled={fromMidas} />
            </Field>
          </div>
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <Field label={t("Category")}>
              <CategorySelect categories={categories} value={draft.category} onChange={setCategory} />
            </Field>
            <Field label={t("Deductible")}>
              <PercentInput value={draft.deductible} onChange={(v) => set("deductible", v)} />
            </Field>
          </div>
        </section>
        {seriesId ? (
          <div className="flex items-center gap-2 rounded-md bg-subtle px-3 py-2 text-xs">
            <Repeat className="size-3.5 shrink-0 text-muted" />
            <span className="flex-1">{t("Part of a recurring series.")}</span>
            <Button
              size="sm"
              onClick={() => {
                onClose();
                onShowSeries();
              }}
            >
              {t("Show series")}
            </Button>
          </div>
        ) : (
          !fromMidas && <RepeatFields value={repeat} onChange={setRepeat} from={draft.date} />
        )}
        <Field label={t("Description")}>
          <Input value={draft.description} onChange={(e) => set("description", e.target.value)} />
        </Field>
        <Field label={t("Note")}>
          <Textarea value={draft.note} onChange={(e) => set("note", e.target.value)} />
        </Field>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">{t("Receipts")}</span>
            <Button size="sm" icon={<Paperclip className="size-3" />} onClick={attach}>
              {t("Attach receipt")}
            </Button>
          </div>
          <div className="overflow-hidden rounded-lg border border-line">
            {noReceipt ? (
              <Empty icon={<ReceiptIcon className="size-6" />} title={t("No receipts")} />
            ) : (
              <div className="divide-y divide-line">
                {receipts.map((r) => (
                  <div key={r.id} className="flex items-center gap-2 px-3 py-2">
                    <FileText className="size-3.5 text-muted" />
                    <span className="min-w-0 flex-1 truncate text-body">{r.name}</span>
                    <IconButton label={t("Open")} onClick={() => api.openPath(r.path).catch((e) => toast.error(errorMessage(e)))}>
                      <ExternalLink className="size-3.5" />
                    </IconButton>
                    <IconButton
                      label={t("Remove")}
                      onClick={async () => {
                        await api.deleteReceipt(r.id);
                        setReceipts((xs) => xs.filter((x) => x.id !== r.id));
                        dataChanged();
                      }}
                    >
                      <X className="size-3.5" />
                    </IconButton>
                  </div>
                ))}
                {pending.map((p) => (
                  <div key={p} className="flex items-center gap-2 px-3 py-2">
                    <FileText className="size-3.5 text-muted" />
                    <span className="min-w-0 flex-1 truncate text-body">{fileName(p)}</span>
                    <span className="text-xs text-muted">{t("attached on save")}</span>
                    <IconButton label={t("Remove")} onClick={() => setPending((xs) => xs.filter((x) => x !== p))}>
                      <X className="size-3.5" />
                    </IconButton>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        {error && <ErrorNote message={error} />}
      </div>
    </Sheet>
  );
}

function SeriesSheet({
  series,
  categories,
  onClose,
}: {
  series: ExpenseRecurring | null;
  categories: Category[];
  onClose: () => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [repeat, setRepeat] = useState<Repeat>(noRepeat);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setError(null);
    if (!series) return;
    setDraft({
      date: series.next_scheduled_at,
      name: series.name,
      amount: centsToInput(series.amount_cents),
      category: series.category_slug ?? "",
      deductible: String(series.deductible_percent),
      description: series.description ?? "",
      note: series.note ?? "",
    });
    setRepeat({
      frequency: series.frequency,
      interval: String(series.frequency_interval ?? 30),
      next: series.next_scheduled_at,
      end_type: series.end_type,
      end_date: series.end_date ?? "",
      end_count: String(series.end_count ?? 12),
    });
  }, [series]);

  const from = series?.last_expense_date ?? "";
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const setCategory = useDraftCategory(setDraft);

  const save = async () => {
    if (!series || !repeat.frequency) return;
    const frequency = repeat.frequency;
    const invalid = draftError(draft);
    if (invalid) return setError(invalid);
    setBusy(true);
    setError(null);
    try {
      const input: ExpenseRecurringUpdate = {
        id: series.id,
        name: draft.name,
        description: draft.description || null,
        amount_cents: parseMoney(draft.amount) ?? 0,
        category_slug: draft.category || null,
        deductible_percent: Number(draft.deductible),
        note: draft.note || null,
        frequency,
        frequency_interval: frequency === "custom" ? Number(repeat.interval) : null,
        next_scheduled_at: repeatNext(repeat, from) || series.next_scheduled_at,
        end_type: repeat.end_type,
        end_date: repeat.end_type === "on_date" ? repeat.end_date : null,
        end_count: repeat.end_type === "after_count" ? Number(repeat.end_count) : null,
      };
      const saved = await api.updateExpenseRecurring(input);
      toast.success(saved.caught_up > 0 ? t("Series saved, {n} past date(s) booked", { n: saved.caught_up }) : t("Series saved"));
      dataChanged();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (status: "active" | "paused") => {
    if (!series) return;
    try {
      await api.setExpenseRecurringStatus(series.id, status);
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const remove = async () => {
    if (!series) return;
    try {
      await api.deleteExpenseRecurring(series.id);
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Sheet
      open={series !== null}
      onClose={onClose}
      title={series?.name ?? t("Recurring expense")}
      pinned={series?.from_midas && <MidasNote>{t("Contract imported from Midas.")}</MidasNote>}
      footer={
        <>
          {series && (
            <>
              <DeleteButton onConfirm={remove} />
              {!series.from_midas && (series.status === "active" || series.status === "paused") && (
                <Button
                  variant="ghost"
                  icon={series.status === "active" ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                  onClick={() => setStatus(series.status === "active" ? "paused" : "active")}
                >
                  {series.status === "active" ? t("Pause") : t("Resume")}
                </Button>
              )}
              <span className="mr-auto" />
            </>
          )}
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" loading={busy} onClick={save} disabled={!draft.name.trim()}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-3 rounded-lg bg-subtle px-3.5 py-3">
          <div className="grid grid-cols-[1fr_8rem] gap-3">
            <Field label={t("What for?")}>
              <Input value={draft.name} onChange={(e) => set("name", e.target.value)} disabled={series?.from_midas} />
            </Field>
            <Field label={t("Amount")}>
              <Input value={draft.amount} onChange={(e) => set("amount", e.target.value)} placeholder={centsToInput(0)} className="tabular-nums" disabled={series?.from_midas} />
            </Field>
          </div>
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <Field label={t("Category")}>
              <CategorySelect categories={categories} value={draft.category} onChange={setCategory} />
            </Field>
            <Field label={t("Deductible")}>
              <PercentInput value={draft.deductible} onChange={(v) => set("deductible", v)} />
            </Field>
          </div>
        </section>
        {!series?.from_midas && <RepeatFields value={repeat} onChange={setRepeat} from={from} optional={false} countLabel={t("Number of expenses in total")} />}
        <Field label={t("Description")}>
          <Input value={draft.description} onChange={(e) => set("description", e.target.value)} />
        </Field>
        <Field label={t("Note")}>
          <Textarea value={draft.note} onChange={(e) => set("note", e.target.value)} />
        </Field>
        {series && series.expenses_generated > 0 && (
          <p className="text-xs text-muted">
            {series.end_type === "after_count" && series.end_count
              ? t("{n} of {total} expenses booked so far.", { n: series.expenses_generated, total: series.end_count })
              : t("{n} expenses booked so far.", { n: series.expenses_generated })}{" "}
            {series.last_expense_date && t("Last booked on {date}.", { date: date(series.last_expense_date) })}
          </p>
        )}
        {error && <ErrorNote message={error} />}
      </div>
    </Sheet>
  );
}

const PER_MONTH: Record<Frequency, number> = {
  weekly: 52 / 12,
  biweekly: 26 / 12,
  monthly: 1,
  monthly_last_day: 1,
  quarterly: 1 / 3,
  half_yearly: 1 / 6,
  yearly: 1 / 12,
  custom: 0,
};

const perMonth = (r: ExpenseRecurring) =>
  r.frequency === "custom" ? (r.deductible_cents * 365.25) / 12 / Math.max(1, r.frequency_interval ?? 30) : r.deductible_cents * PER_MONTH[r.frequency];

function RecurringExpenses({ categories }: { categories: Category[] }) {
  const { settings } = useApp();
  const series = useQuery(queries.series());
  useDataChanged(series.reload);
  const [editing, setEditing] = useState<ExpenseRecurring | null>(null);
  const STATUS: Record<ExpenseRecurring["status"], string> = {
    active: t("Active"),
    paused: t("Paused"),
    completed: t("Ended"),
    canceled: t("Ended"),
  };
  const order = [t("Active"), t("Paused"), t("Ended")];
  const sections = groupBy(series.data ?? [], (r) => STATUS[r.status]).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
  return (
    <Card className="overflow-hidden">
      {series.error && (
        <div className="p-4">
          <ErrorNote message={series.error} />
        </div>
      )}
      {!series.data ? (
        <Skeleton rows={3} />
      ) : series.data.length === 0 ? (
        <Empty
          icon={<Repeat className="size-6" />}
          title={t("No recurring expenses")}
          text={t("Choose \"Repeat\" when recording an expense, e.g. for rent, software or insurance. Following expenses are booked automatically.")}
        />
      ) : (
        sections.map(([title, rows]) => (
          <ListGroup
            key={title}
            title={title}
            aside={title === t("Active") ? t("{amount} / month", { amount: money(Math.round(rows.reduce((s, r) => s + perMonth(r), 0)), settings.base_currency) }) : undefined}
          >
            {rows.map((r) => (
              <ListRow
                key={r.id}
                marker={<CategoryDot color={r.category_color} />}
                title={r.name}
                tint={r.from_midas ? "var(--midas)" : undefined}
                meta={[frequencyLabel(r.frequency, r.frequency_interval), r.status === "active" ? t("next {date}", { date: date(r.next_scheduled_at) }) : r.category_name ?? t("Uncategorised")]}
                value={<Amount cents={-r.deductible_cents} currency={r.currency} />}
                onClick={() => setEditing(r)}
              />
            ))}
          </ListGroup>
        ))
      )}
      <SeriesSheet series={editing} categories={categories} onClose={() => setEditing(null)} />
    </Card>
  );
}

type LedgerTab = "all" | "income" | "expense" | "recurring";

const PERIOD_KEY = "ledger-period";

function readPeriod(): PeriodKey {
  try {
    const stored = localStorage.getItem(PERIOD_KEY);
    if (stored && PERIODS.some((p) => p.key === stored)) return stored as PeriodKey;
  } catch {
  }
  return "this_year";
}

export default function Ledger() {
  const { params, go, settings } = useApp();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<LedgerTab>(params.tab === "recurring" ? "recurring" : params.kind === "income" || params.kind === "expense" ? params.kind : "all");
  const [period, setPeriodState] = useState<PeriodKey | "custom">(params.from && params.to ? "custom" : readPeriod);
  const [custom, setCustom] = useState(() => (params.from && params.to ? { from: params.from, to: params.to } : periodRange("this_month")));
  const [category, setCategory] = useState(params.category ?? "");
  const [missing, setMissing] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [target, setTarget] = useState<SheetTarget | null>(null);
  const [queue, setQueue] = useState<string[]>([]);
  const debounced = useDebounced(search);

  const setPeriod = (p: PeriodKey | "custom") => {
    setPeriodState(p);
    if (p === "custom") return;
    try {
      localStorage.setItem(PERIOD_KEY, p);
    } catch {
    }
  };

  const range = period === "custom" ? custom : periodRange(period);
  const kind = tab === "income" || tab === "expense" ? tab : "";
  const filter: LedgerFilter = { kind: missing ? "expense" : kind, category, from: range.from, to: range.to, missing_receipt: missing };
  const page = useQuery(queries.ledger({ ...filter, search: debounced, limit }));
  const summary = useQuery(queries.summary(range.from, range.to));
  const categories = useQuery(queries.categories());
  useDataChanged(() => {
    page.reload();
    summary.reload();
    categories.reload();
  });

  const startFromReceipts = async (paths: string[]) => {
    const [first, ...rest] = paths;
    if (!first) return;
    setQueue(rest);
    const found = await api.extractReceipt(first).catch(() => null);
    setTarget({
      draft: {
        ...emptyDraft(),
        name: found?.name ?? fileName(first).replace(/\.[^.]+$/, ""),
        amount: found?.amount_cents ? centsToInput(found.amount_cents) : "",
        date: found?.date ?? todayIso(),
      },
      files: [first],
    });
  };

  const pickReceipts = async () => {
    const files = await openDialog({ multiple: true, filters: RECEIPT_TYPES });
    if (files) startFromReceipts(Array.isArray(files) ? files : [files]);
  };

  useEffect(() => {
    if (params.open) setTarget({ id: params.open });
    else if (params.new === "1") setTarget({ draft: emptyDraft(), files: [] });
    else if (params.upload === "1") pickReceipts();
  }, []);

  const dragging = useFileDrop(startFromReceipts);

  const closeSheet = () => {
    setTarget(null);
    if (queue.length) startFromReceipts(queue);
  };

  const exportCsv = async () => {
    const path = await saveDialog({ defaultPath: `${t("income-expenses")}-${todayIso()}.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (!path) return;
    try {
      const n = await api.exportLedger({ ...filter, search: debounced }, path);
      toast.success(t("{n} transactions exported", { n }));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const d = page.data;
  const s = summary.data;
  const cur = settings.base_currency;
  const items = d?.items ?? [];
  const filtersActive = Boolean(category || missing || debounced);
  const sections = useMemo(() => groupBy(items, (e) => e.date.slice(0, 7)), [items]);
  const allCategories = categories.data ?? [];
  const expenseCategories = allCategories.filter((c) => c.kind === "expense");
  const kindOf = (v: string) => (v === "income" || v === "expense" ? v : null);
  const categoryOptions: PickOption[] = [
    { value: "", label: t("All categories") },
    { value: "uncategorized", label: t("Uncategorised") },
    ...allCategories.filter((c) => !kindOf(tab) || c.kind === tab).map((c) => ({ value: c.slug, label: c.name, color: c.color })),
  ];
  const categoryName = categoryOptions.find((o) => o.value === category)?.label;
  const newExpense = () => setTarget({ draft: emptyDraft(), files: [] });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("Income & expenses")}
        subtitle={t("Paid invoices count as income; record expenses with a receipt.")}
        actions={
          <>
            {period === "custom" && (
              <>
                <DateInput value={custom.from} onChange={(v) => setCustom({ ...custom, from: v })} className="w-36" aria-label={t("From")} />
                <DateInput value={custom.to} onChange={(v) => setCustom({ ...custom, to: v })} className="w-36" aria-label={t("To")} />
              </>
            )}
            <Select value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey | "custom")} className="w-44" aria-label={t("Period")}>
              {PERIODS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
              <option value="custom">{t("Custom period")}</option>
            </Select>
            <ActionMenu
              size="md"
              items={[
                { label: t("Upload receipt"), icon: <Upload className="size-3.5" />, onClick: pickReceipts },
                tab !== "recurring" && tab !== "income" && { label: t("Expenses without receipt"), icon: <CircleAlert className="size-3.5" />, onClick: () => setMissing(true) },
                { label: t("Categories"), icon: <Tags className="size-3.5" />, onClick: () => go("categories") },
                tab !== "recurring" && { label: t("Export as CSV"), icon: <Download className="size-3.5" />, onClick: exportCsv },
              ]}
            />
          </>
        }
        primary={{ label: t("New expense"), icon: <Plus className="size-3.5" />, onClick: newExpense }}
      />

      <Focus
        label={t("Result")}
        value={s ? <AnimatedMoney cents={s.revenue_cents - s.expenses_cents} currency={cur} /> : <Placeholder className="w-[10ch]" />}
        tone={s && s.revenue_cents - s.expenses_cents < 0 ? "neg" : undefined}
        note={t("Income minus deductible expenses")}
        facts={[
          s && { label: t("Income"), value: money(s.revenue_cents, cur), tone: "pos" },
          s && { label: t("Expenses"), value: money(s.expenses_cents, cur) },
        ]}
      />

      <Tabs
        items={[
          { value: "all", label: t("All") },
          { value: "income", label: t("Income") },
          { value: "expense", label: t("Expenses") },
          { value: "recurring", label: t("Recurring") },
        ]}
        value={tab}
        onChange={(v) => {
          setTab(v);
          setLimit(PAGE);
          const picked = allCategories.find((c) => c.slug === category);
          if (picked && kindOf(v) && picked.kind !== v) setCategory("");
        }}
        actions={
          tab !== "recurring" && (
            <>
              {missing && (
                <Button size="sm" variant="ghost" icon={<X className="size-3" />} onClick={() => setMissing(false)}>
                  {t("Without receipt")}
                </Button>
              )}
              {category && (
                <Button size="sm" variant="ghost" icon={<X className="size-3" />} onClick={() => setCategory("")}>
                  {categoryName}
                </Button>
              )}
              <PickSelect aria-label={t("Category")} icon={<Shapes className="size-4" />} options={categoryOptions} value={category} onChange={setCategory} />
            </>
          )
        }
      />

      {tab === "recurring" ? (
        <RecurringExpenses categories={expenseCategories} />
      ) : (
        <Card className={cx("overflow-hidden", dragging && "border-dashed border-info")}>
          <CardSearch value={search} onChange={setSearch} />
          {page.error && (
            <div className="p-4">
              <ErrorNote message={page.error} />
            </div>
          )}
          {page.loading && !d ? (
            <Skeleton rows={8} />
          ) : items.length === 0 ? (
            <Empty
              icon={<ReceiptIcon className="size-6" />}
              title={dragging ? t("Release to create an expense") : filtersActive ? t("No results") : t("Nothing in this period")}
              text={filtersActive ? t("Adjust your search or filters.") : t("Paid invoices show up here automatically. Add expenses yourself or drop a receipt here.")}
              action={!filtersActive && <Button onClick={newExpense}>{t("Record expense")}</Button>}
            />
          ) : (
            sections.map(([month, rows]) => {
              const sameCurrency = rows.every((e) => e.currency === cur);
              return (
                <ListGroup key={month} title={monthLabel(month)} aside={sameCurrency ? money(rows.reduce((sum, e) => sum + e.amount_cents, 0), cur, { sign: true }) : undefined}>
                  {rows.map((e) => (
                    <ListRow
                      key={`${e.kind}-${e.id}`}
                      marker={<CategoryDot color={e.kind === "income" ? (e.category_color ?? "var(--pos)") : e.category_color} />}
                      title={e.kind === "income" ? maskName(e.name) : e.name}
                      badge={
                        e.kind === "expense" && e.receipt_count === 0 ? (
                          <span title={t("No receipt attached")} className="inline-flex shrink-0">
                            <CircleAlert className="size-3.5 text-warn" aria-label={t("No receipt")} />
                          </span>
                        ) : e.recurring ? (
                          <Repeat className="size-3 shrink-0 text-muted" aria-label={t("Recurring")} />
                        ) : null
                      }
                      meta={[date(e.date), e.kind === "income" ? (e.invoice_number ?? t("Income")) : (e.category_name ?? t("Uncategorised")), e.kind === "income" && e.category_name]}
                      value={
                        <RetentionValue until={e.retention_until}>
                          <Amount cents={e.amount_cents} currency={e.currency} />
                        </RetentionValue>
                      }
                      tint={retentionTint(e.retention_until) ?? (e.from_midas ? "var(--midas)" : undefined)}
                      onClick={() => (e.kind === "income" ? go("invoices", { open: e.id }) : setTarget({ id: e.id }))}
                    />
                  ))}
                </ListGroup>
              );
            })
          )}
          {d && d.total > items.length && (
            <div className="border-t border-line px-4 py-3 text-center">
              <Button size="sm" onClick={() => setLimit(limit + PAGE)}>
                {t("Load more ({n})", { n: d.total - items.length })}
              </Button>
            </div>
          )}
        </Card>
      )}

      <ExpenseSheet target={target} categories={expenseCategories} onClose={closeSheet} onShowSeries={() => setTab("recurring")} />
    </div>
  );
}
