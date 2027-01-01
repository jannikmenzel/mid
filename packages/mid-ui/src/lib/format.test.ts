import { describe, expect, test } from "vitest";
import { addDays, clock, duration, fileSize, parseMoney, periodLabel, shiftMonth } from "./format";

describe("periodLabel", () => {
  test("names quarters and years", () => {
    expect(periodLabel("2024-Q3")).toBe("Q3 24");
    expect(periodLabel("2024-Q3", true)).toBe("Q3 2024");
    expect(periodLabel("2024")).toBe("2024");
    expect(periodLabel("2024-03")).toBe("Mar 24");
  });
});

describe("parseMoney", () => {
  test("reads cents in both notations", () => {
    expect(parseMoney("12.50")).toBe(1250);
    expect(parseMoney("1,234.50")).toBe(123450);
    expect(parseMoney("1.234,50")).toBe(123450);
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("1..2")).toBeNull();
  });
});

describe("time and size", () => {
  test("formats durations, clocks and file sizes", () => {
    expect(duration(5400)).toBe("1:30 h");
    expect(clock(3725)).toBe("01:02:05");
    expect(fileSize(512)).toBe("512 B");
    expect(fileSize(2048)).toBe("2 KB");
    expect(fileSize(3 * 1024 * 1024)).toBe("3.0 MB");
  });

  test("adds days across month ends", () => {
    expect(addDays("2026-01-30", 3)).toBe("2026-02-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

test("steps from month to month", () => {
  expect([shiftMonth("2026-01-31", -1), shiftMonth("2026-12", 1)]).toEqual(["2025-12-01", "2027-01-01"]);
});
