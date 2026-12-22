import { describe, expect, it } from "vitest";
import { balancedColumns, percentages } from "./StackBar";

describe("percentages", () => {
  it("always adds up to 100", () => {
    expect(percentages([1, 1, 1])).toEqual([34, 33, 33]);
    expect(percentages([4450, 3050, 2500])).toEqual([45, 30, 25]);
    expect(percentages([3335, 3335, 3330])).toEqual([34, 33, 33]);
    const shares = percentages([123456, 98765, 4321, 777, 1]);
    expect(shares.reduce((s, v) => s + v, 0)).toBe(100);
  });

  it("gives nothing for an empty total", () => {
    expect(percentages([0, 0])).toEqual([0, 0]);
  });
});

describe("balancedColumns", () => {
  it("splits overflowing items evenly over the rows", () => {
    expect(balancedColumns(5, 4)).toBe(3);
    expect(balancedColumns(6, 4)).toBe(3);
    expect(balancedColumns(7, 4)).toBe(4);
    expect(balancedColumns(9, 4)).toBe(3);
  });

  it("keeps one row when everything fits", () => {
    expect(balancedColumns(3, 5)).toBe(3);
    expect(balancedColumns(5, 5)).toBe(5);
    expect(balancedColumns(4, 0)).toBe(1);
  });
});
