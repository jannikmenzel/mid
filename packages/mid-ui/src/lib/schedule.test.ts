import { describe, expect, it } from "vitest";
import { frequencyLabel, nextDue } from "./schedule";

describe("nextDue", () => {
  it("keeps the day and clamps to the month end", () => {
    expect(nextDue("monthly", "2026-01-31")).toBe("2026-02-28");
    expect(nextDue("monthly_last_day", "2026-01-15")).toBe("2026-02-28");
    expect(nextDue("quarterly", "2026-11-30")).toBe("2027-02-28");
    expect(nextDue("half_yearly", "2026-03-15")).toBe("2026-09-15");
    expect(nextDue("yearly", "2024-02-29")).toBe("2025-02-28");
  });

  it("counts days for weekly and custom steps", () => {
    expect(nextDue("weekly", "2026-01-01")).toBe("2026-01-08");
    expect(nextDue("biweekly", "2026-01-01")).toBe("2026-01-15");
    expect(nextDue("custom", "2026-01-01", 10)).toBe("2026-01-11");
  });

  it("names custom steps with their days", () => {
    expect(frequencyLabel("custom", 10)).toBe("Every 10 days");
    expect(frequencyLabel("yearly")).toBe("Yearly");
  });
});
