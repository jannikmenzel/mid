import { type SleepDay, type SleepPhases, type SleepSession } from "./api";

export interface SleepAverage extends SleepPhases {
  asleep_minutes: number;
  start_time: string;
  end_time: string;
}

const DAY = 1440;
const NOON = 720;

const minute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const clock = (value: number) => {
  const m = ((Math.round(value) % DAY) + DAY) % DAY;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

export function nightOf(sessions: SleepSession[], date: string): SleepSession | undefined {
  return sessions.filter((s) => s.date === date).reduce<SleepSession | undefined>((longest, s) => (longest && longest.minutes >= s.minutes ? longest : s), undefined);
}

export function sleepAverage(days: SleepDay[], sessions: SleepSession[], from: string, to: string): SleepAverage | null {
  const shown = days.filter((d) => d.date >= from && d.date <= to);
  if (shown.length === 0) return null;
  const nights = shown.flatMap((d) => {
    const night = nightOf(sessions, d.date);
    if (!night) return [];
    const start = (minute(night.start_time) - NOON + DAY) % DAY;
    return [{ start, end: start + night.minutes }];
  });
  const phase = (key: keyof SleepPhases) => {
    const known = shown.flatMap((d) => (d[key] === null ? [] : [d[key]]));
    return known.length ? mean(known) : null;
  };
  return {
    asleep_minutes: mean(shown.map((d) => d.asleep_minutes)),
    start_time: clock(mean(nights.map((n) => n.start)) + NOON),
    end_time: clock(mean(nights.map((n) => n.end)) + NOON),
    deep_minutes: phase("deep_minutes"),
    light_minutes: phase("light_minutes"),
    rem_minutes: phase("rem_minutes"),
    awake_minutes: phase("awake_minutes"),
  };
}

export type NightRating = "good" | "restless" | "long" | "short" | "bad";

const ENOUGH = 420;
const PLENTY = 540;
const TOO_SHORT = 360;
const RESTLESS_SHARE = 0.15;

export function rateNight({ asleep_minutes, awake_minutes }: SleepDay): NightRating {
  if (asleep_minutes < TOO_SHORT) return "bad";
  if (asleep_minutes < ENOUGH) return "short";
  if (awake_minutes !== null && awake_minutes / (asleep_minutes + awake_minutes) >= RESTLESS_SHARE) return "restless";
  return asleep_minutes > PLENTY ? "long" : "good";
}
