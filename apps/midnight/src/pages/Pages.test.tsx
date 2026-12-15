import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { dataChanged, MomentProvider, ToastProvider } from "@mid/ui";
import { type Settings } from "../lib/api";
import { AppContext } from "../lib/nav";
import Categories from "./Categories";
import Customers from "./Customers";
import Invoices from "./Invoices";
import Ledger from "./Ledger";
import Reports from "./Reports";
import Vault from "./Vault";

const totals = { count: 0, total_cents: 0 };

const mocks = vi.hoisted(() => ({ calls: {} as Record<string, number>, data: {} as Record<string, unknown> }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: () => Promise.resolve(() => {}) }) }));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: new Proxy(
    {},
    {
      get: (_target, key: string) => () => {
        mocks.calls[key] = (mocks.calls[key] ?? 0) + 1;
        return Promise.resolve(key in mocks.data ? mocks.data[key] : []);
      },
    },
  ),
}));

const settings = { base_currency: "EUR", small_business: false, default_vat_rate: 19, company_name: "Studio", limits: {} } as unknown as Settings;

const wrap = (page: ReactNode) =>
  render(
    <ToastProvider>
      <MomentProvider>
        <AppContext.Provider value={{ route: "overview", params: {}, go: () => {}, settings, reloadSettings: async () => {}, updateSettings: async () => true }}>{page}</AppContext.Provider>
      </MomentProvider>
    </ToastProvider>,
  );

beforeEach(() => {
  mocks.calls = {};
  mocks.data = {
    listLedger: {
      items: [{ kind: "expense", id: "e1", date: "2026-11-03", name: "Train ticket", description: null, amount_cents: 4900, deductible_percent: 100, currency: "EUR", category_slug: null, category_name: null, category_color: null, invoice_number: null, receipt_count: 0, recurring: false }],
      total: 1,
      income_cents: 0,
      expense_cents: 4900,
    },
    listCategories: [
      { slug: "travel", name: "Travel costs", color: "#888888", description: null, kind: "expense", expense_count: 2, invoice_count: 0 },
      { slug: "income-licences", name: "Licences", color: "#888888", description: null, kind: "income", expense_count: 0, invoice_count: 3 },
    ],
    listCustomers: [{ id: "c1", name: "Acme GmbH", customer_number: "K-1", invoice_count: 0, open_cents: 0, paid_cents: 0 }],
    listInvoices: { items: [], draft: totals, open: totals, overdue: totals, paid: totals },
    listDocuments: [
      { id: "d1", name: "contract.pdf", title: "Framework contract", path: "/tmp/contract.pdf", content_type: "application/pdf", size: 10, date: null, created_at: "2026-11-01T10:00:00Z", customer_id: null, customer_name: null, doc_type: null, tags: [], snippet: null, has_text: false, invoice_id: null, invoice_number: null },
    ],
    reportAnalysis: null,
    taxForecast: null,
    getTaxReport: null,
  };
});

describe("pages load their data", () => {
  it("ledger lists bookings", async () => {
    wrap(<Ledger />);
    expect(await screen.findByText("Train ticket")).toBeTruthy();
  });

  it("categories lists expense and income categories apart", async () => {
    wrap(<Categories />);
    expect(await screen.findByText("Travel costs")).toBeTruthy();
    expect(screen.queryByText("Licences")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Income\s*\d*$/ }));
    expect(await screen.findByText("Licences")).toBeTruthy();
    expect(screen.getByText("3 invoices")).toBeTruthy();
    expect(screen.queryByText("Travel costs")).toBeNull();
  });

  it("customers lists customers", async () => {
    wrap(<Customers />);
    expect(await screen.findByText("Acme GmbH")).toBeTruthy();
  });

  it("customers are sorted by number, newest first", async () => {
    mocks.data.listCustomers = [
      { id: "c1", name: "Acme GmbH", customer_number: "CUS-002", invoice_count: 0, open_cents: 0, paid_cents: 0 },
      { id: "c2", name: "Blau Studio", customer_number: null, invoice_count: 0, open_cents: 0, paid_cents: 0 },
      { id: "c3", name: "Nordlicht KG", customer_number: "CUS-010", invoice_count: 0, open_cents: 0, paid_cents: 0 },
    ];
    wrap(<Customers />);
    await screen.findByText("Acme GmbH");
    const names = screen.getAllByText(/Acme GmbH|Blau Studio|Nordlicht KG/).map((el) => el.textContent);
    expect(names).toEqual(["Nordlicht KG", "Acme GmbH", "Blau Studio"]);
  });

  it("invoices asks for the invoice list", async () => {
    wrap(<Invoices />);
    await waitFor(() => expect(mocks.calls.listInvoices).toBeGreaterThan(0));
  });

  it("vault lists documents", async () => {
    wrap(<Vault />);
    expect(await screen.findByText("Framework contract")).toBeTruthy();
  });

  it("reloads after a data change", async () => {
    wrap(<Categories />);
    await screen.findByText("Travel costs");
    const before = mocks.calls.listCategories;
    dataChanged();
    await waitFor(() => expect(mocks.calls.listCategories).toBe(before + 1));
  });

  it("reports load the analysis", async () => {
    wrap(<Reports />);
    await waitFor(() => expect(mocks.calls.reportAnalysis).toBeGreaterThan(0));
  });
});
