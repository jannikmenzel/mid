import { describe, expect, it } from "vitest";
import { type DayTotals } from "./api";
import { eatenAverage, macroEnergy } from "./eaten";

const day = (date: string, kcal: number, fat: number | null = 10): DayTotals => {
  const total = (sum: number | null) => ({ sum, unknown: sum === null ? 1 : 0 });
  return { date, entries: 1, totals: { kcal: total(kcal), protein: total(20), carbs: total(30), fat: total(fat) } };
};

describe("eaten", () => {
  it("averages days with entries and leaves the running day out", () => {
    const days = [day("2026-02-01", 9000), day("2026-03-01", 2000), day("2026-03-03", 3000, null), day("2026-03-05", 400)];
    expect(eatenAverage(days, "2026-02-27", "2026-03-05", "2026-03-05")).toEqual({ kcal: 2500, protein: 20, carbs: 30, fat: 10 });
    expect(eatenAverage(days, "2026-03-05", "2026-03-05", "2026-03-05")).toBeNull();
    expect(eatenAverage(days, "2026-03-05", "2026-03-05", "2026-03-06")?.kcal).toBe(400);
  });

  it("splits the energy only when every macro is known", () => {
    expect(macroEnergy({ kcal: null, protein: 10, carbs: 20, fat: 10 })).toEqual({ protein: 40, carbs: 80, fat: 90 });
    expect(macroEnergy({ kcal: 100, protein: 10, carbs: 20, fat: null })).toBeNull();
  });
});
