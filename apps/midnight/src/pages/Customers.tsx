import { useEffect, useRef, useState, type ReactNode } from "react";
import { Archive, CalendarClock, ChevronDown, Plus, Star, Users, X } from "lucide-react";
import { errorMessage, date, duration, money, useQuery, dataChanged, useDataChanged, useDebounced, Badge, Button, Card, CurrencySelect, DeleteButton, Fact, Meta, cx, Empty, Field, IconButton, Input, PageHeader, Placeholder, Section, Sheet, Skeleton, Tabs, Textarea, Toggle, useToast, t, locale, maskName, periodRange, ListGroup, ListRow, CardSearch } from "@mid/ui";
import { api, type Customer, type CustomerContact } from "../lib/api";
import { useApp } from "../lib/nav";
import { queries } from "../lib/queries";
import { CountrySelect, DaysInput, PlaceInput } from "../components/fields";
import { Focus } from "../components/layout";
import { RetentionValue, retentionTint } from "../components/StatusBadge";
import { retentionEnded } from "../lib/format";

const EMPTY: Customer = { name: "", is_archived: false, contacts: [] };

const emptyContact = (): CustomerContact => ({ name: null, email: null, phone: null });

const filled = (k: CustomerContact) => [k.name, k.email, k.phone].some((v) => v?.trim());

const numberOf = (c: Customer) => {
  const digits = c.customer_number?.match(/\d+/);
  return digits ? Number(digits[0]) : -1;
};

const byNumberDesc = (a: Customer, b: Customer) => numberOf(b) - numberOf(a) || a.name.localeCompare(b.name, locale());

function ContactList({ contacts, onChange }: { contacts: CustomerContact[]; onChange: (contacts: CustomerContact[]) => void }) {
  const rows = contacts.length ? contacts : [emptyContact()];
  const update = (i: number, patch: Partial<CustomerContact>) => onChange(rows.map((k, idx) => (idx === i ? { ...k, ...patch } : k)));
  const field = (i: number, key: "name" | "email" | "phone") => ({
    value: rows[i][key] ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => update(i, { [key]: e.target.value || null }),
  });
  return (
    <div className="divide-y divide-line">
      {rows.map((k, i) => (
        <div key={k.id ?? `new-${i}`} className="flex items-start gap-2 py-3 first:pt-0 last:pb-0">
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
            <Input {...field(i, "name")} placeholder={t("Contact person")} aria-label={t("Name")} className="col-span-2" />
            <Input type="email" {...field(i, "email")} placeholder={t("Email")} aria-label={t("Email")} />
            <Input {...field(i, "phone")} placeholder={t("Phone")} aria-label={t("Phone")} />
          </div>
          <div className="-mr-1.5 flex shrink-0 flex-col items-center gap-3 pt-0.5 touch:-mr-3">
            {i === 0 ? (
              <span className="inline-flex size-7 items-center justify-center text-accent touch:size-10" title={t("Main contact")}>
                <Star className="size-3.5 fill-current" />
              </span>
            ) : (
              <IconButton label={t("Make main contact")} onClick={() => onChange([k, ...rows.filter((_, idx) => idx !== i)])}>
                <Star className="size-3.5" />
              </IconButton>
            )}
            <IconButton label={t("Remove contact")} onClick={() => onChange(rows.filter((_, idx) => idx !== i))} disabled={rows.length === 1 && !filled(k)}>
              <X className="size-3.5" />
            </IconButton>
          </div>
        </div>
      ))}
    </div>
  );
}

function Disclosure({
  title,
  parts,
  action,
  open,
  onToggle,
  children,
}: {
  title: string;
  parts: ReactNode[];
  action?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-line">
      <div className="relative flex items-center gap-3 rounded-lg px-3.5 py-3 hover:bg-subtle">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 flex-col gap-0.5 text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-fg/20"
        >
          <span className="text-body font-medium">{title}</span>
          {!open && <Meta className="overflow-hidden text-xs whitespace-nowrap text-muted" parts={parts} />}
        </button>
        {open && action && <span className="relative -my-1">{action}</span>}
        <ChevronDown className={cx("pointer-events-none size-4 shrink-0 text-muted transition-transform", open && "rotate-180")} />
      </div>
      {open && <div className="flex flex-col gap-3 px-3.5 pt-1 pb-3.5">{children}</div>}
    </section>
  );
}

