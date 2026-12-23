import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@mid/ui";
import { type EnergyNeed, type Targets } from "../lib/api";
import { need, targets } from "../lib/targets.fixture";
import { NeedSection } from "./NeedSection";

const { energyNeed, applyEnergyNeed } = vi.hoisted(() => ({ energyNeed: vi.fn(), applyEnergyNeed: vi.fn() }));

vi.mock("../lib/api", async (original) => {
  const mod = await original<typeof import("../lib/api")>();
  return { ...mod, api: { ...mod.api, energyNeed, applyEnergyNeed } };
});

beforeEach(() => {
  vi.clearAllMocks();
  applyEnergyNeed.mockResolvedValue(undefined);
});

async function show(estimate: Partial<EnergyNeed> = {}, target: Partial<Targets> = {}) {
  energyNeed.mockResolvedValue(need(estimate));
  const view = render(
    <ToastProvider>
      <NeedSection targets={targets(target)} />
    </ToastProvider>,
  );
  await act(async () => {});
  return view;
}

const without = { everyday_kcal: null, range_kcal: null };

describe("NeedSection", () => {
  it("shows the estimate next to the formula and applies it on request", async () => {
    await show();
    expect(screen.getByText("2,310 ± 150 kcal")).toBeTruthy();
    expect(screen.getByText("2,450 kcal")).toBeTruthy();
    expect(applyEnergyNeed).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Back to the formula" })).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
    expect(applyEnergyNeed).toHaveBeenCalledWith(true);
  });

  it("offers a new estimate only when it is clearly different", async () => {
    const used = { measured_kcal: 2300, measured_on: "2026-02-20" };
    const view = await show({}, used);
    expect(screen.getByText("2,300 kcal")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Back to the formula" })));
    expect(applyEnergyNeed).toHaveBeenCalledWith(false);
    view.unmount();
    await show({ everyday_kcal: 2150 }, used);
    expect(screen.getByText("New estimate")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Apply" })).toBeTruthy();
  });

  it("says what is missing", async () => {
    const cases: [Partial<EnergyNeed>, string][] = [
      [{ reason: "few_days", logged_days: 12, needed_days: 17 }, "12 of 17 days fully logged in the last 3 weeks"],
      [{ reason: "few_weights", weigh_days: 5 }, "5 of 8 days with a weight in the last 3 weeks"],
      [{ reason: "uneven_weights" }, "Weigh yourself more evenly over 3 weeks"],
      [{ reason: "uncertain" }, "Your weight still varies too much for an estimate"],
      [{ reason: "implausible" }, "The result is not plausible, entries are probably missing"],
    ];
    for (const [patch, text] of cases) {
      const view = await show({ ...without, ...patch });
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.queryByRole("button")).toBeNull();
      view.unmount();
    }
  });

  it("keeps an applied need usable without a new estimate and hides without a profile", async () => {
    const view = await show({ ...without, reason: "few_days" }, { measured_kcal: 2300, measured_on: "2026-02-20" });
    expect(screen.getByRole("button", { name: "Back to the formula" })).toBeTruthy();
    view.unmount();
    await show({ ...without, reason: "no_resting" });
    expect(screen.queryByText("Measured need")).toBeNull();
  });
});
