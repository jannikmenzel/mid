import { useEffect, type ReactNode } from "react";
import { AlertTriangle, CalendarClock, Info } from "lucide-react";
import { useQuery, useDataChanged, date, money, Badge, Button, Card, CategoryDot, Empty, InfoDialog, Skeleton, cx, useToast, locale, t, maskName, maskText, ListGroup, ListRow } from "@mid/ui";
import type { ForecastItem } from "../lib/api";
import { useApp } from "../lib/nav";
import { queries } from "../lib/queries";
import { Focus, groupBy, monthLabel } from "./layout";

const hrs = (h: number) => `${h.toLocaleString(locale(), { maximumFractionDigits: 1 })} ${t("hrs")}`;

const KIND_LABELS: Record<ForecastItem["kind"], string> = {
  open_invoice: t("Open invoice"),
  draft: t("Draft"),
  unbilled: t("Unbilled time"),
  project: t("Project budget"),
  recurring_expense: t("Recurring expense"),
};

function InfoSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-0.5 text-body font-medium text-fg">{title}</h3>
      <p>{children}</p>
    </section>
  );
}

function Line({ label, hint, value, sign: rawSign, total }: { label: string; hint: string; value: number; sign?: "+" | "−"; total?: boolean }) {
  const sign = value !== 0 ? rawSign : undefined;
  return (
    <div className={cx("flex items-center justify-between gap-4 px-4 py-3 text-body", total && "bg-subtle font-medium")}>
      <div className="min-w-0">
        <div className="truncate">{label}</div>
        <div className="truncate text-xs font-normal text-muted">{hint}</div>
      </div>
      <span className={cx("tabular shrink-0 whitespace-nowrap", sign === "+" && "text-pos", sign === "−" && "text-neg")}>
        {sign && `${sign} `}
        {money(value)}
      </span>
    </div>
  );
}

