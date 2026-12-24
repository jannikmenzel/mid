import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type EnergyNeed, type Targets } from "../lib/api";
import { need, targets } from "../lib/targets.fixture";
import { NeedSection } from "./NeedSection";

const onChange = vi.fn();

const show = (estimate: Partial<EnergyNeed> = {}, target: Partial<Targets> = {}) =>
  render(<NeedSection targets={targets(target)} need={need(estimate)} value={target.measured_kcal ? "measured" : "formula"} onChange={onChange} />);

const without = { everyday_kcal: null, range_kcal: null };

describe("NeedSection", () => {
  it("always shows both values to choose from", () => {
    show();
    expect(screen.getByRole("button", { name: "Formula 2,450 kcal" })).toBeTruthy();
    expect(screen.queryByText(/workouts|New measurement/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Measured 2,310 kcal" }));
    expect(onChange).toHaveBeenCalledWith("measured");
  });

  it("keeps the used value until a new one is clearly different", () => {
    const used = { measured_kcal: 2300, measured_on: "2026-02-20" };
    const view = show({}, used);
    expect(screen.getByRole("button", { name: "Measured 2,300 kcal" })).toBeTruthy();
    expect(screen.queryByText(/workouts|New measurement/)).toBeNull();
    view.unmount();
    show({ everyday_kcal: 2150 }, used);
    expect(screen.getByRole("button", { name: "Measured 2,150 kcal" })).toBeTruthy();
    expect(screen.getByText("New measurement, 2,300 kcal so far. Saving applies it.")).toBeTruthy();
  });

  it("says what is missing", () => {
    const cases: [Partial<EnergyNeed>, string][] = [
      [{ reason: "few_days", logged_days: 12, needed_days: 17 }, "12 of 17 days fully logged in the last 3 weeks"],
      [{ reason: "few_weights", weigh_days: 5 }, "5 of 8 days with a weight in the last 3 weeks"],
      [{ reason: "uneven_weights" }, "Weigh yourself more evenly over 3 weeks"],
      [{ reason: "uncertain" }, "Your weight still varies too much for an estimate"],
      [{ reason: "implausible" }, "The result is not plausible, entries are probably missing"],
    ];
    for (const [patch, text] of cases) {
      const view = show({ ...without, ...patch });
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.queryByRole("button")).toBeNull();
      view.unmount();
    }
  });

  it("keeps a used value without a new estimate and hides without a profile", () => {
    const view = show({ ...without, reason: "few_days" }, { measured_kcal: 2300, measured_on: "2026-02-20" });
    expect(screen.getByRole("button", { name: "Measured 2,300 kcal" })).toBeTruthy();
    view.unmount();
    expect(show({ ...without, reason: "no_resting" }).container.textContent).toBe("");
  });
});
