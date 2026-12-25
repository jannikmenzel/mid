import { describe, expect, it } from "vitest";
import { addDays } from "@mid/ui";
import { bodyCurve, scoreCurve } from "./curve";

const START = "2026-01-01";
const point = (day: number, weight_g: number, fat_mass_g: number | null = null) => ({ date: addDays(START, day), weight_g, fat_mass_g });

describe("bodyCurve", () => {
  it("moves with body fat at the same weight", () => {
    const curve = bodyCurve([point(0, 80000, 20000), point(30, 80000, 16000)], START);
    expect(curve).toHaveLength(31);
    expect(curve[0].value).toBeGreaterThan(curve[30].value + 3000);
  });

  it("keeps older days without body fat and does not jump when it starts", () => {
    const curve = bodyCurve([point(0, 80000), point(20, 80000, 20000), point(40, 80000, 20000)], START);
    expect(curve).toHaveLength(41);
    for (const { value } of curve) expect(value).toBeCloseTo(100000);
  });

  it("rounds off a step", () => {
    const steps = Array.from({ length: 60 }, (_, i) => point(i, i < 30 ? 80000 : 82000));
    const values = bodyCurve(steps, START).map((p) => p.value);
    const jumps = values.slice(1).map((v, i) => v - values[i]);
    expect(Math.max(...jumps)).toBeLessThan(500);
    expect(Math.min(...jumps)).toBeGreaterThan(-1e-6);
  });

  it("starts at the range", () => {
    const curve = bodyCurve([point(0, 80000), point(30, 82000)], addDays(START, 10));
    expect(curve[0].date).toBe(addDays(START, 10));
    expect(curve).toHaveLength(21);
    expect(bodyCurve([], START)).toEqual([]);
  });
});

describe("scoreCurve", () => {
  const scores = (values: number[]) => values.map((score, i) => ({ date: addDays(START, i * 2), score, steps: null, sleep: null, calories: null, water: null }));

  it("keeps the recorded days and evens out their ups and downs", () => {
    const days = scores(Array.from({ length: 30 }, (_, i) => (i % 2 ? 90 : 50)));
    const curve = scoreCurve(days, START);
    expect(curve.map((d) => d.date)).toEqual(days.map((d) => d.date));
    for (const { value } of curve.slice(3, -3)) expect(Math.abs(value - 70)).toBeLessThan(3);
  });

  it("hardly changes a few days", () => {
    const [first, last] = scoreCurve(scores([60, 75]), START);
    expect(first.value).toBeCloseTo(60, 0);
    expect(last.value).toBeCloseTo(75, 0);
    expect(scoreCurve(scores([60, 75]), "2027-01-01")).toEqual([]);
  });
});
