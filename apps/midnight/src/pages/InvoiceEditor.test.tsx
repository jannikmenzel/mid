import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, centsToInput, dataChanged, date, money, MomentProvider, ToastProvider, todayIso } from "@mid/ui";
import { AppContext } from "../lib/nav";
import { type Category, type Invoice, type InvoiceInput, type Settings, type TrackerInvoiceDraft } from "../lib/api";
import { InvoiceEditor } from "./InvoiceEditor";

const mocks = vi.hoisted(() => ({
  getInvoice: vi.fn(),
  saveInvoice: vi.fn(),
  setInvoiceStatus: vi.fn(),
  listCategories: vi.fn(),
  renderInvoicePdf: vi.fn(async () => ({ path: "/a.pdf", e_invoice_warning: null })),
  listCustomers: vi.fn(async (): Promise<unknown[]> => []),
}));

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: new Proxy(mocks, { get: (target, key: string) => target[key as keyof typeof mocks] ?? (() => Promise.resolve([])) }),
}));

const draft: Invoice = {
  id: "a",
  invoice_number: "RE-1",
  customer_id: null,
  customer_name: "Acme GmbH",
  customer_details: null,
  status: "draft",
  issue_date: "2026-10-20",
  due_date: "2026-11-03",
  currency: "EUR",
  line_items: [{ name: "Beratung", quantity: 1, price_cents: 10000, unit: null }],
  vat_rate: 0,
  discount_cents: 0,
  subtotal_cents: 10000,
  vat_cents: 0,
  amount_cents: 10000,
  note: null,
  internal_note: null,
  paid_at: null,
  file_path: null,
  created_at: "2026-10-20T10:00:00Z",
  order_number: null,
  customer_number: null,
  tracked_entries: 0,
  category_slug: "income-services",
  midas_received_cents: 0,
};

const categories: Category[] = [
  { slug: "travel", name: "Travel", color: "#3F5F9E", description: null, kind: "expense", expense_count: 0, invoice_count: 0 },
  { slug: "income-services", name: "Services", color: "#3F5F9E", description: null, kind: "income", expense_count: 0, invoice_count: 1 },
  { slug: "income-licences", name: "Licences", color: "#9470AE", description: null, kind: "income", expense_count: 0, invoice_count: 0 },
];

const settings = { base_currency: "EUR", default_vat_rate: 0, default_payment_terms: 14, small_business: true, invoice_note: "" } as Settings;
const context = { route: "invoices" as const, params: {}, go: () => {}, settings, reloadSettings: async () => {}, updateSettings: async () => true };

async function openInvoice() {
  render(
    <ToastProvider>
      <MomentProvider>
        <AppContext.Provider value={context}>
          <InvoiceEditor invoiceId="a" isNew={false} onClose={() => {}} />
        </AppContext.Provider>
      </MomentProvider>
    </ToastProvider>,
  );
  return (await screen.findByDisplayValue(centsToInput(10000))) as HTMLInputElement;
}

const openDraft = openInvoice;

async function markSent() {
  fireEvent.click(await screen.findByRole("button", { name: "Mark as sent" }));
}

describe("marking an invoice as sent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listCategories.mockResolvedValue(categories);
    mocks.getInvoice.mockResolvedValue(draft);
    mocks.saveInvoice.mockImplementation(async (input: InvoiceInput) => {
      const cents = input.line_items[0].price_cents;
      return { ...draft, line_items: input.line_items, subtotal_cents: cents, amount_cents: cents };
    });
    mocks.setInvoiceStatus.mockImplementation(async (_id: string, status: string) => {
      const saved = await mocks.saveInvoice.mock.results.slice(-1)[0]?.value;
      return { ...(saved ?? draft), status };
    });
  });

  it("does not save an amount it cannot read", async () => {
    const price = await openInvoice();
    fireEvent.change(price, { target: { value: "hundert" } });
    await act(async () => fireEvent.keyDown(window, { key: "s", metaKey: true }));
    expect(mocks.saveInvoice).not.toHaveBeenCalled();
    expect(await screen.findByText("Please check the number: hundert")).toBeTruthy();
  });

  it("saves once when the shortcut is pressed twice", async () => {
    await openInvoice();
    mocks.saveInvoice.mockImplementation(async () => draft);
    await act(async () => {
      fireEvent.keyDown(window, { key: "s", metaKey: true });
      fireEvent.keyDown(window, { key: "s", metaKey: true });
    });
    expect(mocks.saveInvoice).toHaveBeenCalledTimes(1);
  });

  it("saves pending edits first and confirms the saved amount", async () => {
    const price = await openDraft();
    fireEvent.change(price, { target: { value: centsToInput(12000) } });
    await markSent();

    await waitFor(() => expect(mocks.setInvoiceStatus).toHaveBeenCalledWith("a", "unpaid"));
    expect(mocks.saveInvoice).toHaveBeenCalledOnce();
    expect(mocks.saveInvoice.mock.calls[0][0].line_items[0].price_cents).toBe(12000);
    expect(mocks.saveInvoice.mock.invocationCallOrder[0]).toBeLessThan(mocks.setInvoiceStatus.mock.invocationCallOrder[0]);
    await waitFor(() => expect(document.querySelector(".moment .sr-only")?.textContent).toBe(money(12000)));
  });

  it("does not issue the invoice when saving fails", async () => {
    mocks.saveInvoice.mockRejectedValue(new Error("Disk full"));
    await openDraft();
    await markSent();

    expect(await screen.findByText("Disk full")).toBeTruthy();
    expect(mocks.setInvoiceStatus).not.toHaveBeenCalled();
    expect(document.querySelector(".moment")).toBeNull();
  });

  it("shows an error and no moment when the status change fails", async () => {
    mocks.setInvoiceStatus.mockRejectedValue(new Error("Locked"));
    await openDraft();
    await markSent();

    expect(await screen.findByText("Locked")).toBeTruthy();
    await act(async () => {});
    expect(document.querySelector(".moment")).toBeNull();
  });
});

