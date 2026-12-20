import { isoDate, periodRange, type Query } from "@mid/ui";
import { api, type AllocationKey, type Range, type TaxonomyKey } from "./api";

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

export const IMPORTS_PAGE_SIZE = 5;

export async function syncableBanks() {
  const [available, list] = await Promise.all([api.fintsAvailable(), api.bankConnections()]);
  return available ? list.filter((c) => c.kind === "fints" && c.accounts.length > 0) : [];
}

export function cashflowStart(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() - 11, 1);
}

export function recentRange(back = 0, now = new Date()): { from: string; to: string } {
  const day = (offset: number) => isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset));
  return { from: day(27 + back * 28), to: day(back * 28) };
}

export const queries = {
  accounts: () => ({ key: "accounts", fn: () => api.listAccounts() }),
  categories: () => ({ key: "categories", fn: () => api.listCategories() }),
  rules: () => ({ key: "rules", fn: () => api.listRules() }),
  imports: () => ({ key: "imports", fn: () => api.listImportsPage(IMPORTS_PAGE_SIZE, 0) }),
  syncableBanks: () => ({ key: "syncable_banks", fn: syncableBanks }),
  wealthfolio: () => ({ key: "wealthfolio_info", fn: () => api.wealthfolioInfo() }),
  netWorth: () => ({ key: "net_worth", fn: () => api.netWorth() }),
  reserve: () => ({ key: "emergency_fund", fn: () => api.emergencyFund() }),
  savingsGoals: () => ({ key: "savings_goals", fn: () => api.savingsGoals() }),
  history: (range: Range) => ({ key: `net_worth_history:${range}`, fn: () => api.netWorthHistory(range) }),
  performance: (range: Range) => ({ key: `brokerage_performance:${range}`, fn: () => api.brokeragePerformance(range) }),
  portfolio: () => ({ key: "portfolio", fn: () => api.portfolio() }),
  securities: () => ({ key: "securities", fn: () => api.listSecurities() }),
  trades: () => ({ key: "trades", fn: () => api.listTrades(null) }),
  taxonomy: (taxonomy: TaxonomyKey) => ({ key: `taxonomy:${taxonomy}`, fn: () => api.taxonomy(taxonomy) }),
  allocation: (taxonomy: AllocationKey, contributionCents: number) => ({ key: `allocation:${taxonomy}:${contributionCents}`, fn: () => api.allocation(taxonomy, contributionCents) }),
  dividends: (months: number) => ({ key: `dividend_calendar:${months}`, fn: () => api.dividendCalendar(months) }),
  risk: (range: Range) => ({ key: `risk_metrics:${range}`, fn: () => api.riskMetrics(range) }),
  contracts: () => ({ key: "contracts", fn: () => api.listContracts() }),
  contractOverview: () => ({ key: "contract_overview", fn: () => api.contractOverview() }),
  suggestions: () => ({ key: "contract_suggestions", fn: () => api.contractSuggestions() }),
  recentTotals: (back: 0 | 1) => {
    const { from, to } = recentRange(back);
    return { key: `recent_totals:${from}`, fn: () => api.listTransactions({ from, to, limit: 1 }) };
  },
  spending: () => {
    const { from, to } = recentRange();
    return { key: `spending:${from}`, fn: () => api.spendingByCategory(from, to) };
  },
  cashflow: () => {
    const from = `${monthKey(cashflowStart())}-01`;
    return { key: `cashflow:${from}`, fn: () => api.cashflow(from, periodRange("this_month").to) };
  },
  cashflowAll: (withoutFixed = false) => ({ key: withoutFixed ? "cashflow_all:flex" : "cashflow_all", fn: () => api.cashflow("2000-01-01", periodRange("this_month").to, withoutFixed) }),
  categoryFlow: (from: string, to: string, withoutFixed = false) => ({ key: `category_flow:${from}:${to}:${withoutFixed}`, fn: () => api.categoryFlow(from, to, withoutFixed) }),
  topCounterparties: (from: string, to: string, withoutFixed = false) => ({ key: `top_counterparties:${from}:${to}:${withoutFixed}`, fn: () => api.topCounterparties(from, to, withoutFixed) }),
} satisfies Record<string, (...args: never[]) => Query<unknown>>;

export const startQueries = () => [
  queries.accounts(),
  queries.netWorth(),
  queries.recentTotals(0),
  queries.recentTotals(1),
  queries.spending(),
  queries.cashflow(),
  queries.contractOverview(),
];

export const laterQueries = () => [
  queries.categories(),
  queries.cashflowAll(),
  queries.contracts(),
  queries.suggestions(),
  queries.portfolio(),
  queries.securities(),
  queries.trades(),
  queries.history("1y"),
  queries.risk("1y"),
  queries.dividends(12),
  queries.allocation("sectors", 0),
  queries.allocation("regions", 0),
  queries.allocation("risk", 0),
  queries.allocation("custom", 0),
  queries.reserve(),
  queries.rules(),
  queries.imports(),
];
