import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import type { Allocation as AllocationData } from "../lib/api";
import { Allocation } from "./Allocation";

const mock = vi.hoisted(() => ({ allocation: vi.fn(), taxonomy: vi.fn(), setTargets: vi.fn() }));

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

const view = () =>
  render(
    <ToastProvider>
      <Allocation />
    </ToastProvider>,
  );

describe("Allocation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.allocation.mockImplementation((taxonomy: string) => Promise.resolve(taxonomy === "custom" ? custom : data));
    mock.taxonomy.mockResolvedValue([]);
  });

  it("shows shares against targets without a suggestion", async () => {
    view();
    expect(await screen.findByText("Information Technology")).toBeTruthy();
    expect(screen.getByText(/not classified/)).toBeTruthy();
    expect(screen.queryByText("Rebalancing")).toBeNull();
    expect(screen.queryByText("Sell Information Technology")).toBeNull();
    expect(mock.allocation).toHaveBeenCalledWith("sectors", 0);
  });

  it("rebalances the positions of a custom allocation", async () => {
    view();
    fireEvent.click(await screen.findByText("Custom"));
    expect(await screen.findByText("Sell Beispiel World ETF")).toBeTruthy();
    expect(screen.getByText("Buy Beispiel EM ETF")).toBeTruthy();
    expect(screen.getByText(/in other positions/)).toBeTruthy();
    expect(mock.allocation).toHaveBeenCalledWith("custom", 0);
  });

  it("has nothing to shift while the picked positions hold no value", async () => {
    mock.allocation.mockResolvedValue({ ...custom, classified_cents: 0, unassigned_cents: 100_000, buckets: custom.buckets.map((b) => ({ ...b, value_cents: 0, actual_pct: 0 })) });
    view();
    fireEvent.click(await screen.findByText("Custom"));
    expect(await screen.findByText("Nothing to shift")).toBeTruthy();
    expect(screen.queryByText("Your depot matches the targets.")).toBeNull();
  });

  it("keeps the last shares visible while switching", async () => {
    view();
    expect(await screen.findByText("Information Technology")).toBeTruthy();
    let resolve: (a: AllocationData) => void = () => undefined;
    mock.allocation.mockImplementation(() => new Promise((r) => (resolve = r)));
    fireEvent.click(screen.getByText("Regions"));
    expect(screen.getByText("Information Technology")).toBeTruthy();
    resolve({ ...data, taxonomy: "regions", buckets: [bucket("R20", "Europe", 80_000, 100, 100, 0)] });
    expect(await screen.findByText("Europe")).toBeTruthy();
    expect(screen.queryByText("Information Technology")).toBeNull();
  });

  it("asks for the amount when buying only", async () => {
    view();
    fireEvent.click(await screen.findByText("Custom"));
    fireEvent.click(await screen.findByText("Buy only"));
    fireEvent.change(screen.getByPlaceholderText("500,00"), { target: { value: "500" } });
    await waitFor(() => expect(mock.allocation).toHaveBeenCalledWith("custom", 50_000));
  });
});
