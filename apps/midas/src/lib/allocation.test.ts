import { describe, expect, it } from "vitest";
import { categoryOptions, evenTargets, fromBp, toBp, totalBp } from "./allocation";
import type { AssetCategory } from "./api";

const cats: AssetCategory[] = [
  { key: "R10", parent: null, name: "Europe", color: "#111111", depth: 0 },
  { key: "R1020", parent: "R10", name: "Western Europe", color: "#222222", depth: 1 },
  { key: "country_DE", parent: "R1020", name: "Germany", color: "#333333", depth: 2 },
];

describe("allocation helpers", () => {
  it("reads percent input as basis points", () => {
    expect(toBp("12,5")).toBe(1250);
    expect(toBp("100")).toBe(10000);
    expect(toBp("0.01")).toBe(1);
    expect(toBp("")).toBeNull();
    expect(toBp("abc")).toBeNull();
    expect(toBp("12.345")).toBeNull();
    expect(toBp("-5")).toBeNull();
    expect(fromBp(1250)).toBe("12.5");
    expect(fromBp(3333)).toBe("33.33");
    expect(fromBp(10000)).toBe("100");
  });

  it("sums rows and spreads targets that add up to 100 %", () => {
    expect(totalBp([{ category: "a", weight_bp: 3000 }, { category: "b", weight_bp: 7000 }])).toBe(10000);
    const even = evenTargets([33.4, 33.3, 33.3]);
    expect(even.reduce((s, v) => s + v, 0)).toBe(10000);
    expect(evenTargets([60, 40])).toEqual([6000, 4000]);
    expect(evenTargets([0, 0])).toEqual([5000, 5000]);
    expect(evenTargets([])).toEqual([]);
  });

  it("names the path of a category", () => {
    const options = categoryOptions(cats);
    expect(options.map((o) => o.value)).toEqual(["R10", "R1020", "country_DE"]);
    expect(options[2].description).toBe("Europe › Western Europe");
    expect(options[0].description).toBeNull();
    expect(categoryOptions(cats, (c) => c.depth === 0)).toHaveLength(1);
  });
});
