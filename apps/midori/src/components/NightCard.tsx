import { useId } from "react";
import { cx, date as dayText, t, todayIso } from "@mid/ui";
import { type SleepDay } from "../lib/api";
import { hours } from "../lib/format";
import { rateNight, type NightRating } from "../lib/sleep";
import { DayBadge } from "./DayBadge";

const RATINGS: Record<NightRating, { title: string; color: number; lit: number; stars: number }> = {
  good: { title: t("Slept well"), color: 100, lit: 1, stars: 16 },
  long: { title: t("Slept very long"), color: 85, lit: 0.8, stars: 11 },
  restless: { title: t("Slept restlessly"), color: 70, lit: 0.65, stars: 8 },
  short: { title: t("Slept a little short"), color: 60, lit: 0.5, stars: 8 },
  bad: { title: t("Slept too little"), color: 35, lit: 0.22, stars: 4 },
};

const NONE = { title: t("No sleep recorded"), color: 0, lit: 0, stars: 0 };

const STARS = [
  [93, 28, 2],
  [71, 62, 1.6],
  [82, 74, 1.2],
  [61, 24, 1.3],
  [87, 52, 1],
  [76, 20, 1.1],
  [97, 70, 1.3],
  [66, 82, 0.9],
  [55, 58, 1],
  [79, 42, 1.6],
  [90, 84, 1],
  [68, 40, 0.8],
  [84, 14, 0.9],
  [58, 86, 0.8],
  [73, 88, 1],
  [96, 48, 0.8],
];

const CRATERS = [
  [15, 14, 3.2],
  [25, 22, 4],
  [16, 27, 2.2],
  [26, 11, 1.8],
];

function Moon({ lit }: { lit: number }) {
  const id = useId();
  const bulge = 16 * Math.abs(1 - 2 * lit);
  const shape = `M20,4 A16,16 0 0 1 20,36 A${bulge},16 0 0 ${lit > 0.5 ? 1 : 0} 20,4 Z`;
  return (
    <svg viewBox="0 0 40 40" aria-hidden className="relative size-11 shrink-0 -rotate-12">
      <circle cx={20} cy={20} r={16} fill="currentColor" opacity={0.16} />
      {lit > 0 && (
        <>
          <clipPath id={id}>
            <path d={shape} />
          </clipPath>
          <path d={shape} fill="currentColor" />
          <g clipPath={`url(#${id})`} fill="var(--panel)" opacity={0.22}>
            {CRATERS.map(([cx, cy, r]) => (
              <circle key={`${cx}`} cx={cx} cy={cy} r={r} />
            ))}
          </g>
        </>
      )}
    </svg>
  );
}

export function NightCard({ night, date }: { night: SleepDay | undefined; date: string }) {
  const { title, color, lit, stars } = night ? RATINGS[rateNight(night)] : NONE;
  const when = date === todayIso() ? t("Last night") : dayText(date);
  return (
    <DayBadge label={t("Night")} title={title} sub={night ? `${when}, ${hours(night.asleep_minutes)}` : when} color={color} icon={<Moon lit={lit} />}>
      <svg className="size-full">
        {STARS.slice(0, stars).map(([x, y, r], i) => (
          <circle key={`${x}`} cx={`${x}%`} cy={`${y}%`} r={r} fill="currentColor" opacity={0.6} className={cx(i < 3 && "motion-safe:animate-pulse")} style={{ animationDelay: `${i * 0.7}s` }} />
        ))}
      </svg>
    </DayBadge>
  );
}
