import { type CategoryFlow, type MonthFlow } from "./api";


export interface MonthValue {
  month: string;
  cents: number;
}

export interface Spread {
  avg: number;
  min: MonthValue;
  max: MonthValue;
  stdev: number;
}

export interface Summary {
  income: Spread | null;
  expense: Spread | null;
  rate: number | null;
}

export interface CategoryStat {
  id: string | null;
  name: string | null;
  color: string | null;
  builtin: boolean;
  total: number;
  avg: number;
  share: number;
  stdev: number;
  subs: CategoryStat[];
  direct: boolean;
  parent?: { name: string | null; builtin: boolean };
}

export const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const end = to.split("-").map(Number);
  while (y < end[0] || (y === end[0] && m <= end[1])) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

function lastFullMonth(now: Date): string {
  return monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
}

export function statsMonths(now: Date, firstMonth: string | null): string[] {
  return firstMonth ? monthRange(firstMonth, lastFullMonth(now)) : [];
}

export type ChartStep = "month" | "quarter" | "year";

export interface FlowRow {
  month: string;
  revenue_cents: number;
  expenses_cents: number;
  profit_cents: number;
}

export function chartStep(months: number): ChartStep {
  return months > 96 ? "year" : months > 36 ? "quarter" : "month";
}

function bucket(month: string, step: ChartStep): string {
  const [y, m] = month.split("-");
  return step === "year" ? y : step === "quarter" ? `${y}-Q${Math.ceil(Number(m) / 3)}` : month;
}

export function groupFlow(rows: FlowRow[], step: ChartStep): FlowRow[] {
  if (step === "month") return rows;
  const groups = new Map<string, FlowRow[]>();
  for (const row of rows) {
    const key = bucket(row.month, step);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups].map(([key, list]) => {
    const avg = (pick: (r: FlowRow) => number) => Math.round(list.reduce((s, r) => s + pick(r), 0) / list.length);
    return { month: key, revenue_cents: avg((r) => r.revenue_cents), expenses_cents: avg((r) => r.expenses_cents), profit_cents: avg((r) => r.profit_cents) };
  });
}

export function lastMonths(n: number, now: Date): { from: string; to: string } {
  return { from: monthKey(new Date(now.getFullYear(), now.getMonth() - n, 1)), to: lastFullMonth(now) };
}

export function spread(values: MonthValue[]): Spread | null {
  if (values.length === 0) return null;
  const n = values.length;
  const avg = values.reduce((s, v) => s + v.cents, 0) / n;
  const stdev = Math.sqrt(values.reduce((s, v) => s + (v.cents - avg) ** 2, 0) / n);
  const min = values.reduce((a, b) => (b.cents < a.cents ? b : a));
  const max = values.reduce((a, b) => (b.cents > a.cents ? b : a));
  return { avg, min, max, stdev };
}

export function savingsRate(income: number, expense: number): number | null {
  return income > 0 ? (income - expense) / income : null;
}

export function summarize(flow: MonthFlow[], months: string[]): Summary {
  const byMonth = new Map(flow.map((f) => [f.month, f]));
  const rows = months.map((month) => {
    const f = byMonth.get(month);
    return { month, income: f?.income_cents ?? 0, expense: f?.expense_cents ?? 0 };
  });
  const income = rows.reduce((s, r) => s + r.income, 0);
  const expense = rows.reduce((s, r) => s + r.expense, 0);
  return {
    income: spread(rows.map((r) => ({ month: r.month, cents: r.income }))),
    expense: spread(rows.map((r) => ({ month: r.month, cents: r.expense }))),
    rate: savingsRate(income, expense),
  };
}

type Group = { id: string | null; name: string | null; color: string | null; builtin: boolean; byMonth: Map<string, number> };

function addTo(groups: Map<string, Group>, key: string, head: Omit<Group, "byMonth">, month: string, cents: number) {
  const g = groups.get(key) ?? { ...head, byMonth: new Map<string, number>() };
  g.byMonth.set(month, (g.byMonth.get(month) ?? 0) + cents);
  groups.set(key, g);
}

const sum = (g: Group) => [...g.byMonth.values()].reduce((a, b) => a + b, 0);

