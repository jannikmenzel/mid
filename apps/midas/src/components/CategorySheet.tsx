import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { date, money, monthLabel, t, useDataChanged, Amount, Button, CategoryDot, FIGURE_LG, Kpi, Meter, Placeholder, Sheet, Skeleton, useBackClose, useEscape } from "@mid/ui";
import { api, type Account, type Category, type CategoryFlow, type Transaction, type TransactionFilter } from "../lib/api";
import { translated } from "../lib/labels";
import { useApp } from "../lib/nav";
import { categoryMonths, chartStep, groupMonths, topCounterparties, withoutRefunds, type CategoryStat, type MonthValue } from "../lib/stats";
import { TransactionSheet, type TransactionTarget } from "./TransactionSheet";

export type Side = "income" | "expense";

export interface CategoryTarget {
  stat: CategoryStat;
  side: Side;
}

const PAGE = 1000;
const RECENT = 20;

async function loadAll(filter: TransactionFilter): Promise<Transaction[]> {
  const items: Transaction[] = [];
  for (;;) {
    const page = await api.listTransactions({ ...filter, limit: PAGE, offset: items.length });
    items.push(...page.items);
    if (page.items.length < PAGE || items.length >= page.total_count) return items;
  }
}

function useCategoryTransactions(target: CategoryTarget | null, period: { from: string; to: string }, withoutFixed: boolean): Transaction[] | null {
  const [items, setItems] = useState<Transaction[] | null>(null);
  const request = useRef(0);
  const id = target?.stat.id ?? null;
  const side = target?.side ?? null;

  const load = useCallback(() => {
    if (!side) return;
    const current = ++request.current;
    const done = (list: Transaction[]) => current === request.current && setItems(side === "income" ? withoutRefunds(list) : list);
    loadAll({ ...(id ? { category_ids: [id] } : { uncategorized: true }), kinds: [side === "income" ? "in" : "out"], from: period.from, to: period.to, without_fixed_costs: withoutFixed })
      .then(done)
      .catch(() => done([]));
  }, [id, side, period.from, period.to, withoutFixed]);
  useEffect(() => {
    setItems(null);
    load();
  }, [load]);
  useDataChanged(load);
  return items;
}

const cents = (value: number) => money(Math.round(value));
const percent = (share: number) => `${Math.round(share * 100)} %`;

function periodLabel(key: string) {
  const [year, part] = key.split("-");
  return !part ? year : part.startsWith("Q") ? `${part} ${year}` : monthLabel(key);
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="text-xs text-muted">{title}</h3>
      {children}
    </section>
  );
}

function Summary({ stat, side, items }: { stat: CategoryStat; side: Side; items: Transaction[] | null }) {
  return (
    <>
      <div className="surface flex flex-col gap-1 rounded-[10px] border border-line bg-panel p-4 touch:rounded-xl">
        <span className="text-xs text-muted">{t("Total")}</span>
        <span className={FIGURE_LG}>{cents(stat.total)}</span>
        <span className="mt-2 flex items-center gap-3">
          <Meter value={stat.share * 100} color={stat.color ?? "var(--muted)"} label={t("Share")} />
          <span className="tabular shrink-0 text-xs text-muted">
            {t(side === "income" ? "{share} of all income" : "{share} of all spending", { share: percent(stat.share) })}
          </span>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Kpi label={t("avg. per month")} value={cents(stat.avg)} sub={t("± {amount} swing", { amount: cents(stat.stdev) })} />
        <Kpi
          label={t("Transactions")}
          value={items ? items.length : <Placeholder className="w-[4ch]" />}
          sub={items && items.length > 0 ? t("avg. {amount} each", { amount: cents(stat.total / items.length) }) : "\u00a0"}
        />
      </div>
    </>
  );
}

