import { describe, expect, it } from "vitest";
import { decimalOf, keepHint, parseDecimal, parseQuantity, retentionEnded } from "./format";

describe("retentionEnded", () => {
  it("ends the day after the deadline", () => {
    expect(retentionEnded("2026-12-31", "2026-12-31")).toBe(false);
    expect(retentionEnded("2026-12-31", "2027-01-01")).toBe(true);
    expect(retentionEnded(null, "2099-01-01")).toBe(false);
    expect(retentionEnded(undefined)).toBe(false);
  });
});

describe("keepHint", () => {
  it("names the deadline only while it runs", () => {
    expect(keepHint("2036-12-31", "2026-12-15")).toContain("2036");
    expect(keepHint("2020-12-31", "2026-12-15")).toBe("");
    expect(keepHint(null, "2026-12-15")).toBe("");
  });
});

describe("numbers typed by hand", () => {
  it("reads both separators, grouping and a percent sign", () => {
    expect(["7,5", "7.5", "1.234,5", "1,234.5", "19 %"].map(parseDecimal)).toEqual([7.5, 7.5, 1234.5, 1234.5, 19]);
    expect(parseQuantity("1:30")).toBe(1.5);
  });

  it("refuses what is no number instead of taking 0", () => {
    expect(parseDecimal("abc")).toBeNull();
    expect(parseQuantity("2 Std.")).toBeNull();
    expect(() => decimalOf("19 x")).toThrow();
    expect(decimalOf(" ")).toBeNull();
  });
});
