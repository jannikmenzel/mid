import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import type { Settings } from "../lib/api";
import { AppContext } from "../lib/nav";
import Wealth from "./Wealth";

const data: Record<string, unknown> = {
  list_accounts: [{ id: "depot", name: "Depot", kind: "depot", currency: "EUR", balance_cents: 0, transaction_count: 0 }],
  net_worth: { total_cents: 0, assets_cents: 0, liabilities_cents: 0, securities_cents: 0, invested_cents: 0, groups: [], accounts: [] },
  net_worth_history: [],
  list_securities: [],
  list_trades: [],
  risk_metrics: { volatility_pct: 14.07, max_drawdown: null, current_drawdown_pct: null },
};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === "portfolio") throw "Positions broken";
    return data[cmd] ?? null;
  }),
}));

it("shows the swings and the reason when positions fail to load", async () => {
  const settings = { quotes_enabled: false, quotes_refreshed_at: null } as Settings;
  render(
    <ToastProvider>
      <AppContext.Provider value={{ route: "wealth", params: {}, go: () => {}, search: "", setSearch: () => {}, settings, reloadSettings: async () => {}, updateSettings: async () => true }}>
        <Wealth />
      </AppContext.Provider>
    </ToastProvider>,
  );
  expect(await screen.findByText("Positions broken")).toBeTruthy();
  expect(await screen.findByText(/14[.,]07/)).toBeTruthy();
});
