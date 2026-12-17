import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import type { Allocation as AllocationData } from "../lib/api";
import { Allocation } from "./Allocation";

const mock = vi.hoisted(() => ({ allocation: vi.fn(), taxonomy: vi.fn(), setTargets: vi.fn(), portfolio: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, ...mock } };
});

const bucket = (key: string, name: string, value: number, actual: number, target: number | null, rebalance: number) => ({
  key,
  name,
  color: "#4385be",
  value_cents: value,
  actual_pct: actual,
  target_pct: target,
  rebalance_cents: rebalance,
  buy_cents: 0,
  holders: [{ security_id: "w", name: "Beispiel World ETF", value_cents: value, share_pct: 100 }],
});

const data: AllocationData = {
  taxonomy: "sectors",
  value_cents: 100_000,
  classified_cents: 80_000,
  unassigned_cents: 20_000,
  contribution_cents: 0,
  has_targets: true,
  buckets: [bucket("45", "Information Technology", 60_000, 75, 50, -20_000), bucket("40", "Financials", 20_000, 25, 50, 20_000)],
  targets: [
    { category: "45", target_bp: 5000 },
    { category: "40", target_bp: 5000 },
  ],
};

const custom: AllocationData = {
  taxonomy: "custom",
  value_cents: 100_000,
  classified_cents: 90_000,
  unassigned_cents: 10_000,
  contribution_cents: 0,
  has_targets: true,
  buckets: [
    { ...bucket("w", "Beispiel World ETF", 70_000, 77.8, 70, -7_000), holders: [] },
    { ...bucket("e", "Beispiel EM ETF", 20_000, 22.2, 30, 7_000), holders: [] },
  ],
  targets: [
    { category: "w", target_bp: 7000 },
    { category: "e", target_bp: 3000 },
  ],
};

const all: Record<string, AllocationData> = {
  sectors: data,
  regions: { ...data, taxonomy: "regions", buckets: [bucket("R20", "Europe", 80_000, 100, 100, 0)] },
  risk: { ...data, taxonomy: "risk", buckets: [bucket("high", "High", 80_000, 100, 100, 0)] },
  custom,
};

const open = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  return within(screen.getByRole("group", { name }));
};

const view = () =>
  render(
    <ToastProvider>
      <Allocation />
    </ToastProvider>,
  );

describe("Allocation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.allocation.mockImplementation((taxonomy: string) => Promise.resolve(all[taxonomy]));
    mock.taxonomy.mockResolvedValue([]);
    mock.portfolio.mockResolvedValue({ open: [] });
  });

  it("shows shares against targets without a suggestion", async () => {
    view();
    const panel = within(screen.getByRole("group", { name: "Sectors" }));
    expect(await panel.findByText("Information Technology")).toBeTruthy();
    expect(panel.getByText(/not classified/)).toBeTruthy();
    expect(panel.queryByText("Rebalancing")).toBeNull();
    expect(panel.queryByText("Sell Information Technology")).toBeNull();
    expect(mock.allocation).toHaveBeenCalledWith("sectors", 0);
  });

  it("rebalances the positions of a custom allocation", async () => {
    view();
    const panel = open("Custom");
    expect(await panel.findByText("Sell Beispiel World ETF")).toBeTruthy();
    expect(panel.getByText("Buy Beispiel EM ETF")).toBeTruthy();
    expect(panel.getByText(/in other positions/)).toBeTruthy();
    expect(mock.allocation).toHaveBeenCalledWith("custom", 0);
  });

  it("has nothing to shift while the picked positions hold no value", async () => {
    const empty = { ...custom, classified_cents: 0, unassigned_cents: 100_000, buckets: custom.buckets.map((b) => ({ ...b, value_cents: 0, actual_pct: 0 })) };
    mock.allocation.mockImplementation((taxonomy: string) => Promise.resolve(taxonomy === "custom" ? empty : all[taxonomy]));
    view();
    const panel = open("Custom");
    expect(await panel.findByText("Nothing to shift")).toBeTruthy();
    expect(panel.queryByText("Your depot matches the targets.")).toBeNull();
  });

  it("loads every tab up front and shows only the picked one", async () => {
    view();
    expect(await screen.findByText("Information Technology")).toBeTruthy();
    await waitFor(() => expect(mock.allocation).toHaveBeenCalledTimes(4));
    await act(async () => {});
    const panel = open("Regions");
    expect(panel.getByText("Europe")).toBeTruthy();
    expect(screen.queryByText("Information Technology")).toBeNull();
    expect(mock.allocation).toHaveBeenCalledTimes(4);
  });

  it("says why an amount cannot be invested", async () => {
    mock.allocation.mockImplementation((taxonomy: string, cents: number) => (cents > 0 ? Promise.reject("Amount too large") : Promise.resolve(all[taxonomy])));
    view();
    const panel = open("Custom");
    fireEvent.click(await panel.findByText("Buy only"));
    const input = panel.getByPlaceholderText("500,00");
    fireEvent.change(input, { target: { value: "500" } });
    expect(await panel.findByText("Amount too large")).toBeTruthy();
    fireEvent.change(input, { target: { value: "" } });
    await waitFor(() => expect(panel.queryByText("Amount too large")).toBeNull());
  });

  it("offers others first when setting targets", async () => {
    mock.taxonomy.mockResolvedValue([{ key: "45", name: "Information Technology", parent: null, depth: 0, color: "#123456" }]);
    view();
    expect(await screen.findByText("Information Technology")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Edit targets" })[0]);
    fireEvent.click((await screen.findAllByRole("button", { name: "Pick a category" }))[0]);
    const options = await screen.findAllByRole("option");
    expect(options[0].textContent).toContain("Others");
    expect(options[0].textContent).toContain("Everything without its own target");
  });

  it("offers others first for a custom allocation too", async () => {
    view();
    open("Custom");
    fireEvent.click(screen.getAllByRole("button", { name: "Edit targets" })[0]);
    fireEvent.click((await screen.findAllByRole("button", { name: "Pick a position" }))[0]);
    const options = await screen.findAllByRole("option");
    expect(options[0].textContent).toContain("Others");
    expect(options.filter((o) => o.textContent?.includes("Others"))).toHaveLength(1);
  });

  it("asks for the amount when buying only", async () => {
    view();
    const panel = open("Custom");
    fireEvent.click(await panel.findByText("Buy only"));
    fireEvent.change(panel.getByPlaceholderText("500,00"), { target: { value: "500" } });
    await waitFor(() => expect(mock.allocation).toHaveBeenCalledWith("custom", 50_000));
  });
});
