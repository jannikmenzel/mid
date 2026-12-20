import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { type Transaction, type TransactionPage } from "../lib/api";
import { AppContext } from "../lib/nav";
import { CategorySheet, type CategoryTarget } from "./CategorySheet";

const { listTransactions } = vi.hoisted(() => ({ listTransactions: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, listTransactions, listContracts: vi.fn(async () => []), counterparties: vi.fn(async () => []) } };
});

const app = { route: "statistics", params: {}, go: () => {}, settings: {}, reloadSettings: async () => {}, updateSettings: async () => true } as never;
const period = { from: "2026-01-01", to: "2026-02-28" };
const months = ["2026-01", "2026-02"];

const target = (id: string, side: CategoryTarget["side"] = "expense"): CategoryTarget => ({
  stat: { id, name: id, color: null, builtin: false, total: 5000, avg: 2500, share: 0.5, stdev: 0 },
  side,
});

const tx = (id: string, counterparty: string, amount_cents: number, extra: Partial<Transaction> = {}) =>
  ({ id, date: "2026-02-01", amount_cents, currency: "EUR", counterparty, name: null, purpose: null, category_id: null, refund_peer_id: null, ...extra }) as Transaction;

const page = (items: Transaction[]): TransactionPage => ({ items, total_count: items.length, excluded_count: 0, income_cents: 0, expense_cents: 0 });

function sheet(value: CategoryTarget) {
  return (
    <AppContext.Provider value={app}>
      <ToastProvider>
        <CategorySheet target={value} months={months} flow={[]} period={period} accounts={[]} categories={[]} onClose={() => {}} />
      </ToastProvider>
    </AppContext.Provider>
  );
}

beforeEach(() => vi.clearAllMocks());

describe("CategorySheet", () => {
  it("keeps the newest category when an older answer arrives late", async () => {
    const answers: ((p: TransactionPage) => void)[] = [];
    listTransactions.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const { rerender } = render(sheet(target("food")));
    rerender(sheet(target("housing")));
    expect(answers).toHaveLength(2);
    await act(async () => answers[1](page([tx("h", "Miete GmbH", -90000)])));
    await act(async () => answers[0](page([tx("f", "Rewe", -2000)])));
    expect(screen.getAllByText("Miete GmbH").length).toBeGreaterThan(0);
    expect(screen.queryByText("Rewe")).toBeNull();
  });

  it("leaves refunds out of income details", async () => {
    listTransactions.mockResolvedValue(page([tx("s", "Arbeitgeber AG", 300000), tx("r", "Shop Retour", 2000, { refund_peer_id: "x" })]));
    render(sheet(target("salary", "income")));
    expect((await screen.findAllByText("Arbeitgeber AG")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Shop Retour")).toBeNull();
    expect(listTransactions).toHaveBeenCalledWith(expect.objectContaining({ category_ids: ["salary"], kinds: ["in"] }));
  });
});
