import { useState } from "react";
import { CalendarClock, ChevronDown } from "lucide-react";
import { date, money, periodLabel, todayIso, t, locale, useDataChanged, useQuery, Amount, Card, CHART_TIP, cx, Empty, ErrorNote, Skeleton, Swatch, TipRow } from "@mid/ui";
import type { DividendItem, DividendMonth, DividendStatus } from "../lib/api";
import { queries } from "../lib/queries";
import { percent, price, quantity } from "../lib/units";
import { Stat, StatRow } from "./Stats";

const STATUS: Record<DividendStatus, { label: string; color: string }> = {
  received: { label: t("Received"), color: "var(--pos)" },
  projected: { label: t("Expected"), color: "repeating-linear-gradient(135deg, var(--pos) 0 2px, color-mix(in srgb, var(--pos) 30%, var(--panel)) 2px 4px)" },
};

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(locale(), { month: "short" }).format(new Date(y, m - 1, 1));
}

export function trimMonths(months: DividendMonth[]): DividendMonth[] {
  const paid = (m: DividendMonth) => m.received_cents + m.projected_cents > 0;
  const first = months.findIndex(paid);
  const last = months.length - 1 - [...months].reverse().findIndex(paid);
  return first < 0 ? [] : months.slice(first, last + 1);
}

export function calendarYears(months: DividendMonth[]): { year: string; months: DividendMonth[] }[] {
  const years = [...new Set(months.map((m) => m.month.slice(0, 4)))];
  return years.map((year) => {
    const known = months.filter((m) => m.month.startsWith(year));
    const quarter = (m: DividendMonth) => Math.floor((Number(m.month.slice(5)) - 1) / 3);
    const first = quarter(known[0]) * 3;
    const count = (quarter(known[known.length - 1]) + 1) * 3 - first;
    const cells = Array.from({ length: count }, (_, i) => {
      const month = `${year}-${String(first + i + 1).padStart(2, "0")}`;
      return known.find((m) => m.month === month) ?? { month, received_cents: 0, projected_cents: 0 };
    });
    return { year, months: cells };
  });
}

