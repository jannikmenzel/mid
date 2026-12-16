import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, Package, Plus } from "lucide-react";
import { errorMessage, addDays, centsToInput, date, money, parseMoney, todayIso, useQuery, dataChanged, useDataChanged, useDebounced, AnimatedMoney, Button, CategoryDot, Card, CurrencySelect, Dialog, Empty, ErrorNote, Field, Input, PageHeader, Placeholder, Sheet, Skeleton, Tabs, useToast, t, maskName, ListGroup, ListRow, CardSearch } from "@mid/ui";
import { RetentionValue, retentionTint, StatusBadge } from "../components/StatusBadge";
import { api, type Invoice, type Product, type TrackerInvoiceDraft } from "../lib/api";
import { HOURS } from "../lib/format";
import { useApp } from "../lib/nav";
import { queries } from "../lib/queries";
import { InvoiceEditor } from "./InvoiceEditor";
import { UnitSelect, useUnits } from "../components/fields";
import { Focus, groupBy, monthLabel } from "../components/layout";

type Tab = "open" | "draft" | "paid" | "all";

const DOT: Record<string, string> = {
  draft: "var(--line)",
  unpaid: "var(--info)",
  overdue: "var(--neg)",
  paid: "var(--pos)",
  scheduled: "var(--warn)",
  refunded: "var(--warn)",
  canceled: "var(--line)",
};

function when(inv: Invoice): string {
  if (inv.status === "paid" && inv.paid_at) return t("paid {date}", { date: date(inv.paid_at) });
  if (inv.status === "unpaid" || inv.status === "overdue") return t("due {date}", { date: date(inv.due_date) });
  return date(inv.issue_date);
}

function flagged(inv: Invoice, tab: Tab): boolean {
  if (inv.status === "overdue") return tab !== "open";
  if (inv.status === "draft") return tab === "all";
  return inv.status !== "unpaid" && inv.status !== "paid";
}

function total(items: Invoice[]): string {
  const currencies = new Set(items.map((i) => i.currency));
  if (currencies.size !== 1) return items.length === 1 ? t("1 invoice") : t("{n} invoices", { n: items.length });
  return money(
    items.reduce((s, i) => s + i.amount_cents, 0),
    items[0].currency,
  );
}

function groups(items: Invoice[], tab: Tab): [string, Invoice[]][] {
  if (tab === "draft") return [["", items]];
  if (tab === "open") {
    const soon = addDays(todayIso(), 7);
    const bucket = (i: Invoice) => (i.status === "overdue" ? t("Overdue") : i.due_date <= soon ? t("Due within 7 days") : t("Due later"));
    const order = [t("Overdue"), t("Due within 7 days"), t("Due later")];
    return groupBy(items, bucket).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
  }
  return groupBy(items, (i) => monthLabel(i.issue_date));
}

function ProductsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const { settings } = useApp();
  const products = useQuery(queries.products());
  useDataChanged(products.reload);
  const units = useUnits();
  const [draft, setDraft] = useState<(Omit<Product, "price_cents" | "tax_rate"> & { price: string; tax: string }) | null>(null);

  const openProduct = (p: Product) => setDraft({ ...p, price: centsToInput(p.price_cents), tax: p.tax_rate?.toString() ?? "" });

  const save = async () => {
    if (!draft) return;
    try {
      await api.saveProduct({
        id: draft.id,
        name: draft.name,
        description: draft.description || null,
        price_cents: parseMoney(draft.price) ?? 0,
        currency: draft.currency,
        unit: draft.unit || null,
        tax_rate: draft.tax ? Number(draft.tax.replace(",", ".")) : null,
      });
      setDraft(null);
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t("Products & services")}
      footer={
        <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setDraft({ name: "", description: "", price: "", currency: settings.base_currency, unit: HOURS, tax: "" })}>
          {t("New product")}
        </Button>
      }
    >
      <div className="overflow-hidden rounded-lg border border-line">
        {!products.data ? (
          <Skeleton rows={3} />
        ) : products.data.length === 0 ? (
          <Empty icon={<Package className="size-6" />} title={t("No products")} text={t("Create recurring line items such as hourly rates or flat fees once and reuse them in every invoice.")} />
        ) : (
          <ListGroup>
            {products.data.map((p) => (
              <ListRow
                key={p.id!}
                title={p.name}
                meta={[units.find((u) => u.code === p.unit)?.label ?? p.unit, p.description, (p.usage_count ?? 0) > 0 && t("used {n}×", { n: p.usage_count ?? 0 })]}
                value={money(p.price_cents, p.currency)}
                onClick={() => openProduct(p)}
              />
            ))}
          </ListGroup>
        )}
      </div>
      <Dialog
        open={draft !== null}
        onClose={() => setDraft(null)}
        title={draft?.id ? t("Edit product") : t("New product")}
        footer={
          <>
            {draft?.id && (
              <Button
                variant="danger"
                className="mr-auto"
                onClick={async () => {
                  await api.deleteProduct(draft.id!);
                  setDraft(null);
                  dataChanged();
                }}
              >
                {t("Delete")}
              </Button>
            )}
            <Button onClick={() => setDraft(null)}>{t("Cancel")}</Button>
            <Button variant="primary" onClick={save} disabled={!draft?.name.trim()}>
              {t("Save")}
            </Button>
          </>
        }
      >
        {draft && (
          <>
            <Field label={t("Name")}>
              <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoFocus />
            </Field>
            <Field label={t("Description")}>
              <Input value={draft.description ?? ""} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label={t("Price")}>
                <Input value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} placeholder={centsToInput(0)} />
              </Field>
              <Field label={t("Unit")}>
                <UnitSelect value={draft.unit ?? ""} onChange={(unit) => setDraft({ ...draft, unit })} />
              </Field>
              <Field label={t("Currency")}>
                <CurrencySelect value={draft.currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value })} />
              </Field>
            </div>
          </>
        )}
      </Dialog>
    </Sheet>
  );
}


