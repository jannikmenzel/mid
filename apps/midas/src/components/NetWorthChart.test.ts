import { expect, it } from "vitest";
import { worthCurve } from "./NetWorthChart";

it("rounds off a jump in net worth", () => {
  const curve = worthCurve(Array.from({ length: 180 }, (_, i) => (i < 90 ? 100000 : 200000)));
  const steps = curve.slice(1).map((v, i) => v - curve[i]);
  expect(Math.max(...steps)).toBeLessThan(10000);
  expect(Math.min(...steps)).toBeGreaterThan(-1e-6);
  expect(curve[0]).toBeCloseTo(100000);
  expect(curve[179]).toBeCloseTo(200000);
});

it("hardly changes a few points", () => {
  expect(worthCurve([100, 200])).toEqual([100, 200]);
  for (const [i, value] of worthCurve([100, 200, 300]).entries()) expect(value).toBeCloseTo((i + 1) * 100, 0);
});
