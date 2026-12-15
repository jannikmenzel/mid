import type { Query } from "@mid/ui";
import { calendarRange } from "../components/TrackerCalendar";
import { api, type LedgerFilter } from "./api";

export const queries = {
  summary: (from: string, to: string) => ({ key: `summary:${from}:${to}`, fn: () => api.reportSummary(from, to) }),
  monthly: (from: string, to: string) => ({ key: `monthly:${from}:${to}`, fn: () => api.reportMonthly(from, to) }),
  analysis: (from: string, to: string) => ({ key: `analysis:${from}:${to}`, fn: () => api.reportAnalysis(from, to) }),
  taxYears: () => ({ key: "tax_years", fn: () => api.taxYears() }),
  taxReport: (year: number) => ({ key: `tax_report:${year}`, fn: () => api.getTaxReport(year) }),
  taxForecast: (year: number) => ({ key: `tax_forecast:${year}`, fn: () => api.taxForecast(year) }),
  ledger: (filter: LedgerFilter) => ({ key: `ledger:${JSON.stringify(filter)}`, fn: () => api.listLedger(filter) }),
  series: () => ({ key: "expense_recurring", fn: () => api.listExpenseRecurring() }),
  categories: () => ({ key: "categories", fn: () => api.listCategories() }),
  customers: (search = "", archived = false) => ({ key: `customers:${archived}:${search}`, fn: () => api.listCustomers(search, archived) }),
  invoices: (status: string, search: string) => ({ key: `invoices:${status}:${search}`, fn: () => api.listInvoices({ status, search }) }),
  products: () => ({ key: "products", fn: () => api.listProducts() }),
  documents: (search: string) => ({ key: `documents:${search}`, fn: () => api.listDocuments(search) }),
  tags: () => ({ key: "tags", fn: () => api.listTags() }),
  retention: () => ({ key: "retention", fn: () => api.retentionOverview() }),
  midas: () => ({ key: "midas", fn: () => api.midasStatus() }),
  projects: (completed: boolean) => ({ key: `projects:${completed}`, fn: () => api.listProjects(completed) }),
  entries: () => ({ key: "entries", fn: () => api.listEntries() }),
  calendar: (month: string, mondayFirst: boolean) => ({
    key: `calendar:${month}:${mondayFirst}`,
    fn: async () => {
      const { from, to } = calendarRange(month, mondayFirst);
      return { month, mondayFirst, list: await api.listEntries(null, from, to) };
    },
  }),
  projectEntries: (id: string | null) => ({ key: `project_entries:${id}`, fn: () => (id ? api.listEntries(id) : Promise.resolve([])) }),
  running: () => ({ key: "running_timer", fn: () => api.runningTimer() }),
  week: () => ({ key: "weekly_hours", fn: () => api.weeklyHours() }),
} satisfies Record<string, (...args: never[]) => Query<unknown>>;
