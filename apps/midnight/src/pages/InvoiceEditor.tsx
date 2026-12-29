import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ask, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, ArrowUpRight, Ban, CheckCircle2, Copy, Download, ExternalLink, FileCode, GripVertical, Plus, Send, Timer, Trash2, X } from "lucide-react";
import { errorMessage, dataChanged, addDays, centsToInput, locale, money, parseMoney, todayIso, useAsync, useBackClose, useEscape, useFocusTrap, useMoment, usePresence, useDataChanged, ActionMenu, Button, CurrencySelect, DateInput, Field, IconButton, Input, PickSelect, Textarea, useToast, t, maskName, MomentStroke, cx, IS_MAC, type PickOption, daysBetween } from "@mid/ui";
import { StatusBadge } from "../components/StatusBadge";
import { api, type Category, type Customer, type Invoice, type InvoiceStatus, type Product, type Project, type TrackerInvoiceDraft } from "../lib/api";
import { decimalOf, HOURS, hours, invalidNumber, keepHint, moneyOf, parseDecimal, parseQuantity, quantityInput } from "../lib/format";
import { useApp } from "../lib/nav";
import { PaidDialog } from "../components/PaidDialog";
import { CategorySelect, UnitSelect, useUnits } from "../components/fields";
import { AsideCard, AsideRow, History, INK, PaperColumn, Stamp, useReorder } from "../components/invoice";
import { MidasPayment } from "../components/Midas";

interface LineDraft {
  key: number;
  name: string;
  quantity: string;
  price: string;
  unit: string;
  entryIds?: string[];
}

const DEFAULT_CATEGORY = "income-services";
const LINE_GRID = "grid gap-x-4";
const widest = (texts: string[], min: number) => `${Math.max(min, ...texts.map((s) => s.length)) + 1}ch`;
let lineKey = 0;
const emptyLine = (): LineDraft => ({ key: ++lineKey, name: "", quantity: "1", price: "", unit: "" });
const toLine = (l: { name: string; quantity: number; price_cents: number; unit?: string | null }): LineDraft => ({
  key: ++lineKey,
  name: l.name,
  quantity: quantityInput(l.quantity, l.unit),
  price: centsToInput(l.price_cents),
  unit: l.unit ?? "",
});
const qty = (s: string) => parseQuantity(s) ?? 0;
const lineTotal = (l: LineDraft) => Math.round(qty(l.quantity) * (parseMoney(l.price) ?? 0));

function totals(lines: LineDraft[], vatRate: number, discountCents: number) {
  const subtotal = lines.reduce((s, l) => s + lineTotal(l), 0);
  const net = subtotal - discountCents;
  const vat = Math.round((net * vatRate) / 100);
  return { subtotal, vat, total: net + vat };
}

function region(code: string | null | undefined): string {
  if (!code) return "";
  try {
    return new Intl.DisplayNames([locale()], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

const text = (v: string | null | undefined) => (v ?? "").trim();

function Lines({ lines }: { lines: (string | null | undefined)[] }) {
  return (
    <>
      {lines
        .filter((l): l is string => Boolean(text(l)))
        .map((l, i) => (
          <div key={i} className="truncate">
            {l}
          </div>
        ))}
    </>
  );
}

function DetailRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <>
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-muted">{label}</span>
      <div className="ink-end flex min-h-7 min-w-0 items-center justify-end text-right">{children}</div>
    </>
  );
}

function AddLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="-mx-1.5 rounded-md px-1.5 text-muted outline-none hover:text-fg focus-visible:text-fg">
      + {children}
    </button>
  );
}

