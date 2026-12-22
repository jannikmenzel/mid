import { describe, expect, it } from "vitest";
import { barStep, dayBars, monthStart, rangeBars } from "./bars";

const day = (date: string, value: number | null) => ({ date, value });

describe("days over time", () => {
  it("groups longer ranges into larger periods", () => {
    expect(barStep("2026-12-16", "2026-12-22")).toBe("day");
    expect(barStep("2026-11-22", "2026-12-22")).toBe("day");
    expect(barStep("2026-09-23", "2026-12-22")).toBe("week");
    expect(barStep("2026-07-01", "2026-12-22")).toBe("month");
    expect(barStep("2024-01-01", "2026-12-22")).toBe("month");
    expect(barStep("2023-12-01", "2026-12-22")).toBe("quarter");
    expect(barStep("2018-12-01", "2026-12-22")).toBe("year");
  });

  it("groups earlier on a phone", () => {
    expect(barStep("2026-12-16", "2026-12-22", true)).toBe("day");
    expect(barStep("2026-09-23", "2026-12-22", true)).toBe("week");
    expect(barStep("2026-01-01", "2026-12-22", true)).toBe("month");
    expect(barStep("2025-12-01", "2026-12-22", true)).toBe("quarter");
    expect(barStep("2023-12-01", "2026-12-22", true)).toBe("year");
    const bars = rangeBars([day("2026-11-23", 1000), day("2026-12-22", 3000)], "month", "2026-12-22", true);
    expect(bars.map((b) => b.value)).toEqual([1000, null, null, null, 3000]);
    expect(bars[0].title).toBe("23/11/2026 - 24/11/2026");
  });

  it("finds the start of an earlier month across years", () => {
    expect(monthStart("2026-12-22", 5)).toBe("2026-07-01");
    expect(monthStart("2026-03-31", 11)).toBe("2025-04-01");
    expect(monthStart("2026-01-15", 1)).toBe("2025-12-01");
  });

  it("averages only days with a value and keeps empty periods", () => {
    const bars = dayBars([day("2026-07-01", 1000), day("2026-07-31", 3000), day("2026-08-02", null), day("2026-12-22", 5000)], "2026-07-01", "2026-12-22");
    expect(bars.map((b) => b.key)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(bars.map((b) => b.value)).toEqual([2000, null, null, null, null, 5000]);
    expect(bars.every((b) => b.average)).toBe(true);
  });

  it("ends the last week on the chosen day", () => {
    const bars = dayBars([day("2026-12-15", 1000), day("2026-12-16", 2000), day("2026-12-22", 4000)], "2026-09-23", "2026-12-22");
    expect(bars).toHaveLength(13);
    expect(bars.slice(-2).map((b) => [b.key, b.value])).toEqual([["2026-12-15", 1000], ["2026-12-22", 3000]]);
  });

  it("starts at the first value when everything is shown", () => {
    const days = [day("2026-12-18", null), day("2026-12-20", 5), day("2026-12-22", 7)];
    expect(rangeBars(days, "all", "2026-12-22").map((b) => b.value)).toEqual([5, null, 7]);
    expect(rangeBars([], "all", "2026-12-22")).toHaveLength(1);
    expect(rangeBars(days, "week", "2026-12-22")).toHaveLength(7);
  });

  it("names quarters and years", () => {
    expect(dayBars([], "2023-12-01", "2026-12-22").slice(-1)[0]).toMatchObject({ key: "2026-Q4", label: "Q4 26", title: "Q4 2026", value: null });
    expect(dayBars([], "2018-12-01", "2026-12-22").map((b) => b.label)).toEqual(["2018", "2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"]);
  });
});