function MonthBars({ months }: { months: DividendMonth[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const current = todayIso().slice(0, 7);
  const max = Math.max(1, ...months.map((m) => m.received_cents + m.projected_cents));
  const parts = (m: DividendMonth) => (Object.keys(STATUS) as DividendStatus[]).map((s) => [s, m[`${s}_cents`]] as const).filter(([, v]) => v > 0);
  const total = (m: DividendMonth) => m.received_cents + m.projected_cents;
  const label = (m: DividendMonth) => cx("text-2xs", m.month === current ? "font-medium text-fg" : "text-muted");
  const active = hover === null ? null : months[hover];
  const tipLeft = hover !== null && (hover + 0.5) / months.length > 0.5;
  return (
    <div className="flex flex-col gap-3">
      <div className="relative flex h-36 gap-1 max-sm:hidden" role="img" aria-label={t("Dividends per month")} onPointerLeave={() => setHover(null)}>
        {months.map((m, i) => (
          <div key={m.month} className={cx("flex min-w-0 flex-1 flex-col gap-1 rounded-md", hover === i && "bg-subtle")} onPointerEnter={() => setHover(i)}>
            <div className="flex min-h-0 flex-1 flex-col justify-end">
              <div className="flex flex-col-reverse overflow-hidden rounded-t-sm" style={{ height: `${(total(m) / max) * 100}%` }}>
                {parts(m).map(([status, v]) => (
                  <span key={status} className="w-full" style={{ flexGrow: v, background: STATUS[status].color }} />
                ))}
              </div>
            </div>
            <span className={cx("truncate text-center", label(m), hover === i && "font-semibold text-fg")}>{monthLabel(m.month)}</span>
          </div>
        ))}
        {active && hover !== null && (
          <div
            className={CHART_TIP}
            style={tipLeft ? { right: `calc(${(1 - hover / months.length) * 100}% + 6px)` } : { left: `calc(${((hover + 1) / months.length) * 100}% + 6px)` }}
          >
            <div className="mb-1 font-medium">{periodLabel(active.month, true)}</div>
            {(Object.keys(STATUS) as DividendStatus[]).map((s) => (
              <TipRow key={s} label={STATUS[s].label} value={money(active[`${s}_cents`])} marker={<Swatch color={STATUS[s].color} />} />
            ))}
            <div className="mt-1 border-t border-line pt-1 font-medium">
              <TipRow label={t("Total")} value={money(total(active))} />
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-4 sm:hidden">
        {calendarYears(months).map(({ year, months: cells }) => (
          <section key={year} className="flex flex-col gap-2">
            <h3 className="text-xs font-medium text-muted">{year}</h3>
            <ul className="grid grid-cols-3 gap-2" aria-label={`${t("Dividends per month")} ${year}`}>
              {cells.map((m) => (
                <li key={m.month} className={cx("flex h-16 min-w-0 flex-col rounded-md border p-2", total(m) > 0 && "bg-subtle", m.month === current ? "border-muted" : "border-line")}>
                  <span className={label(m)}>{monthLabel(m.month)}</span>
                  {total(m) > 0 && (
                    <>
                      <span className="tabular truncate text-xs font-medium">{money(total(m))}</span>
                      <span className="mt-auto flex h-1 overflow-hidden rounded-full">
                        {parts(m).map(([status, v]) => (
                          <span key={status} style={{ flexGrow: v, background: STATUS[status].color }} />
                        ))}
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {(Object.keys(STATUS) as DividendStatus[]).map((s) => (
          <span key={s} className="flex items-center gap-1.5">
            <span className="size-2 rounded-[3px]" style={{ background: STATUS[s].color }} />
            {STATUS[s].label}
          </span>
        ))}
      </div>
    </div>
  );
}

function ItemRow({ item }: { item: DividendItem }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5 md:px-4">
      <span className="w-16 shrink-0 text-xs text-muted sm:w-20">{date(item.date)}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-medium">{item.name}</span>
        {item.per_share_micros !== null && item.quantity !== null && (
          <span className="tabular block truncate text-xs text-muted">
            {quantity(item.quantity)} × {price(item.per_share_micros)}
          </span>
        )}
      </span>
      <Amount cents={item.amount_cents} className="shrink-0 text-right text-body sm:w-24" />
    </li>
  );
}

export function Dividends() {
  const calendar = useQuery(queries.dividends(12));
  const [showReceived, setShowReceived] = useState(false);
  useDataChanged(calendar.reload);
  const c = calendar.data;
  if (!c)
    return (
      <Card title={t("Dividends")}>
        {calendar.error ? (
          <div className="p-4">
            <ErrorNote message={calendar.error} />
          </div>
        ) : (
          <Skeleton rows={4} />
        )}
      </Card>
    );
  const months = trimMonths(c.months);
  const upcoming = c.items.filter((i) => i.status !== "received");
  const received = c.items.filter((i) => i.status === "received").reverse();
  return (
    <div className="flex flex-col gap-4">
      <Card title={t("Dividends")}>
        <StatRow>
          <Stat label={t("Last 12 months")} value={money(c.received_cents)} />
          <Stat label={t("Next 12 months")} value={money(c.expected_cents)} />
          <Stat label={t("Dividend yield")} value={c.yield_pct === null ? "–" : percent(c.yield_pct, false)} />
        </StatRow>
        {months.length > 0 && (
          <div className="border-t border-line p-4">
            <MonthBars months={months} />
          </div>
        )}
      </Card>
      <Card title={t("Upcoming")}>
        {upcoming.length === 0 ? (
          <Empty
            icon={<CalendarClock className="size-6" />}
            title={t("No dividends expected")}
            text={t("Midas expects dividends once a position has paid, or the price service knows its past dividends.")}
          />
        ) : (
          <ul className="divide-y divide-line">
            {upcoming.map((i, n) => (
              <ItemRow key={`${i.security_id}-${i.date}-${n}`} item={i} />
            ))}
          </ul>
        )}
        {received.length > 0 && (
          <div className="border-t border-line">
            <button type="button" onClick={() => setShowReceived(!showReceived)} aria-expanded={showReceived} className="flex w-full items-center gap-2 px-4 py-2 text-xs text-muted hover:text-fg">
              <ChevronDown className={cx("size-3.5 transition-transform", showReceived && "rotate-180")} />
              {t("Received ({n})", { n: received.length })}
            </button>
            {showReceived && (
              <ul className="divide-y divide-line">
                {received.map((i, n) => (
                  <ItemRow key={`${i.security_id}-${i.date}-${n}`} item={i} />
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
