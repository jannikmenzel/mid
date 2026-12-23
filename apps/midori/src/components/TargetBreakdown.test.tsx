import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type TargetReason } from "../lib/api";
import { targets } from "../lib/targets.fixture";
import { TargetBreakdown } from "./TargetBreakdown";

const row = (title: string) => screen.getByText(title).closest("li")?.textContent;

describe("TargetBreakdown", () => {
  it("shows how the target is made up", () => {
    render(<TargetBreakdown targets={targets()} />);
    expect(row("Resting energy")).toContain("1,750 kcal");
    expect(row("Resting energy")).toContain("80 kg");
    expect(row("With everyday activity")).toContain("2,450 kcal");
    expect(row("With everyday activity")).toContain("× 1.4");
    expect(row("Workouts")).toContain("+650 kcal");
    expect(row("Own adjustment")).toContain("-200 kcal");
    expect(row("Calorie target")).toContain("2,900 kcal");
    expect(screen.queryByText(/without calories/)).toBeNull();
  });

  it("shows the measured need instead of the formula", () => {
    render(<TargetBreakdown targets={targets({ measured_kcal: 2300, measured_on: "2026-02-20", everyday_kcal: 2300, kcal: 2750 })} />);
    expect(row("Measured need")).toContain("2,300 kcal");
    expect(row("Measured need")).toContain("20/02/2026");
    expect(screen.queryByText("Resting energy")).toBeNull();
    expect(screen.queryByText("With everyday activity")).toBeNull();
  });

  it("says when a workout has no calories", () => {
    render(<TargetBreakdown targets={targets({ workouts_without_kcal: 2 })} />);
    expect(row("Workouts")).toContain("2 workouts without calories");
  });

  it("gives the reason instead of a number", () => {
    const reasons: [TargetReason, string][] = [
      ["no_profile", "No profile yet"],
      ["no_birth_date", "Add your birth date"],
      ["underage", "No calorie target under 18, the formula is for adults"],
      ["no_formula", "Choose a calculation basis"],
      ["no_height", "Add your height"],
      ["no_weight", "Add a weight under Fitness"],
      ["no_factor", "Choose your everyday activity"],
    ];
    for (const [reason, text] of reasons) {
      const view = render(<TargetBreakdown targets={targets({ kcal: null, reason })} />);
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.queryByText(/kcal/)).toBeNull();
      view.unmount();
    }
  });
});
