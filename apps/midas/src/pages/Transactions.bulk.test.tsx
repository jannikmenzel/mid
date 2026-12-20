import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { type Category, type Transaction } from "../lib/api";
import { AppContext } from "../lib/nav";
import Transactions from "./Transactions";

const api = vi.hoisted(() => ({
  listTransactions: vi.fn(),
  reviewCount: vi.fn(async () => 0),
  listAccounts: vi.fn(async () => []),
  listCategories: vi.fn(),
  listContracts: vi.fn(async () => []),
  previewBulkEdit: vi.fn(),
  bulkEdit: vi.fn(),
}));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, ...api } };
});

const app = { route: "transactions", params: {}, go: () => {}, search: "", setSearch: () => {}, settings: {}, reloadSettings: async () => {}, updateSettings: async () => true } as never;

const category = (id: string, name: string): Category => ({ id, parent_id: null, name, kind: "expense", color: "#777", builtin: false, transaction_count: 0 });
const tx = (id: string): Transaction =>
  ({ id, account_id: "giro", account_name: "Giro", account_color: "#777", date: "2026-03-01", amount_cents: -890, currency: "EUR", counterparty: `Café ${id}`, category_id: "groceries", status: "booked" }) as Transaction;

beforeEach(() => {
  vi.clearAllMocks();
  const items = [tx("a"), tx("b")];
  api.listTransactions.mockResolvedValue({ items, total_count: items.length, excluded_count: 0, income_cents: 0, expense_cents: 1780 });
  api.listCategories.mockResolvedValue([category("groceries", "Groceries"), category("dining", "Dining")]);
  api.bulkEdit.mockResolvedValue(1);
});

async function pickDining(others: number) {
  api.previewBulkEdit.mockResolvedValue(others);
  render(
    <AppContext.Provider value={app}>
      <ToastProvider>
        <Transactions />
      </ToastProvider>
    </AppContext.Provider>,
  );
  const boxes = await screen.findAllByRole("checkbox", { name: "Select" });
  fireEvent.click(boxes[0]);
  fireEvent.click(await screen.findByRole("button", { name: "Set category" }));
  fireEvent.click(await screen.findByText("Dining"));
}

describe("bulk category change", () => {
  it("asks whether the other bookings of the rule follow", async () => {
    await pickDining(5);
    fireEvent.click(await screen.findByRole("button", { name: "Only these" }));
    await waitFor(() => expect(api.bulkEdit).toHaveBeenCalledWith(expect.objectContaining({ ids: ["a"], category_id: "dining", only_this: true })));
  });

  it("saves without asking when no other booking would follow", async () => {
    await pickDining(0);
    await waitFor(() => expect(api.bulkEdit).toHaveBeenCalledWith(expect.objectContaining({ category_id: "dining", only_this: false })));
    expect(screen.queryByRole("button", { name: "Only these" })).toBeNull();
  });
});