export function InvoiceEditor({ invoiceId, isNew, prefill, onClose }: { invoiceId: string | null; isNew: boolean; prefill?: TrackerInvoiceDraft | null; onClose: () => void }) {
  const toast = useToast();
  const moment = useMoment();
  const { settings, go } = useApp();
  const open = isNew || invoiceId !== null;
  const customers = useAsync(() => (open ? api.listCustomers() : Promise.resolve([] as Customer[])), [open]);
  useDataChanged(() => open && customers.reload());
  const products = useAsync(() => (open ? api.listProducts() : Promise.resolve([] as Product[])), [open]);
  const projects = useAsync(() => (open ? api.listProjects() : Promise.resolve([] as Project[])), [open]);
  const categories = useAsync(() => (open ? api.listCategories() : Promise.resolve([] as Category[])), [open]);

  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [number, setNumber] = useState("");
  const [autoNumber, setAutoNumber] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [issueDate, setIssueDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState(addDays(todayIso(), settings.default_payment_terms));
  const [currency, setCurrency] = useState(settings.base_currency);
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  const [vatRate, setVatRate] = useState(String(settings.small_business ? 0 : settings.default_vat_rate));
  const [discount, setDiscount] = useState("");
  const [note, setNote] = useState(settings.invoice_note);
  const [internalNote, setInternalNote] = useState("");
  const [orderNumber, setOrderNumber] = useState("");
  const [category, setCategory] = useState(DEFAULT_CATEGORY);
  const [busy, setBusy] = useState(false);
  const [paidOpen, setPaidOpen] = useState(false);
  const [adding, setAdding] = useState<"order" | "discount" | null>(null);
  const [trackerProject, setTrackerProject] = useState<string | null>(null);

  const presetFor = useRef<TrackerInvoiceDraft | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const { visible, state } = usePresence(open);
  useEscape(open, onClose);
  useBackClose(open, onClose);
  useFocusTrap(open, root);

  const applyInvoice = (inv: Invoice) => {
    setInvoice(inv);
    setNumber(inv.invoice_number);
    setCustomerId(inv.customer_id ?? "");
    setIssueDate(inv.issue_date);
    setDueDate(inv.due_date);
    setCurrency(inv.currency);
    setLines(inv.line_items.length ? inv.line_items.map(toLine) : [emptyLine()]);
    setVatRate(String(inv.vat_rate));
    setDiscount(inv.discount_cents ? centsToInput(inv.discount_cents) : "");
    setNote(inv.note ?? "");
    setInternalNote(inv.internal_note ?? "");
    setOrderNumber(inv.order_number ?? "");
    setCategory(inv.category_slug ?? "");
  };

  const suggestNumber = (issue: string) =>
    api
      .nextInvoiceNumber(issue)
      .then((n) => {
        setNumber(n);
        setAutoNumber(n);
      })
      .catch(() => setNumber(""));

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
    setAdding(null);
    setTrackerProject(null);
    presetFor.current = null;
    if (invoiceId) {
      api
        .getInvoice(invoiceId)
        .then(applyInvoice)
        .catch((e) => toast.error(errorMessage(e)));
    } else if (isNew) {
      setInvoice(null);
      const today = todayIso();
      setIssueDate(today);
      setDueDate(addDays(today, settings.default_payment_terms));
      setCurrency(prefill?.currency || settings.base_currency);
      setCustomerId(prefill?.customer_id ?? "");
      setLines(prefill?.lines.length ? prefill.lines.map((l) => ({ ...toLine(l), entryIds: prefill.entry_ids })) : [emptyLine()]);
      setVatRate(String(settings.small_business ? 0 : settings.default_vat_rate));
      setDiscount("");
      setNote(settings.invoice_note);
      setInternalNote("");
      setOrderNumber("");
      setCategory(DEFAULT_CATEGORY);
      suggestNumber(today);
    }
  }, [invoiceId, isNew, prefill]);

  useEffect(() => {
    const c = isNew && !invoiceId && prefill?.customer_id ? customers.data?.find((x) => x.id === prefill.customer_id) : undefined;
    if (!c || !prefill || presetFor.current === prefill) return;
    presetFor.current = prefill;
    if (c.default_payment_terms) setDueDate(addDays(todayIso(), c.default_payment_terms));
    if (!prefill.currency && c.preferred_currency) setCurrency(c.preferred_currency);
  }, [isNew, invoiceId, prefill, customers.data]);

  const changeIssueDate = (value: string) => {
    if (!invoice && value && number === autoNumber && value.slice(0, 4) !== issueDate.slice(0, 4)) suggestNumber(value);
    setIssueDate(value);
  };

  const entryIds = useMemo(() => [...new Set(lines.flatMap((l) => l.entryIds ?? []))], [lines]);
  const rate = parseDecimal(vatRate) ?? 0;
  const sum = useMemo(() => totals(lines, rate, parseMoney(discount) ?? 0), [lines, rate, discount]);
  const units = useUnits();
  const lineColumns = [
    "minmax(0,1fr)",
    `calc(${widest([t("Qty"), ...lines.map((l) => l.quantity)], 2)} + 12px)`,
    `calc(${widest([t("Unit"), ...lines.map((l) => units.find((u) => u.code === l.unit)?.label ?? "–")], 2)} + 30px)`,
    `calc(${widest([t("Price"), ...lines.map((l) => l.price)], 5)} + 12px)`,
    widest([t("Amount"), ...lines.map((l) => money(lineTotal(l), currency))], 7),
  ].join(" ");

  const onCustomer = (id: string) => {
    setCustomerId(id);
    const c = customers.data?.find((x) => x.id === id);
    if (c?.default_payment_terms) setDueDate(addDays(issueDate, c.default_payment_terms));
    if (c?.preferred_currency) setCurrency(c.preferred_currency);
  };

  const setLine = (i: number, patch: Partial<LineDraft>) => setLines(lines.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  const reorder = useReorder(lines, setLines);

  const addProduct = (id: string) => {
    const p = products.data?.find((x) => x.id === id);
    if (!p) return;
    const line = {
      ...toLine({
        name: p.description ? `${p.name} – ${p.description}` : p.name,
        quantity: 1,
        price_cents: p.price_cents,
        unit: p.unit,
      }),
      quantity: "1",
    };
    setLines(lines.length === 1 && !lines[0].name && !lines[0].price ? [line] : [...lines, line]);
    api.touchProduct(id).catch(() => {});
  };

  const addTracker = async (projectId: string) => {
    setTrackerProject(projectId);
    try {
      const draft = await api.invoiceFromTracker(projectId);
      const newLines = draft.lines.map((l) => ({ ...toLine(l), entryIds: draft.entry_ids }));
      setLines((now) => (now.length === 1 && !now[0].name ? newLines : [...now, ...newLines]));
      if (!customerId && draft.customer_id) onCustomer(draft.customer_id);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const incomeCategories = (categories.data ?? []).filter((c) => c.kind === "income");
  const categoryValue = incomeCategories.some((c) => c.slug === category) ? category : "";

  const status = invoice?.status ?? "draft";
  const locked = status === "paid" || status === "canceled";

  const saving = useRef(false);

  const amounts = () => ({
    vat: decimalOf(vatRate) ?? 0,
    discount: moneyOf(discount) ?? 0,
    items: lines
      .filter((l) => l.name.trim() || l.price.trim())
      .map((l) => {
        const quantity = parseQuantity(l.quantity);
        if (quantity === null && l.quantity.trim()) throw invalidNumber(l.quantity);
        return { name: l.name.trim(), quantity: quantity ?? 0, price_cents: moneyOf(l.price) ?? 0, unit: l.unit || null };
      }),
  });

  const persist = async (next?: InvoiceStatus): Promise<Invoice | null> => {
    if (saving.current) return null;
    let parsed;
    try {
      parsed = amounts();
    } catch (e) {
      toast.error(errorMessage(e));
      return null;
    }
    if (!parsed.items.length) {
      toast.error(t("Add at least one line item"));
      return null;
    }
    saving.current = true;
    setBusy(true);
    try {
      const saved = await api.saveInvoice({
        id: invoice?.id,
        invoice_number: number,
        customer_id: customerId || null,
        issue_date: issueDate,
        due_date: dueDate,
        currency,
        line_items: parsed.items,
        vat_rate: parsed.vat,
        discount_cents: parsed.discount,
        note: note || null,
        internal_note: internalNote || null,
        order_number: orderNumber.trim() || null,
        category_slug: categories.data ? categoryValue : undefined,
        status: next ?? invoice?.status ?? "draft",
        tracker_entry_ids: entryIds,
      });
      applyInvoice(saved);
      dataChanged();
      return saved;
    } catch (e) {
      toast.error(errorMessage(e));
      return null;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const withSaved = async (fn: (inv: Invoice) => Promise<void>) => {
    const inv = invoice && locked ? invoice : await persist();
    if (inv) {
      try {
        await fn(inv);
      } catch (e) {
        toast.error(errorMessage(e));
      }
    }
  };

  const latestPersist = useRef(persist);
  latestPersist.current = persist;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        latestPersist.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const setStatus = async (status: InvoiceStatus) => {
    if (!invoice) return;
    try {
      applyInvoice(await api.setInvoiceStatus(invoice.id, status));
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const markSent = () =>
    withSaved(async (saved) => {
      applyInvoice(await api.setInvoiceStatus(saved.id, "unpaid"));
      dataChanged();
      moment.show({
        icon: () => <SentIcon />,
        title: t("Invoice {number} issued", { number: saved.invoice_number }),
        amount: { cents: saved.amount_cents, currency: saved.currency },
        detail: maskName(saved.customer_name) ?? undefined,
      });
    });

  const openPdf = () =>
    withSaved(async (inv) => {
      const pdf = await api.renderInvoicePdf(inv.id);
      if (pdf.e_invoice_warning) toast.warn(pdf.e_invoice_warning);
      await api.openPath(pdf.path);
    });

  const remove = async () => {
    if (!invoice) return;
    const message = [t("Delete invoice {number}? Linked time entries will be marked as unbilled again.", { number: invoice.invoice_number }), keepHint(invoice.retention_until)].filter(Boolean).join(" ");
    if (!(await ask(message, { title: t("Delete"), kind: "warning" }))) return;
    try {
      await api.deleteInvoice(invoice.id);
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const toSettings = () => {
    onClose();
    go("settings");
  };

  const leaveTo = (route: "customers" | "tracker", id?: string) => {
    onClose();
    go(route, id ? { open: id } : undefined);
  };

  const openTracker = async () => {
    const linked = invoice ? (await api.listEntries(null, null, null, invoice.id).catch(() => []))[0] : undefined;
    leaveTo("tracker", linked?.project_id ?? trackerProject ?? undefined);
  };

  const customer = customers.data?.find((c) => c.id === customerId);
  const customerNumber = customer?.customer_number ?? invoice?.customer_number;
  const signer = text(settings.company_owner) || text(settings.company_name);
  const companyPlace = [settings.company_zip, settings.company_city].filter(Boolean).join(" ");
  const smallBusinessNote = settings.small_business && rate === 0;
  const dueIn = daysBetween(issueDate, dueDate);
  const customerOptions: PickOption[] = [
    ...(customerId ? [{ value: "", label: t("No customer") }] : []),
    ...(customers.data ?? []).map((c) => ({
      value: c.id!,
      label: c.name,
      description: [c.zip, c.city].filter(Boolean).join(" ") || null,
    })),
  ];
  const trackedCount = (invoice?.tracked_entries ?? 0) + entryIds.length;
  const billedSeconds = Math.round(lines.filter((l) => l.unit === HOURS).reduce((s, l) => s + qty(l.quantity), 0) * 3600);
  const billable = (projects.data ?? []).filter((p) => p.unbilled_seconds > 0);
  const title = invoice ? t("Invoice {number}", { number: invoice.invoice_number }) : t("New invoice");
  const payment = [
    [t("Recipient"), signer],
    ["IBAN", settings.company_iban],
    ["BIC/SWIFT", settings.company_bic],
    [t("Bank name"), settings.company_bank_name],
  ].filter(([, v]) => text(v));

  const menu = invoice && (
    <ActionMenu
      size="md"
      items={[
        {
          label: t("Save PDF"),
          icon: <Download className="size-3.5" />,
          onClick: () =>
            withSaved(async (inv) => {
              const target = await saveDialog({
                defaultPath: `${t("Invoice")}_${inv.invoice_number}.pdf`,
                filters: [{ name: "PDF", extensions: ["pdf"] }],
              });
              if (target) {
                const warning = await api.exportInvoicePdf(inv.id, target);
                toast.success(t("PDF saved"));
                if (warning) toast.warn(warning);
              }
            }),
        },
        {
          label: t("Save XRechnung"),
          icon: <FileCode className="size-3.5" />,
          onClick: () =>
            withSaved(async (inv) => {
              const target = await saveDialog({
                defaultPath: `XRechnung_${inv.invoice_number}.xml`,
                filters: [{ name: "XRechnung", extensions: ["xml"] }],
              });
              if (target) {
                await api.exportInvoiceXRechnung(inv.id, target);
                toast.success(t("XRechnung saved"));
              }
            }),
        },
        status === "paid" && {
          label: t("Change payment date"),
          icon: <CheckCircle2 className="size-3.5" />,
          onClick: () => setPaidOpen(true),
        },
        status === "paid" && {
          label: t("Undo payment"),
          icon: <X className="size-3.5" />,
          onClick: () => setStatus("unpaid"),
        },
        invoice.tracked_entries > 0 && {
          label: t("Timesheet"),
          icon: <Timer className="size-3.5" />,
          onClick: () =>
            withSaved(async (inv) => {
              const path = await api.renderInvoiceTimesheet(inv.id);
              if (path) await api.openPath(path);
            }),
        },
        {
          label: t("Duplicate"),
          icon: <Copy className="size-3.5" />,
          onClick: async () => {
            const copy = await api.duplicateInvoice(invoice.id);
            applyInvoice(copy);
            dataChanged();
            toast.success(t("Copy {number} created", { number: copy.invoice_number }));
          },
        },
        !locked && {
          label: t("Cancel invoice"),
          icon: <Ban className="size-3.5" />,
          danger: true,
          onClick: async () => {
            const message = t("Cancel invoice {number}? Canceled invoices can no longer be edited.", { number: invoice.invoice_number });
            if (
              await ask(message, {
                title: t("Cancel invoice"),
                kind: "warning",
              })
            )
              await setStatus("canceled");
          },
        },
        {
          label: t("Delete"),
          icon: <Trash2 className="size-3.5" />,
          danger: true,
          onClick: remove,
        },
      ]}
    />
  );

  return (
    <>
      {visible &&
        createPortal(
          <div ref={root} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} data-state={state} className="invoice-view fixed inset-0 z-40 isolate flex flex-col bg-bg outline-none">
            <div className="sky" aria-hidden />
            <header data-tauri-drag-region="deep" className={cx("grid h-12 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 pr-2", IS_MAC ? "pl-24" : "pl-2")}>
              <div>
                <Button variant="ghost" icon={<ArrowLeft className="size-3.5" />} onClick={onClose}>
                  {t("Invoices")}
                </Button>
              </div>
              <h2 className="flex items-center gap-2 text-body font-semibold">
                <span>{title}</span>
                {invoice && <StatusBadge status={invoice.status} />}
              </h2>
              <div className="flex items-center justify-end gap-1.5">
                <Button icon={<ExternalLink className="size-3.5" />} onClick={openPdf}>
                  PDF
                </Button>
                {menu}
                {status === "draft" ? (
                  <Button icon={<Send className="size-3.5" />} onClick={markSent}>
                    {t("Mark as sent")}
                  </Button>
                ) : (
                  !locked && (
                    <Button icon={<CheckCircle2 className="size-3.5" />} onClick={() => withSaved(async () => setPaidOpen(true))}>
                      {t("Mark as paid")}
                    </Button>
                  )
                )}
                <Button variant="primary" onClick={() => persist()} loading={busy}>
                  {t("Save")}
                </Button>
              </div>
            </header>

            <div ref={scroller} className="min-h-0 flex-1 overflow-y-scroll">
              <div className="mx-auto grid min-h-full w-fit grid-cols-[794px_15rem] gap-7 pt-[clamp(3.5rem,14vh,8rem)]">
                <article className="paper paper-rise relative flex flex-col rounded-t-2xl text-body">
                  <div className="flex-1 px-12 pt-12 pb-10">
                    <h1 className="mb-10 text-[44px] leading-none font-bold tracking-[-0.02em]">{t("Invoice")}</h1>

                    <div className="grid grid-cols-[0.9fr_1fr_1.3fr] gap-x-5">
                      <PaperColumn title={t("From")}>
                        <button
                          type="button"
                          onClick={toSettings}
                          title={t("Change in settings")}
                          className="-mx-[7px] block w-[calc(100%+14px)] rounded-md px-[7px] text-left outline-none hover:bg-hover focus-visible:bg-hover"
                        >
                          <Lines
                            lines={[
                              signer,
                              settings.company_email,
                              settings.company_address_line1,
                              settings.company_address_line2,
                              companyPlace,
                              settings.company_address_line1 || companyPlace ? region(settings.company_country) : null,
                            ]}
                          />
                        </button>
                      </PaperColumn>

                      <PaperColumn title={t("Bill to")}>
                        <PickSelect
                          value={customerId}
                          onChange={onCustomer}
                          options={customerOptions}
                          placeholder={t("Choose customer")}
                          disabled={locked}
                          aria-label={t("Customer")}
                          className={cx(INK, "font-semibold")}
                        />
                        {customer ? (
                          <Lines
                            lines={[
                              customer.billing_email || customer.email,
                              customer.address_line1,
                              customer.address_line2,
                              [customer.zip, customer.city].filter(Boolean).join(" "),
                              region(customer.country || settings.company_country),
                            ]}
                          />
                        ) : (
                          !customerId && invoice?.customer_details && <Lines lines={invoice.customer_details.split("\n")} />
                        )}
                      </PaperColumn>

                      <PaperColumn title={t("Details")}>
                        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3">
                          <DetailRow label={t("Invoice no.")}>
                            <Input value={number} onChange={(e) => setNumber(e.target.value)} disabled={locked} aria-label={t("Invoice number")} className={cx(INK, "text-right tabular-nums")} />
                          </DetailRow>
                          {customerNumber && <DetailRow label={t("Customer no.")}>{customerNumber}</DetailRow>}
                          {(orderNumber || !locked) && (
                            <DetailRow label={t("Order no.")}>
                              {orderNumber || adding === "order" ? (
                                <Input
                                  value={orderNumber}
                                  onChange={(e) => {
                                    setOrderNumber(e.target.value);
                                    if (!e.target.value) setAdding("order");
                                  }}
                                  disabled={locked}
                                  autoFocus={adding === "order"}
                                  aria-label={t("Order no.")}
                                  className={cx(INK, "text-right")}
                                />
                              ) : (
                                <AddLink onClick={() => setAdding("order")}>{t("Add")}</AddLink>
                              )}
                            </DetailRow>
                          )}
                          <DetailRow label={t("Invoice date")}>
                            <DateInput value={issueDate} onChange={changeIssueDate} disabled={locked} aria-label={t("Invoice date")} className={INK} />
                          </DetailRow>
                          <DetailRow
                            label={
                              <>
                                {t("Due on")}
                                {dueIn > 0 && <span className="rounded-full bg-subtle px-1.5 text-2xs leading-[18px] tabular-nums">{t("{n} days", { n: dueIn })}</span>}
                              </>
                            }
                          >
                            <DateInput value={dueDate} onChange={setDueDate} disabled={locked} aria-label={t("Due on")} className="-mr-[7px] w-[6.5rem]" />
                          </DetailRow>
                          {text(settings.company_tax_number) && <DetailRow label={t("Tax number")}>{settings.company_tax_number}</DetailRow>}
                          {text(settings.company_vat_id) && <DetailRow label={t("VAT ID")}>{settings.company_vat_id}</DetailRow>}
                        </div>
                      </PaperColumn>
                    </div>

                    <div className="mt-10">
                      <div className={cx(LINE_GRID, "border-b border-line pb-1.5 font-semibold")} style={{ gridTemplateColumns: lineColumns }}>
                        <span>{t("Description")}</span>
                        <span className="text-right">{t("Qty")}</span>
                        <span>{t("Unit")}</span>
                        <span className="text-right">{t("Price")}</span>
                        <span className="text-right">{t("Amount")}</span>
                      </div>
                      <div ref={reorder.body} className="py-1.5">
                        {lines.map((l, i) => (
                          <div key={l.key} data-row className={cx("group relative items-center rounded-md py-0.5", LINE_GRID, reorder.dragging === i && "bg-subtle")} style={{ gridTemplateColumns: lineColumns }}>
                            {!locked && lines.length > 1 && (
                              <IconButton
                                label={t("Move line item")}
                                className="absolute top-1/2 -left-9 -translate-y-1/2 cursor-grab touch-none opacity-0 outline-none group-hover:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
                                {...reorder.handle(i)}
                              >
                                <GripVertical className="size-3.5" />
                              </IconButton>
                            )}
                            <Textarea
                              value={l.name}
                              onChange={(e) => setLine(i, { name: e.target.value.replace(/\s*\n\s*/g, " ") })}
                              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                              rows={1}
                              disabled={locked}
                              placeholder={t("Description")}
                              aria-label={t("Description")}
                              className={INK}
                              style={{ paddingBlock: 5, lineHeight: "20px" }}
                            />
                            <Input
                              value={l.quantity}
                              onChange={(e) => setLine(i, { quantity: e.target.value })}
                              disabled={locked}
                              aria-label={t("Qty")}
                              className={cx(INK, "text-right tabular-nums")}
                            />
                            <UnitSelect value={l.unit} onChange={(unit) => setLine(i, { unit })} disabled={locked} className={INK} />
                            <Input
                              value={l.price}
                              onChange={(e) => setLine(i, { price: e.target.value })}
                              disabled={locked}
                              placeholder={centsToInput(0)}
                              aria-label={t("Price")}
                              className={cx(INK, "text-right tabular-nums")}
                            />
                            <span className="text-right tabular-nums">{money(lineTotal(l), currency)}</span>
                            {!locked && (
                              <span className="absolute top-1/2 -right-9 -translate-y-1/2 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
                                <IconButton label={t("Remove line item")} onClick={() => setLines(lines.length > 1 ? lines.filter((_, idx) => idx !== i) : [emptyLine()])}>
                                  <X className="size-3.5" />
                                </IconButton>
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                      {!locked && (
                        <div className="flex items-center gap-1 border-t border-dashed border-line pt-2 text-muted">
                          <Button size="sm" variant="ghost" icon={<Plus className="size-3" />} onClick={() => setLines([...lines, emptyLine()])} className="-ml-2.5">
                            {t("Line item")}
                          </Button>
                          {(products.data?.length ?? 0) > 0 && (
                            <PickSelect
                              value=""
                              onChange={addProduct}
                              options={(products.data ?? []).map((p) => ({
                                value: p.id!,
                                label: p.name,
                                trailing: money(p.price_cents, p.currency),
                              }))}
                              placeholder={t("+ Product…")}
                              aria-label={t("Add product")}
                              className="h-7 w-auto text-xs"
                            />
                          )}
                          {billable.length > 0 && (
                            <PickSelect
                              value=""
                              onChange={(id) => id && addTracker(id)}
                              options={billable.map((p) => ({
                                value: p.id,
                                label: p.name,
                                trailing: `${hours(p.unbilled_seconds)} ${t("hrs")}`,
                              }))}
                              placeholder={t("+ Add tracked time…")}
                              aria-label={t("Add tracked time")}
                              className="h-7 w-auto text-xs"
                            />
                          )}
                        </div>
                      )}
                    </div>

                    <div className="mt-5 flex items-start justify-between gap-8">
                      <div className="flex min-h-16 flex-1 items-center pl-6">
                        {invoice && locked && <Stamp invoice={invoice} />}
                      </div>
                      <div className="grid w-72 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1">
                        <span className="text-muted">{t("Subtotal")}</span>
                        <span className="text-right tabular-nums">{money(sum.subtotal, currency)}</span>
                        {discount || adding === "discount" ? (
                          <>
                            <span className="text-muted">{t("Discount")}</span>
                            <Input
                              value={discount}
                              onChange={(e) => {
                                setDiscount(e.target.value);
                                if (!e.target.value) setAdding("discount");
                              }}
                              disabled={locked}
                              autoFocus={adding === "discount"}
                              placeholder={centsToInput(0)}
                              aria-label={t("Discount")}
                              className="-mr-[7px] w-28 text-right tabular-nums"
                            />
                          </>
                        ) : (
                          !locked && (
                            <span className="col-span-2">
                              <AddLink onClick={() => setAdding("discount")}>{t("Discount")}</AddLink>
                            </span>
                          )
                        )}
                        {!smallBusinessNote && (
                          <>
                            <span className="inline-flex items-center gap-1 text-muted">
                              {t("VAT")}
                              <Input value={vatRate} onChange={(e) => setVatRate(e.target.value)} disabled={locked} aria-label={t("VAT rate in percent")} className="w-11 text-right tabular-nums" />%
                            </span>
                            <span className="text-right tabular-nums">{money(sum.vat, currency)}</span>
                          </>
                        )}
                        <div className="col-span-2 mt-1.5 flex items-center gap-2 border-t border-fg pt-2">
                          <span className="font-semibold">{t("Total")}</span>
                          <CurrencySelect value={currency} onChange={(e) => setCurrency(e.target.value)} disabled={locked} aria-label={t("Currency")} className="h-6 w-[4.5rem] text-xs text-muted" />
                          <span className="ml-auto text-lg font-bold tabular-nums">{money(sum.total, currency)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-10 max-w-[60ch]">
                      <Textarea value={note} onChange={(e) => setNote(e.target.value)} disabled={locked} placeholder={t("Note on the invoice")} aria-label={t("Note on the invoice")} className={INK} />
                    </div>
                    <p className="mt-5">
                      {t("Kind regards")}
                      <br />
                      <span className="font-semibold">{signer}</span>
                    </p>
                  </div>

                  <button type="button" onClick={toSettings} title={t("Change in settings")} className="block w-full bg-[#f0f0f0] px-12 pt-7 pb-9 text-left outline-none hover:bg-[#ebebea] focus-visible:bg-[#ebebea]">
                    {text(settings.company_iban) ? (
                      <>
                        <span className="flex items-start justify-between gap-6">
                          <span className="font-semibold">{t("Payment details")}</span>
                          <span className="text-right leading-snug">
                            <span className="block font-semibold">{t("Local & international")}</span>
                            <span className="text-xs text-[#595959]">{t("For SEPA transfers")}</span>
                          </span>
                        </span>
                        <span className="mt-2 grid grid-cols-[1fr_auto] gap-y-0.5 border-t border-[#adadad] pt-2.5">
                          {payment.map(([k, v]) => (
                            <span key={k} className="contents">
                              <span>{k}</span>
                              <span className="text-right tabular-nums">{v}</span>
                            </span>
                          ))}
                        </span>
                      </>
                    ) : (
                      <span className="text-xs text-muted">{t("Without bank details in the settings, the invoice shows no payment details.")}</span>
                    )}
                  </button>
                </article>

                <aside className="paper-aside sticky top-6 flex flex-col gap-3 self-start">
                  <AsideCard title={t("Metadata")}>
                    <Field label={t("Category")}>
                      <CategorySelect categories={incomeCategories} value={categoryValue} onChange={setCategory} />
                    </Field>
                    <Field label={t("Internal note")}>
                      <Textarea value={internalNote} onChange={(e) => setInternalNote(e.target.value)} />
                    </Field>
                  </AsideCard>
                  {customer?.id && (
                    <AsideCard
                      title={t("Customer")}
                      action={
                        <Button size="sm" variant="ghost" icon={<ArrowUpRight className="size-3" />} onClick={() => leaveTo("customers", customer.id!)}>
                          {t("Open")}
                        </Button>
                      }
                    >
                      <dl className="flex flex-col gap-1.5">
                        <AsideRow label={t("Outstanding")} value={money(customer.open_cents ?? 0, settings.base_currency)} className={cx((customer.open_cents ?? 0) > 0 && "text-warn")} />
                        <AsideRow label={t("Paid")} value={money(customer.paid_cents ?? 0, settings.base_currency)} />
                      </dl>
                    </AsideCard>
                  )}
                  {trackedCount > 0 && (
                    <AsideCard
                      title={t("Time tracking")}
                      action={
                        <Button size="sm" variant="ghost" icon={<ArrowUpRight className="size-3" />} onClick={openTracker}>
                          {t("Open")}
                        </Button>
                      }
                    >
                      <dl className="flex flex-col gap-1.5">
                        <AsideRow label={t("Time entries")} value={trackedCount} />
                        <AsideRow label={t("Hours")} value={hours(billedSeconds)} />
                      </dl>
                      {entryIds.length > 0 && <p className="text-xs text-muted">{t("{n} time entries will be billed", { n: entryIds.length })}</p>}
                    </AsideCard>
                  )}
                  <AsideCard title={t("History")}>
                    <History invoice={invoice} />
                    {invoice && <MidasPayment invoice={invoice} />}
                  </AsideCard>
                </aside>
              </div>
            </div>
          </div>,
          document.body,
        )}
      {invoice && (
        <PaidDialog
          invoice={invoice}
          open={paidOpen}
          onClose={() => setPaidOpen(false)}
          onPaid={(inv) => {
            applyInvoice(inv);
            dataChanged();
          }}
        />
      )}
    </>
  );
}

function SentIcon() {
  return (
    <svg viewBox="0 0 64 64" className="size-[88px]" fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <MomentStroke d="M16 6h24l12 12v38a2 2 0 0 1-2 2H16a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" at={100} ms={800} />
      <MomentStroke d="M40 6v12h12" at={700} ms={300} />
      <MomentStroke d="M22 24h12" at={850} ms={250} />
      <MomentStroke d="M22 31h20" at={950} ms={250} />
      <MomentStroke d="M22 44h20" at={1150} ms={350} />
      <MomentStroke d="M36 38l6 6-6 6" at={1400} ms={250} />
    </svg>
  );
}
