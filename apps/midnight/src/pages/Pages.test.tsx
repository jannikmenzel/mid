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

const mocks = vi.hoisted(() => ({ calls: {} as Record<string, number>, args: {} as Record<string, unknown[]>, data: {} as Record<string, unknown> }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: () => Promise.resolve(() => {}) }) }));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: new Proxy(
    {},
    {
      get: (_target, key: string) => (...args: unknown[]) => {
        mocks.calls[key] = (mocks.calls[key] ?? 0) + 1;
        mocks.args[key] = args;
        return Promise.resolve(key in mocks.data ? mocks.data[key] : []);
      },
    },
  ),
}));

const settings = { base_currency: "EUR", small_business: false, default_vat_rate: 19, company_name: "Studio", limits: {} } as unknown as Settings;

const expectEndedRow = (label: HTMLElement) => {
  const row = label.closest("li")!;
  expect(row.style.getPropertyValue("--tint")).toBe("var(--neg)");
  expect(label.closest("button")).toBeNull();
};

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
  mocks.args = {};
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

  it("vault marks documents whose retention has ended and filters them", async () => {
    mocks.data.listDocuments = [
      ...(mocks.data.listDocuments as object[]),
      { id: "d2", name: "quote.pdf", title: "Old quote", path: "/tmp/quote.pdf", content_type: "application/pdf", size: 10, date: "2015-03-01", created_at: "2015-03-01T10:00:00Z", customer_id: null, customer_name: null, doc_type: "Quote", tags: [], snippet: null, has_text: false, invoice_id: null, invoice_number: null, expense_id: null, expense_name: null, retention_until: "2021-12-31" },
    ];
    wrap(<Vault />);
    expect(await screen.findByText("Old quote")).toBeTruthy();
    expect(screen.getByText("Framework contract")).toBeTruthy();
    expectEndedRow(screen.getAllByText("Retention ended").find((el) => el.closest("li"))!);
    fireEvent.click(screen.getByRole("button", { name: /^Retention ended\s*1$/ }));
    await waitFor(() => expect(screen.queryByText("Framework contract")).toBeNull());
    expect(screen.getByText("Old quote")).toBeTruthy();
  });

  it("vault prefills the deadline only for documents of a customer", async () => {
    const doc = { name: "x.pdf", path: "/tmp/x.pdf", content_type: "application/pdf", size: 10, date: "2026-03-01", created_at: "2026-03-01T10:00:00Z", customer_name: null, tags: [], snippet: null, has_text: false, invoice_id: null, invoice_number: null, expense_id: null, expense_name: null };
    mocks.data.listDocuments = [
      { ...doc, id: "d3", title: "Customer contract", customer_id: "c1", doc_type: "Contract", retention_until: "2032-12-31" },
      { ...doc, id: "d4", title: "Tax notice", customer_id: null, doc_type: "Tax", retention_until: null },
    ];
    wrap(<Vault />);
    fireEvent.click(await screen.findByText("Tax notice"));
    await screen.findByDisplayValue("Tax notice");
    expect(screen.queryAllByLabelText("Keep until")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(await screen.findByText("Customer contract"));
    const keep = (await screen.findAllByLabelText("Keep until"))[0] as HTMLInputElement;
    expect(keep.value).toBe("31/12/2032");
    expect(keep.disabled).toBe(true);
    expect(screen.queryByText(/Default/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.calls.updateDocument).toBe(1));
    expect(mocks.args.updateDocument[0]).toEqual({ id: "d3", title: "Customer contract", date: "2026-03-01", customer_id: "c1", doc_type: "Contract", tags: [] });
  });

  it("vault shows the deadline of an invoice but does not let you change it", async () => {
    mocks.data.listDocuments = [
      { id: "d5", name: "RE-1.pdf", title: "Invoice RE-1", path: "/tmp/RE-1.pdf", content_type: "application/pdf", size: 10, date: "2026-03-01", created_at: "2026-03-01T10:00:00Z", customer_id: "c1", customer_name: null, doc_type: "Invoice", tags: [], snippet: null, has_text: false, invoice_id: "i1", invoice_number: "RE-1", expense_id: null, expense_name: null, retention_until: "2034-12-31" },
    ];
    wrap(<Vault />);
    fireEvent.click(await screen.findByText("Invoice RE-1"));
    const keep = (await screen.findAllByLabelText("Keep until"))[0] as HTMLInputElement;
    expect(keep.value).toBe("31/12/2034");
    expect(keep.disabled).toBe(true);
    expect(screen.queryByText(/Keep until 31/)).toBeNull();
  });

  it("customers, ledger and invoices mark ended retention", async () => {
    mocks.data.listCustomers = [{ id: "c1", name: "Acme GmbH", customer_number: "K-1", invoice_count: 1, open_cents: 0, paid_cents: 100, retention_until: "2020-12-31" }];
    const customers = wrap(<Customers />);
    expectEndedRow(await screen.findByText("Retention ended"));
    customers.unmount();

    (mocks.data.listLedger as { items: { retention_until?: string }[] }).items[0].retention_until = "2020-12-31";
    const ledger = wrap(<Ledger />);
    expectEndedRow(await screen.findByText("Retention ended"));
    ledger.unmount();

    mocks.data.listInvoices = {
      items: [{ id: "i1", invoice_number: "RE-2010-1", customer_id: null, customer_name: "Acme GmbH", customer_details: null, status: "paid", issue_date: "2010-01-01", due_date: "2010-01-15", currency: "EUR", line_items: [], vat_rate: 19, discount_cents: 0, subtotal_cents: 100, vat_cents: 19, amount_cents: 119, note: null, internal_note: null, paid_at: "2010-01-10", file_path: null, created_at: "2010-01-01T00:00:00Z", order_number: null, customer_number: null, tracked_entries: 0, category_slug: null, retention_until: "2020-12-31" }],
      draft: totals,
      open: totals,
      overdue: totals,
      paid: { count: 1, total_cents: 119 },
    };
    wrap(<Invoices />);
    fireEvent.click(await screen.findByRole("button", { name: /^All\s*\d*$/ }));
    expectEndedRow(await screen.findByText("Retention ended"));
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
