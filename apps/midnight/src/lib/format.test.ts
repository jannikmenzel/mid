import { describe, expect, it } from "vitest";
import { keepHint, retentionEnded } from "./format";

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
