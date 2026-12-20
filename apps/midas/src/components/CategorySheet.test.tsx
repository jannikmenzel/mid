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
  stat: { id, name: id, color: null, builtin: false, total: 5000, avg: 2500, share: 0.5, stdev: 0, subs: [], direct: false },
  side,
});

const tx = (id: string, counterparty: string, amount_cents: number, extra: Partial<Transaction> = {}) =>
  ({ id, date: "2026-02-01", amount_cents, currency: "EUR", counterparty, name: null, purpose: null, category_id: null, refund_peer_id: null, ...extra }) as Transaction;

const page = (items: Transaction[]): TransactionPage => ({ items, total_count: items.length, excluded_count: 0, income_cents: 0, expense_cents: 0 });

function sheet(value: CategoryTarget, onOpen?: (target: CategoryTarget) => void) {
  return (
    <AppContext.Provider value={app}>
      <ToastProvider>
        <CategorySheet target={value} months={months} flow={[]} period={period} accounts={[]} categories={[]} onOpen={onOpen} onClose={() => {}} />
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

  it("lists the subcategories of a main category only in its details", async () => {
    listTransactions.mockResolvedValue(page([]));
    const sub = (id: string, total: number, direct = false) => ({ ...target(id).stat, name: id, total, avg: total / 2, direct });
    const housing = target("housing");
    housing.stat = { ...housing.stat, total: 10000, subs: [sub("rent", 8000), sub("housing", 2000, true)] };
    const onOpen = vi.fn();
    render(sheet(housing, onOpen));
    expect(await screen.findByText("Subcategories")).toBeTruthy();
    expect(screen.getByText("80 %")).toBeTruthy();
    expect(screen.getByText("Without subcategory").closest("button")).toBeNull();
    screen.getByText("rent").closest("button")!.click();
    expect(onOpen).toHaveBeenCalledWith({ stat: housing.stat.subs[0], side: "expense" });
  });

  it("names the main category above a subcategory", async () => {
    listTransactions.mockResolvedValue(page([]));
    const rent = target("rent");
    rent.stat = { ...rent.stat, name: "Rent", parent: { name: "Housing", builtin: false } };
    render(sheet(rent));
    expect(await screen.findByText("Housing")).toBeTruthy();
  });

  it("goes back to the main category on Escape instead of closing", async () => {
    listTransactions.mockResolvedValue(page([]));
    const onBack = vi.fn();
    const onClose = vi.fn();
    render(
      <AppContext.Provider value={app}>
        <ToastProvider>
          <CategorySheet target={target("rent")} months={months} flow={[]} period={period} accounts={[]} categories={[]} onBack={onBack} onClose={onClose} />
        </ToastProvider>
      </AppContext.Provider>,
    );
    await screen.findAllByText("rent");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("goes back to the main category with a click on its name", async () => {
    listTransactions.mockResolvedValue(page([]));
    const onBack = vi.fn();
    const rent = target("rent");
    rent.stat = { ...rent.stat, parent: { name: "Housing", builtin: false } };
    render(
      <AppContext.Provider value={app}>
        <ToastProvider>
          <CategorySheet target={rent} months={months} flow={[]} period={period} accounts={[]} categories={[]} onBack={onBack} onClose={() => {}} />
        </ToastProvider>
      </AppContext.Provider>,
    );
    (await screen.findByRole("button", { name: "Housing" })).click();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("shows no subcategory section without subcategories", async () => {
    listTransactions.mockResolvedValue(page([]));
    render(sheet(target("food")));
    await screen.findAllByText("food");
    expect(screen.queryByText("Subcategories")).toBeNull();
  });
});