function Periods({ values, color }: { values: MonthValue[]; color: string | null }) {
  const step = chartStep(values.length);
  const rows = groupMonths(values, step);
  const max = Math.max(1, ...rows.map((r) => r.cents));
  return (
    <Section title={step === "year" ? t("Per year") : step === "quarter" ? t("Per quarter") : t("Per month")}>
      <ul className="flex flex-col gap-1.5">
        {rows.map((r) => (
          <li key={r.month} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-3 text-body">
            <span className="truncate text-xs text-muted">{periodLabel(r.month)}</span>
            <span className="track relative h-1.5 rounded-full bg-line">
              {r.cents > 0 && (
                <span
                  className="grain-fill absolute inset-y-0 left-0 rounded-full"
                  style={{ width: `${(r.cents / max) * 100}%`, minWidth: 6, backgroundColor: color ?? "var(--muted)" }}
                />
              )}
            </span>
            <span className="tabular min-w-20 text-right">{money(r.cents)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Subcategories({ stat, side, onOpen }: { stat: CategoryStat; side: Side; onOpen?: (target: CategoryTarget) => void }) {
  if (!stat.subs.some((s) => !s.direct)) return null;
  return (
    <Section title={t("Subcategories")}>
      <ul className="divide-y divide-line rounded-md border border-line">
        {stat.subs.map((s) => {
          const body = (
            <>
              <CategoryDot color={s.direct ? null : (s.color ?? stat.color)} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body">{s.direct ? t("Without subcategory") : s.name ? translated(s.name, s.builtin) : t("Uncategorized")}</span>
                <span className="text-xs text-muted">{percent(stat.total ? s.total / stat.total : 0)}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end">
                <span className="tabular text-body">{cents(s.avg)}</span>
                <span className="text-xs text-muted">{t("avg. per month")}</span>
              </span>
            </>
          );
          const row = "flex w-full items-center gap-3 px-3 py-2 text-left";
          return (
            <li key={s.direct ? "" : (s.id ?? "")}>
              {s.direct || !onOpen ? (
                <div className={row}>{body}</div>
              ) : (
                <button type="button" onClick={() => onOpen({ stat: s, side })} className={`${row} hover:bg-subtle`}>
                  {body}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function TopCounterparties({ side, items }: { side: Side; items: Transaction[] | null }) {
  return (
    <Section title={side === "income" ? t("Biggest payers") : t("Biggest payees")}>
      {!items ? (
        <Skeleton rows={3} />
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {topCounterparties(items, 5).map((c) => (
            <li key={c.name ?? ""} className="flex items-center gap-3 px-3 py-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body">{c.name ?? t("No name available")}</span>
                <span className="text-xs text-muted">{t("{n} transactions", { n: c.count })}</span>
              </span>
              <span className="tabular shrink-0 text-right text-body">{money(c.cents)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Latest({ items, onOpen }: { items: Transaction[] | null; onOpen: (tx: Transaction) => void }) {
  return (
    <Section title={t("Latest transactions")}>
      {!items ? (
        <Skeleton rows={4} />
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {items.slice(0, RECENT).map((tx) => (
            <li key={tx.id}>
              <button
                type="button"
                onClick={() => onOpen(tx)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 text-left text-body hover:bg-subtle md:grid-cols-[auto_minmax(0,1fr)_auto] md:py-1.5"
              >
                <span className="tabular text-muted max-md:hidden">{date(tx.date)}</span>
                <span className="min-w-0">
                  <span className="block truncate">{tx.name || tx.counterparty || tx.purpose}</span>
                  <span className="tabular block text-xs text-muted md:hidden">{date(tx.date)}</span>
                </span>
                <Amount cents={tx.amount_cents} className="text-right" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function CategorySheet({
  target,
  months,
  flow,
  period,
  withoutFixed = false,
  accounts,
  categories,
  onOpen,
  onBack,
  onClose,
}: {
  target: CategoryTarget | null;
  months: string[];
  flow: CategoryFlow[];
  period: { from: string; to: string };
  withoutFixed?: boolean;
  accounts: Account[];
  categories: Category[];
  onOpen?: (target: CategoryTarget) => void;
  onBack?: () => void;
  onClose: () => void;
}) {
  const { go } = useApp();
  const items = useCategoryTransactions(target, period, withoutFixed);
  const back = target !== null && onBack !== undefined;
  useEscape(back, () => onBack?.());
  useBackClose(back, () => onBack?.());
  const [open, setOpen] = useState<TransactionTarget>(null);
  const stat = target?.stat;
  const name = stat?.name ? translated(stat.name, stat.builtin) : t("Uncategorized");

  const showAll = () => {
    if (!target) return;
    onClose();
    go("transactions", { ...(target.stat.id ? { category: target.stat.id } : { uncategorized: "1" }), direction: target.side === "income" ? "in" : "out", ...period });
  };

  return (
    <>
      <Sheet
        open={target !== null}
        onClose={onClose}
        title={
          <span className="flex min-w-0 items-center gap-2">
            <CategoryDot color={stat?.color ?? null} />
            {stat?.parent && (
              <>
                {onBack ? (
                  <button type="button" onClick={onBack} className="shrink-0 text-muted hover:text-fg">
                    {stat.parent.name ? translated(stat.parent.name, stat.parent.builtin) : t("Uncategorized")}
                  </button>
                ) : (
                  <span className="shrink-0 text-muted">{stat.parent.name ? translated(stat.parent.name, stat.parent.builtin) : t("Uncategorized")}</span>
                )}
                <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
              </>
            )}
            <span className="truncate">{name}</span>
          </span>
        }
        footer={
          <Button variant="primary" onClick={showAll}>
            {t("All transactions")}
          </Button>
        }
      >
        {target && (
          <div className="flex flex-col gap-4">
            <Summary stat={target.stat} side={target.side} items={items} />
            <Periods values={categoryMonths(flow, months, target.stat.id, target.side)} color={target.stat.color} />
            <Subcategories stat={target.stat} side={target.side} onOpen={onOpen} />
            <TopCounterparties side={target.side} items={items} />
            <Latest items={items} onOpen={setOpen} />
          </div>
        )}
      </Sheet>
      <TransactionSheet target={open} accounts={accounts} categories={categories} onClose={() => setOpen(null)} />
    </>
  );
}
