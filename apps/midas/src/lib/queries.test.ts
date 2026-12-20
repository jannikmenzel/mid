import { describe, expect, test } from "vitest";
import { recentRange } from "./queries";

describe("recentRange", () => {
  test("covers the last 28 days including today", () => {
    expect(recentRange(0, new Date(2026, 11, 19))).toEqual({ from: "2026-11-22", to: "2026-12-19" });
  });

  test("steps back by whole 4 week windows", () => {
    expect(recentRange(1, new Date(2026, 11, 19))).toEqual({ from: "2026-10-25", to: "2026-11-21" });
  });
});
