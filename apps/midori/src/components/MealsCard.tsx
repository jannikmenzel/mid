import { Apple, Leaf } from "lucide-react";
import { t, todayIso } from "@mid/ui";
import { kcal as kcalText } from "../lib/format";
import { rateEaten, type EatenRating } from "../lib/rating";
import { DayBadge, FilledIcon, dayLabel } from "./DayBadge";

const TITLES: Record<EatenRating, string> = {
  reached: t("Right on target"),
  over: t("Above target"),
  under: t("Below target"),
  recorded: t("Meals logged"),
  none: t("Nothing logged"),
};

const LEAVES = [
  [92, 22, 16, 20],
  [72, 56, 14, -35],
  [83, 60, 11, 80],
  [62, 18, 11, 130],
  [79, 14, 10, -10],
  [96, 66, 10, -60],
  [55, 58, 9, 45],
  [66, 74, 8, 10],
  [87, 44, 8, 160],
];

export function MealsCard({ date, entries, kcal, partial, target }: { date: string; entries: number; kcal: number | null; partial: boolean; target: number | null }) {
  const { rating, share } = rateEaten(entries, kcal, target, partial);
  const running = date === todayIso();
  const title = running && rating === "under" ? t("On the way to your target") : running && rating === "none" ? t("Nothing logged yet") : TITLES[rating];
  const when = dayLabel(date);
  return (
    <DayBadge
      label={t("Meals of the day")}
      title={title}
      sub={entries === 0 || kcal === null ? when : `${when}, ${kcalText(kcal)}`}
      color={rating === "none" ? 0 : rating === "over" ? 60 : 35 + 65 * share}
      icon={<FilledIcon icon={Apple} share={share} />}
    >
      {LEAVES.slice(0, Math.round(share * LEAVES.length)).map(([x, y, size, turn]) => (
        <Leaf key={x} className="absolute fill-current opacity-50" strokeWidth={1} style={{ left: `${x}%`, top: `${y}%`, width: size, height: size, transform: `rotate(${turn}deg)` }} />
      ))}
    </DayBadge>
  );
}