export function categoryStats(flow: CategoryFlow[], months: string[], side: "income" | "expense"): CategoryStat[] {
  const inRange = new Set(months);
  const groups = new Map<string, Group>();
  const subs = new Map<string, Map<string, Group>>();
  for (const f of flow) {
    const cents = side === "income" ? f.income_cents : f.expense_cents;
    if (!inRange.has(f.month) || cents === 0) continue;
    const key = f.id ?? "";
    const head = { id: f.id, name: f.name, color: f.color, builtin: f.builtin };
    addTo(groups, key, head, f.month, cents);
    const inner = subs.get(key) ?? new Map<string, Group>();
    if (f.sub_id) addTo(inner, f.sub_id, { id: f.sub_id, name: f.sub_name, color: f.sub_color, builtin: f.sub_builtin }, f.month, cents);
    else addTo(inner, "", head, f.month, cents);
    subs.set(key, inner);
  }
  const all = [...groups.values()].reduce((s, g) => s + sum(g), 0);
  const stat = (g: Group, direct: boolean, children: CategoryStat[]): CategoryStat => {
    const s = spread(months.map((month) => ({ month, cents: g.byMonth.get(month) ?? 0 })))!;
    const total = sum(g);
    return { id: g.id, name: g.name, color: g.color, builtin: g.builtin, total, avg: s.avg, share: all ? total / all : 0, stdev: s.stdev, subs: children, direct };
  };
  const byTotal = (a: CategoryStat, b: CategoryStat) => b.total - a.total;
  return [...groups]
    .map(([key, g]) => {
      const inner = subs.get(key)!;
      const nested = [...inner.keys()].some((k) => k !== "");
      const children = nested
        ? [
            ...[...inner]
              .filter(([k]) => k !== "")
              .map(([, c]) => ({ ...stat(c, false, []), parent: { name: g.name, builtin: g.builtin } }))
              .sort(byTotal),
            ...(inner.has("") ? [stat(inner.get("")!, true, [])] : []),
          ]
        : [];
      return stat(g, false, children);
    })
    .sort(byTotal);
}

export interface AccountPart {
  key: string;
  label: string;
  value: number;
}

export function accountParts(accounts: { id: string; name: string; value_cents: number }[], archived: Set<string>): { assets: AccountPart[]; debts: AccountPart[] } {
  const parts = accounts.filter((a) => !archived.has(a.id) && a.value_cents !== 0).map((a) => ({ key: a.id, label: a.name, value: a.value_cents }));
  return { assets: parts.filter((p) => p.value > 0), debts: parts.filter((p) => p.value < 0).sort((a, b) => a.value - b.value) };
}

export function categoryMonths(flow: CategoryFlow[], months: string[], id: string | null, side: "income" | "expense"): MonthValue[] {
  const byMonth = new Map<string, number>();
  for (const f of flow) {
    if (id === null ? f.id !== null : f.id !== id && f.sub_id !== id) continue;
    byMonth.set(f.month, (byMonth.get(f.month) ?? 0) + (side === "income" ? f.income_cents : f.expense_cents));
  }
  return months.map((month) => ({ month, cents: byMonth.get(month) ?? 0 })).reverse();
}

export interface CounterpartyTotal {
  name: string | null;
  cents: number;
  count: number;
}

export function topCounterparties(items: { name: string | null; counterparty: string | null; amount_cents: number }[], n: number): CounterpartyTotal[] {
  const groups = new Map<string, CounterpartyTotal>();
  for (const tx of items) {
    const name = tx.name || tx.counterparty || null;
    const key = name ?? "";
    const g = groups.get(key) ?? { name, cents: 0, count: 0 };
    groups.set(key, { name, cents: g.cents + Math.abs(tx.amount_cents), count: g.count + 1 });
  }
  return [...groups.values()].sort((a, b) => b.cents - a.cents).slice(0, n);
}

export function withoutRefunds<T extends { category_id: string | null; refund_peer_id: string | null }>(items: T[]): T[] {
  return items.filter((tx) => tx.refund_peer_id === null && tx.category_id !== "refunds");
}

export function liveStat(stat: CategoryStat, list: CategoryStat[] | null): CategoryStat {
  if (!list) return stat;
  const all = list.flatMap((c) => [c, ...c.subs.filter((s) => !s.direct)]);
  return all.find((c) => c.id === stat.id && !c.direct) ?? { ...stat, total: 0, avg: 0, share: 0, stdev: 0 };
}

export function groupMonths(values: MonthValue[], step: ChartStep): MonthValue[] {
  if (step === "month") return values;
  const groups = new Map<string, number>();
  for (const v of values) {
    const key = bucket(v.month, step);
    groups.set(key, (groups.get(key) ?? 0) + v.cents);
  }
  return [...groups].map(([month, cents]) => ({ month, cents }));
}