function CustomerSheet({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const toast = useToast();
  const { settings } = useApp();
  const [form, setForm] = useState<Customer>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<"contacts" | "billing" | null>(null);
  useEffect(() => {
    setForm(customer?.id ? customer : { ...EMPTY, country: settings.company_country });
    setOpen(null);
  }, [customer, settings.company_country]);
  const toggle = (section: "contacts" | "billing") => setOpen(open === section ? null : section);
  const contacts = (form.contacts ?? []).filter(filled);
  const set = (patch: Partial<Customer>) => setForm({ ...form, ...patch });
  const text = (key: keyof Customer) => ({
    value: (form[key] as string | null | undefined) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set({ [key]: e.target.value || null } as Partial<Customer>),
  });

  const save = async () => {
    setBusy(true);
    try {
      await api.saveCustomer({ ...form, name: form.name ?? "", contacts: (form.contacts ?? []).filter(filled) });
      toast.success(t("Customer saved"));
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!form.id) return;
    try {
      await api.deleteCustomer(form.id);
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Sheet
      open={customer !== null}
      onClose={onClose}
      title={form.id ? form.name : t("New customer")}
      footer={
        <>
          {form.id && (
            <div className="mr-auto">
              <DeleteButton onConfirm={remove} />
            </div>
          )}
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" loading={busy} onClick={save} disabled={!form.name?.trim()}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        {form.id && (
          <dl className="grid grid-cols-4 gap-3">
            <Fact label={t("Paid")} value={money(form.paid_cents ?? 0, settings.base_currency)} />
            <Fact label={t("Outstanding")} value={<span className={cx((form.open_cents ?? 0) > 0 && "text-warn")}>{money(form.open_cents ?? 0, settings.base_currency)}</span>} />
            <Fact label={t("Invoices")} value={form.invoice_count ?? 0} />
            <Fact label={t("Tracked time")} value={duration(form.tracked_seconds ?? 0)} />
          </dl>
        )}
        {form.id && form.retention_until && (
          <div className={cx("flex items-center gap-3 rounded-lg border px-4 py-3 text-body", retentionEnded(form.retention_until) ? "border-warn/40 text-warn" : "border-line")}>
            <CalendarClock className="size-4 shrink-0 text-muted" />
            <span className="min-w-0 flex-1">
              {retentionEnded(form.retention_until)
                ? t("Retention ended on {date}. You may delete this customer.", { date: date(form.retention_until) })
                : t("Keep records until {date}", { date: date(form.retention_until) })}
            </span>
          </div>
        )}

        <section className="flex flex-col gap-3 rounded-lg bg-subtle px-3.5 py-3">
          <Field label={t("Name / company")}>
            <Input {...text("name")} value={form.name} autoFocus />
          </Field>
          <Field label={t("Street and number")}>
            <Input {...text("address_line1")} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Postcode and town")}>
              <PlaceInput
                key={customer?.id ?? "new"}
                zip={customer?.zip ?? ""}
                city={customer?.city ?? ""}
                onChange={(p) => set({ zip: p.zip || null, city: p.city || null, ...(p.country && { country: p.country }) })}
              />
            </Field>
            <Field label={t("Country")}>
              <CountrySelect value={form.country ?? ""} onChange={(country) => set({ country })} />
            </Field>
          </div>
          <Field label={t("Website")}>
            <Input {...text("website")} />
          </Field>
        </section>

        <Disclosure
          title={t("Contacts")}
          open={open === "contacts"}
          onToggle={() => toggle("contacts")}
          action={
            <Button size="sm" variant="ghost" icon={<Plus className="size-3" />} onClick={() => set({ contacts: [...(form.contacts?.length ? form.contacts : [emptyContact()]), emptyContact()] })}>
              {t("Contact")}
            </Button>
          }
          parts={contacts.length ? [contacts[0].name ?? contacts[0].email ?? contacts[0].phone, contacts.length > 1 && t("+{n} more", { n: contacts.length - 1 })] : [t("No contacts yet")]}
        >
          <ContactList contacts={form.contacts ?? []} onChange={(contacts) => set({ contacts })} />
        </Disclosure>

        <Disclosure
          title={t("Billing")}
          open={open === "billing"}
          onToggle={() => toggle("billing")}
          parts={[
            t("{n} days", { n: form.default_payment_terms ?? settings.default_payment_terms }),
            form.preferred_currency ?? settings.base_currency,
            form.vat_number,
          ]}
        >
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Billing email")} className="col-span-2">
              <Input type="email" {...text("billing_email")} placeholder={t("if different")} />
            </Field>
            <Field label={t("VAT ID")}>
              <Input {...text("vat_number")} />
            </Field>
            <Field label={t("Leitweg-ID")}>
              <Input {...text("leitweg_id")} />
            </Field>
            <Field label={t("Payment terms")}>
              <DaysInput value={form.default_payment_terms ?? ""} placeholder={String(settings.default_payment_terms)} onChange={(v) => set({ default_payment_terms: v ? Number(v) : null })} />
            </Field>
            <Field label={t("Currency")}>
              <CurrencySelect value={form.preferred_currency ?? ""} onChange={(e) => set({ preferred_currency: e.target.value || null })}>
                <option value="">{t("Default")}</option>
              </CurrencySelect>
            </Field>
          </div>
        </Disclosure>

        <Section title={t("Note")}>
          <Textarea {...text("note")} aria-label={t("Note")} />
        </Section>

        {form.id && <Toggle checked={form.is_archived ?? false} onChange={(v) => set({ is_archived: v })} label={t("Archived")} hint={t("Hidden in lists and dropdowns")} />}
      </div>
    </Sheet>
  );
}

type CustomerTab = "active" | "archived";

export default function Customers() {
  const { params, settings } = useApp();
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<CustomerTab>("active");
  const [open, setOpen] = useState<Customer | null>(params.new === "1" ? EMPTY : null);
  const debounced = useDebounced(search);
  const all = useQuery(queries.customers("", true));
  const found = useQuery(queries.customers(debounced, true));
  const thisYear = periodRange("this_year");
  const year = useQuery(queries.analysis(thisYear.from, thisYear.to));
  useDataChanged(() => {
    all.reload();
    found.reload();
    year.reload();
  });

  const opened = useRef<unknown>(null);
  useEffect(() => {
    const c = params.open && opened.current !== params ? all.data?.find((x) => x.id === params.open) : undefined;
    if (!c) return;
    opened.current = params;
    setOpen(c);
  }, [params, all.data]);

  const cur = settings.base_currency;
  const everyone = all.data ?? [];
  const active = everyone.filter((c) => !c.is_archived);
  const shown = (found.data ?? []).filter((c) => Boolean(c.is_archived) === (tab === "archived")).sort(byNumberDesc);
  const a = year.data;
  const yearIncome = (a?.customers ?? []).reduce((s, c) => s + c.revenue_cents, 0);
  const paying = (a?.customers ?? []).filter((c) => c.revenue_cents > 0).length;
  const largest = (a?.customers ?? []).find((c) => c.revenue_cents > 0);
  const withOpen = shown.filter((c) => (c.open_cents ?? 0) > 0);
  const sections: [string | undefined, Customer[]][] =
    tab === "active" && withOpen.length > 0 && withOpen.length < shown.length
      ? [
          [t("Open invoices"), withOpen],
          [t("Other customers"), shown.filter((c) => !withOpen.includes(c))],
        ]
      : [[undefined, shown]];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("Customers")}
        subtitle={t("Contacts for invoices and projects.")}
        primary={{ label: t("New customer"), icon: <Plus className="size-3.5" />, onClick: () => setOpen(EMPTY) }}
      />

      <Focus
        label={t("Income per customer")}
        value={a ? money(paying ? Math.round(yearIncome / paying) : 0, cur) : <Placeholder className="w-[10ch]" />}
        note={t("Average this year")}
        facts={[
          a && largest && {
            label: t("Largest customer"),
            value: (
              <span className="block max-w-64 truncate" title={maskName(largest.name) ?? undefined}>
                {maskName(largest.name)}
              </span>
            ),
          },
          a && { label: t("Avg. time to payment"), value: a.avg_payment_days !== null ? t("{n} days", { n: Math.round(a.avg_payment_days) }) : "–" },
        ]}
      />

      <Tabs
        items={[
          { value: "active", label: t("Active"), count: active.length },
          { value: "archived", label: t("Archived"), count: everyone.length - active.length },
        ]}
        value={tab}
        onChange={setTab}
      />

      <Card className="overflow-hidden">
        <CardSearch value={search} onChange={setSearch} />
        {found.loading && !found.data ? (
          <Skeleton />
        ) : shown.length === 0 ? (
          debounced ? (
            <Empty title={t("No results")} text={t("Adjust your search or filters.")} />
          ) : tab === "archived" ? (
            <Empty icon={<Archive className="size-6" />} title={t("No archived customers")} />
          ) : (
            <Empty icon={<Users className="size-6" />} title={t("No customers yet")} text={t("Customers are used for invoices and for projects in time tracking.")} action={<Button onClick={() => setOpen(EMPTY)}>{t("Create customer")}</Button>} />
          )
        ) : (
          sections.map(([title, rows]) => (
            <ListGroup key={title ?? "all"} title={title}>
              {rows.map((c) => (
                <ListRow
                  key={c.id!}
                  lead={<span className="tabular block min-w-18 text-title font-medium whitespace-nowrap text-muted">{c.customer_number}</span>}
                  title={maskName(c.name)}
                  badge={(c.open_cents ?? 0) > 0 && <Badge tone="warn">{t("{amount} open", { amount: money(c.open_cents ?? 0, cur) })}</Badge>}
                  meta={[maskName(c.city), c.contact && `${maskName(c.contact)}${(c.contacts?.length ?? 0) > 1 ? ` +${c.contacts!.length - 1}` : ""}`]}
                  value={<RetentionValue until={c.retention_until}>{(c.paid_cents ?? 0) > 0 ? money(c.paid_cents ?? 0, cur) : <span className="text-muted">{t("No revenue yet")}</span>}</RetentionValue>}
                  tint={retentionTint(c.retention_until)}
                  onClick={() => setOpen(c)}
                />
              ))}
            </ListGroup>
          ))
        )}
      </Card>
      <CustomerSheet customer={open} onClose={() => setOpen(null)} />
    </div>
  );
}