describe("the income category", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listCategories.mockResolvedValue(categories);
    mocks.getInvoice.mockResolvedValue({ ...draft, status: "paid", paid_at: "2026-10-30" });
    mocks.saveInvoice.mockImplementation(async (input: InvoiceInput) => ({ ...draft, status: "paid", category_slug: input.category_slug ?? null }));
  });

  it("offers only income categories and stays editable on a paid invoice", async () => {
    await openInvoice();
    fireEvent.click((await screen.findByText("Services")).closest("button")!);
    expect(screen.queryByText("Travel")).toBeNull();
    fireEvent.click(await screen.findByText("Licences"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mocks.saveInvoice).toHaveBeenCalledOnce());
    expect(mocks.saveInvoice.mock.calls[0][0].category_slug).toBe("income-licences");
  });
});

describe("reordering line items", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listCategories.mockResolvedValue(categories);
    mocks.getInvoice.mockResolvedValue({
      ...draft,
      line_items: [
        { name: "Beratung", quantity: 1, price_cents: 10000, unit: null },
        { name: "Workshop", quantity: 1, price_cents: 20000, unit: null },
      ],
    });
    mocks.saveInvoice.mockImplementation(async (input: InvoiceInput) => ({ ...draft, line_items: input.line_items }));
  });

  it("moves a line with the arrow keys and saves the new order", async () => {
    await openInvoice();
    const [first] = screen.getAllByRole("button", { name: "Move line item" });
    fireEvent.keyDown(first, { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mocks.saveInvoice).toHaveBeenCalledOnce());
    expect(mocks.saveInvoice.mock.calls[0][0].line_items.map((l: { name: string }) => l.name)).toEqual(["Workshop", "Beratung"]);
  });
});

describe("the line description", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listCategories.mockResolvedValue(categories);
    mocks.getInvoice.mockResolvedValue(draft);
    mocks.saveInvoice.mockImplementation(async (input: InvoiceInput) => ({ ...draft, line_items: input.line_items }));
  });

  it("wraps long names but saves them as one line", async () => {
    await openInvoice();
    const [description] = await screen.findAllByRole("textbox", { name: "Description" });
    expect(description.tagName).toBe("TEXTAREA");
    fireEvent.change(description, { target: { value: "Konzeption und Umsetzung\nder Website" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mocks.saveInvoice).toHaveBeenCalledOnce());
    expect(mocks.saveInvoice.mock.calls[0][0].line_items[0].name).toBe("Konzeption und Umsetzung der Website");
  });
});

describe("an invoice from tracked time", () => {
  it("keeps an edited due date when the data reloads", async () => {
    mocks.listCustomers.mockImplementation(async () => [{ id: "c", name: "Acme GmbH", default_payment_terms: 30, preferred_currency: "USD" }]);
    const prefill = { customer_id: "c", currency: null, lines: [], entry_ids: [] } as unknown as TrackerInvoiceDraft;
    render(
      <ToastProvider>
        <MomentProvider>
          <AppContext.Provider value={context}>
            <InvoiceEditor invoiceId={null} isNew prefill={prefill} onClose={() => {}} />
          </AppContext.Provider>
        </MomentProvider>
      </ToastProvider>,
    );
    const preset = date(addDays(todayIso(), 30));
    const due = (await screen.findByDisplayValue(preset)) as HTMLInputElement;
    fireEvent.change(due, { target: { value: "01/06/2099" } });
    fireEvent.blur(due);
    const loads = mocks.listCustomers.mock.calls.length;
    await act(async () => dataChanged());
    expect(mocks.listCustomers.mock.calls.length).toBeGreaterThan(loads);
    expect(due.value).toBe("01/06/2099");
    mocks.listCustomers.mockImplementation(async () => []);
  });

  it("opens the PDF of a paid invoice without saving it again", async () => {
    mocks.getInvoice.mockResolvedValue({ ...draft, status: "paid", paid_at: "2026-10-25" });
    await openInvoice();
    fireEvent.click(await screen.findByRole("button", { name: "PDF" }));
    await waitFor(() => expect(mocks.renderInvoicePdf).toHaveBeenCalledWith("a"));
    expect(mocks.saveInvoice).not.toHaveBeenCalled();
  });
});
