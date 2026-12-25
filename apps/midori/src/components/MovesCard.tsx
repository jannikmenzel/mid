import { Flame } from "lucide-react";
import { t, todayIso } from "@mid/ui";
import { amount } from "../lib/format";
import { rateMoves, type MoveRating } from "../lib/rating";
import { DayBadge, FilledIcon, dayLabel } from "./DayBadge";

const TITLES: Record<MoveRating, string> = {
  great: t("Very active"),
  good: t("Moved well"),
  some: t("Moved a bit"),
  little: t("Moved little"),
  recorded: t("Movement recorded"),
  none: t("No movement recorded"),
};

const BEAT = [
  [0, 0],
  [14, 0],
  [18, -5],
  [22, 0],
  [26, 0],
  [29, 6],
  [34, -24],
  [39, 14],
  [43, 0],
  [50, 0],
  [55, -7],
  [61, 0],
];
const BEATS = 3;
const WIDTH = 70;

function pulse(share: number) {
  const height = 0.2 + 0.8 * share;
  const points = Array.from({ length: BEATS }, (_, i) => BEAT.map(([x, y]) => `${i * WIDTH + x},${34 + y * height}`)).flat();
  return [...points, `${BEATS * WIDTH},34`].join(" ");
}

export function MovesCard({ date, steps, active, workouts, targets }: { date: string; steps: number | null; active: number | null; workouts: number; targets: { steps: number | null; active: number | null } }) {
  const { rating, share } = rateMoves({ steps, active, workouts }, targets);
  const title = rating === "little" && date === todayIso() ? t("Moved little so far") : TITLES[rating];
  const when = dayLabel(date);
  return (
    <DayBadge
      label={t("Movement")}
      title={title}
      sub={steps === null ? when : `${when}, ${t("{n} steps", { n: amount(steps, 0) })}`}
      color={rating === "none" ? 0 : 35 + 65 * share}
      icon={<FilledIcon icon={Flame} share={share} />}
    >
      {rating !== "none" && (
        <svg viewBox={`0 0 ${BEATS * WIDTH} 68`} preserveAspectRatio="none" className="absolute inset-y-0 right-0 h-full w-[38%] mask-l-from-40%">
          <polyline points={pulse(share)} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" opacity={0.6} />
        </svg>
      )}
    </DayBadge>
  );
}