export default function Invoices() {
  const { params, settings } = useApp();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [productsOpen, setProductsOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(params.open ?? null);
  const [creating, setCreating] = useState(params.new === "1");
  const [prefill, setPrefill] = useState<TrackerInvoiceDraft | null>(
    params.customer ? { customer_id: params.customer, currency: "", lines: [], entry_ids: [] } : null,
  );
  const debounced = useDebounced(search);
  const list = useQuery(queries.invoices(tab, debounced));
  useDataChanged(list.reload);

  useEffect(() => {
    if (params.fromProject) {
      api
        .invoiceFromTracker(params.fromProject)
        .then((draft) => {
          setPrefill(draft);
          setCreating(true);
        })
        .catch((e) => toast.error(errorMessage(e)));
    }
  }, [params.fromProject]);

  const d = list.data;

  const shown = useRef({ data: d, tab, search: debounced });
  if (d !== shown.current.data && !list.loading) shown.current = { data: d, tab, search: debounced };
  const view = shown.current;

  const cur = settings.base_currency;
  const items = view.data?.items ?? [];
  const sections = useMemo(() => groups(items, view.tab), [items, view.tab]);
  const newInvoice = () => {
    setPrefill(null);
    setCreating(true);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("Invoices")}
        subtitle={t("Create and track invoices.")}
        actions={
          <Button icon={<Package className="size-3.5" />} onClick={() => setProductsOpen(true)}>
            {t("Products & services")}
          </Button>
        }
        primary={{ label: t("New invoice"), icon: <Plus className="size-3.5" />, onClick: newInvoice }}
      />

      <Focus
        label={t("Outstanding")}
        value={d ? <AnimatedMoney cents={d.open.cents} currency={cur} /> : <Placeholder className="w-[10ch]" />}
        note={d && (d.open.count === 1 ? t("1 invoice not paid yet") : t("{n} invoices not paid yet", { n: d.open.count }))}
        facts={[
          d && { label: t("Overdue"), value: money(d.overdue.cents, cur), tone: d.overdue.count > 0 ? "neg" : undefined },
          d && { label: t("Drafts"), value: d.draft.count },
        ]}
      />

      <Tabs
        items={[
          { value: "all", label: t("All") },
          { value: "open", label: t("Outstanding"), count: d?.open.count },
          { value: "draft", label: t("Drafts"), count: d?.draft.count },
          { value: "paid", label: t("Paid"), count: d?.paid.count },
        ]}
        value={tab}
        onChange={setTab}
      />

      <Card className="overflow-hidden">
        <CardSearch value={search} onChange={setSearch} />
        {list.error && (
          <div className="p-4">
            <ErrorNote message={list.error} />
          </div>
        )}
        {list.loading && !d ? (
          <Skeleton />
        ) : items.length === 0 ? (
          view.search ? (
            <Empty title={t("No results")} text={t("Adjust your search or filters.")} />
          ) : (
            <Empty
              icon={<FileText className="size-6" />}
              title={view.tab === "open" ? t("Everything is paid") : view.tab === "draft" ? t("No drafts") : t("No invoices")}
              text={view.tab === "open" || view.tab === "draft" ? undefined : t("Create an invoice or bill tracked time from time tracking.")}
              action={view.tab === "all" && <Button onClick={newInvoice}>{t("New invoice")}</Button>}
            />
          )
        ) : (
          sections.map(([title, group]) => (
            <ListGroup key={title || "all"} title={title || undefined} aside={title ? total(group) : undefined}>
              {group.map((inv) => (
                <ListRow
                  key={inv.id}
                  marker={<CategoryDot color={DOT[inv.status]} />}
                  title={maskName(inv.customer_name) ?? <span className="text-muted">{t("No customer")}</span>}
                  badge={flagged(inv, view.tab) && <StatusBadge status={inv.status} />}
                  meta={[inv.invoice_number, when(inv)]}
                  value={
                    <RetentionValue until={inv.retention_until}>
                      <span className={inv.status === "canceled" ? "text-muted line-through" : undefined}>{money(inv.amount_cents, inv.currency)}</span>
                    </RetentionValue>
                  }
                  tint={retentionTint(inv.retention_until) ?? (inv.midas_received_cents > 0 ? "var(--midas)" : undefined)}
                  onClick={() => setOpenId(inv.id)}
                />
              ))}
            </ListGroup>
          ))
        )}
      </Card>

      <ProductsSheet open={productsOpen} onClose={() => setProductsOpen(false)} />

      <InvoiceEditor
        invoiceId={openId}
        isNew={creating}
        prefill={prefill}
        onClose={() => {
          setOpenId(null);
          setCreating(false);
          setPrefill(null);
        }}
      />
    </div>
  );
}