export function TaxForecast({ year }: { year: number }) {
  const { go } = useApp();
  const toast = useToast();
  const forecast = useQuery(queries.taxForecast(year));
  useDataChanged(forecast.reload);

  useEffect(() => {
    if (forecast.error) toast.error(forecast.error);
  }, [forecast.error]);

  const f = forecast.data?.year === year ? forecast.data : null;
  if (!f) return <Skeleton rows={6} />;
  const o = f.outlook;
  const hasWarning = f.warnings.some((w) => w.level === "warn");
  const flows = [...f.items.map((it) => ({ ...it, out: false })), ...f.expenses.map((it) => ({ ...it, out: true }))].sort((a, b) => a.date.localeCompare(b.date));

  if (!f.active) {
    return (
      <Card>
        <div className="p-5">
          <h2 className="text-body font-medium">{t("Year-end forecast {year}", { year })}</h2>
          <p className="text-body text-muted">{t("This year is over. All figures are in the tax return.")}</p>
        </div>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Focus
        label={o.balance_cents >= 0 ? t("Expected additional payment") : t("Expected refund")}
        value={money(Math.abs(o.balance_cents))}
        tone={o.balance_cents > 0 ? "neg" : o.balance_cents < 0 ? "pos" : undefined}
        facts={[
          o.set_aside_cents > 0 && { label: t("Set aside per month"), value: money(o.set_aside_cents) },
          o.marginal_rate > 0 && { label: t("Tax on another {step} profit", { step: money(100_000) }), value: `≈ ${money(Math.round(o.marginal_rate * 100_000))}` },
        ]}
        footer={
          (f.warnings.length > 0 || f.projects_without_end.length > 0) && (
            <div className="flex flex-col gap-2">
              {f.warnings.length > 0 && (
                <div className={cx("divide-y divide-line rounded-md text-xs leading-relaxed", hasWarning ? "bg-warn/10" : "bg-subtle")}>
                  {f.warnings.map((w, i) => (
                    <p key={i} className="flex items-start gap-2 px-3 py-2">
                      {w.level === "warn" ? <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" /> : <Info className="mt-0.5 size-3.5 shrink-0 text-muted" />}
                      {maskText(w.text)}
                    </p>
                  ))}
                </div>
              )}
              {f.projects_without_end.length > 0 && (
                <div className="flex items-center gap-3 rounded-md bg-subtle px-3 py-2 text-xs leading-relaxed">
                  <CalendarClock className="size-3.5 shrink-0 text-muted" />
                  <span className="flex-1">{t("No expected end for {names}. The forecast assumes 31 Dec.", { names: f.projects_without_end.join(", ") })}</span>
                  <Button size="sm" onClick={() => go("tracker")}>
                    {t("Add duration")}
                  </Button>
                </div>
              )}
            </div>
          )
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("Profit")} className="overflow-hidden">
          <div className="divide-y divide-line">
            <Line label={t("Income so far")} hint={t("Invoices already paid")} value={o.booked_income_cents} />
            <Line label={t("Expected income")} hint={t("Open invoices, time and budgets")} value={o.expected_income_cents} sign="+" />
            <Line label={t("Expenses")} hint={t("Deductible share incl. home office allowance")} value={o.expenses_cents + o.home_office_cents} sign="−" />
            <Line label={t("Profit")} hint={t("Income minus expenses")} value={o.profit_cents} total />
          </div>
        </Card>
        <Card title={t("Tax")} className="overflow-hidden">
          <div className="divide-y divide-line">
            <Line label={t("Taxable income")} hint={t("Profit plus other income, minus deductions")} value={o.taxable_income_cents} />
            <Line label={t("Expected tax")} hint={t("Income tax, solidarity surcharge, church tax")} value={o.tax_total_cents} />
            <Line label={t("Already paid")} hint={t("Wage tax and prepayments")} value={o.withheld_cents + o.prepayments_cents} sign="−" />
            <Line label={o.balance_cents >= 0 ? t("Expected additional payment") : t("Expected refund")} hint={t("Tax minus amounts already paid")} value={Math.abs(o.balance_cents)} total />
          </div>
        </Card>
      </div>

      <Card
        className="overflow-hidden"
        title={t("Expected income and deductible expenses until year end")}
        actions={
          flows.length > 0 && (
            <span className="tabular flex gap-3 text-xs">
              {o.expected_income_cents > 0 && <span className="text-pos">+ {money(o.expected_income_cents)}</span>}
              {o.expected_expense_cents > 0 && <span className="text-neg">− {money(o.expected_expense_cents)}</span>}
            </span>
          )
        }
      >
        {flows.length === 0 ? (
          <Empty title={t("No expected payments")} text={t("Open invoices, unbilled time and project budgets appear here.")} />
        ) : (
          groupBy(flows, (it) => it.date.slice(0, 7)).map(([month, rows]) => (
            <ListGroup key={month} title={monthLabel(month)}>
              {rows.map((it, i) => (
                <ListRow
                  key={i}
                  marker={<CategoryDot color={it.out ? "var(--neg)" : "var(--pos)"} />}
                  title={it.label}
                  badge={it.detail && <Badge className="tabular font-normal">{maskText(it.detail)}</Badge>}
                  meta={[date(it.date), maskName(it.customer), KIND_LABELS[it.kind]]}
                  value={<span className={it.out ? "text-neg" : "text-pos"}>{it.out ? "−" : "+"} {money(it.amount_cents)}</span>}
                />
              ))}
            </ListGroup>
          ))
        )}
      </Card>

      {f.plans.length > 0 && (
        <Card
          className="overflow-hidden"
          title={t("Project plan")}
          actions={
            <InfoDialog title={t("Calculation basis")}>
              <InfoSection title={t("Remaining effort")}>{t("The estimated hour budget of the project less the working time recorded so far.")}</InfoSection>
              <InfoSection title={t("Distribution")}>
                {t("The remaining effort is distributed evenly across the weeks up to the planned project end. Time already recorded in the current week counts towards that week's target, so time recorded as planned does not change the forecast for other months. Working ahead reduces the effort in the following weeks, a backlog increases it.")}
              </InfoSection>
              <InfoSection title={t("Capacity")}>
                {f.weekly_hours_limit > 0
                  ? t("All active projects, including non-billable ones, share the configured weekly working time of at most {limit}. If demand exceeds this capacity, it is reduced proportionally and moved to later weeks. Projects that are therefore completed after their planned end are highlighted.", { limit: hrs(f.weekly_hours_limit) })
                  : t("No weekly working time is configured. The forecast therefore assumes unlimited capacity.")}
              </InfoSection>
              <InfoSection title={t("Invoicing")}>
                {t("Hourly projects are invoiced monthly at the end of the month, with the final invoice issued on completion. Recorded time that has not yet been billed is included in the current month's invoice. Fixed-price projects are invoiced on completion for the outstanding amount.")}
              </InfoSection>
              <InfoSection title={t("Payment")}>
                {t("If a customer has paid at least two invoices, the median payment period of their most recent invoices is applied. Otherwise, the customer's payment terms or the default payment terms from the settings apply.")}
              </InfoSection>
              <InfoSection title={t("Limitations")}>{t("Public holidays and vacation periods are currently not taken into account.")}</InfoSection>
            </InfoDialog>
          }
        >
          <ListGroup>
            {f.plans.map((p, i) => (
              <ListRow
                key={i}
                title={p.name}
                badge={p.delayed && <Badge tone="warn">{t("Later than planned")}</Badge>}
                meta={[
                  maskName(p.customer),
                  p.weekly_hours > 0 && t("{hours} per week", { hours: hrs(p.weekly_hours) }),
                  p.finish ? t("done by {date}", { date: date(p.finish) }) : p.end && t("planned until {date}", { date: date(p.end) }),
                ]}
                value={t("{hours} left", { hours: hrs(p.remaining_hours) })}
              />
            ))}
          </ListGroup>
        </Card>
      )}
    </div>
  );
}
