import { describe, expect, it } from "vitest";
import { crossed, paces } from "./goals";

describe("crossed", () => {
  it("is true only for the step that reaches the target", () => {
    expect(crossed(1750, 2000, 2000)).toBe(true);
    expect(crossed(2000, 2250, 2000)).toBe(false);
    expect(crossed(1000, 1250, 2000)).toBe(false);
    expect(crossed(0, 250, null)).toBe(false);
  });
});

describe("paces", () => {
  it("offers only the way to the target weight", () => {
    expect(paces(70000, 80000).map((p) => p.value)).toEqual([-825, -550, -275, 0]);
    expect(paces(80000, 70000).map((p) => p.value)).toEqual([0, 275, 550, 825]);
    expect(paces(null, 80000)).toHaveLength(7);
    expect(paces(80000, 80000)).toHaveLength(7);
  });
});
