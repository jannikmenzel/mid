import { describe, expect, it } from "vitest";
import { type SleepDay, type SleepSession } from "./api";
import { nightOf, rateNight, sleepAverage } from "./sleep";

const none = { deep_minutes: null, light_minutes: null, rem_minutes: null, awake_minutes: null };
const session = (date: string, start_time: string, end_time: string, minutes: number): SleepSession => ({ id: `${date}${start_time}`, date, start_time, end_time, minutes, asleep_minutes: minutes, ...none, source: "manual", imported: false });
const day = (date: string, asleep_minutes: number, deep_minutes: number | null = null): SleepDay => ({ date, asleep_minutes, ...none, deep_minutes });

describe("sleep average", () => {
  it("averages times across midnight and leaves naps out of them", () => {
    const sessions = [session("2026-03-01", "23:00", "07:00", 480), session("2026-03-02", "01:00", "08:00", 420), session("2026-03-02", "14:00", "14:30", 30)];
    const average = sleepAverage([day("2026-03-01", 480), day("2026-03-02", 450)], sessions, "2026-03-01", "2026-03-07");
    expect(average).toMatchObject({ asleep_minutes: 465, start_time: "00:00", end_time: "07:30" });
  });

  it("keeps waking up after noon in order", () => {
    const sessions = [session("2026-03-01", "04:00", "12:30", 510), session("2026-03-02", "03:00", "11:30", 510)];
    expect(sleepAverage([day("2026-03-01", 510), day("2026-03-02", 510)], sessions, "2026-03-01", "2026-03-02")).toMatchObject({ start_time: "03:30", end_time: "12:00" });
  });

  it("averages phases only over days that know them", () => {
    const days = [day("2026-03-01", 480, 90), day("2026-03-02", 420), day("2026-03-03", 420, 70)];
    const sessions = days.map((d) => session(d.date, "23:00", "06:00", 420));
    expect(sleepAverage(days, sessions, "2026-03-01", "2026-03-03")).toMatchObject({ deep_minutes: 80, rem_minutes: null });
  });

  it("only looks at the range", () => {
    expect(sleepAverage([day("2026-02-01", 480)], [], "2026-03-01", "2026-03-07")).toBeNull();
    expect(nightOf([], "2026-03-01")).toBeUndefined();
  });
});

describe("night rating", () => {
  it("follows the hours slept", () => {
    const rate = (minutes: number) => rateNight(day("2026-03-01", minutes));
    expect([359, 360, 419, 420, 540, 541].map(rate)).toEqual(["bad", "short", "short", "good", "good", "long"]);
  });

  it("calls a night with much time awake restless", () => {
    const rate = (awake_minutes: number) => rateNight({ ...day("2026-03-01", 450), awake_minutes });
    expect([20, 60, 90].map(rate)).toEqual(["good", "good", "restless"]);
  });
});
