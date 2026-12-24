import { Beef, Dumbbell, Footprints, Moon, Scale, Utensils, type LucideIcon } from "lucide-react";
import { Card, ErrorNote, FIGURE, t, useDataChanged } from "@mid/ui";
import { type WeekMeasure } from "../lib/api";
import { useApp, type Route } from "../lib/app";
import { MEASURES, amount, grams, hours, kcal, measureText, shortDate } from "../lib/format";
import { queries } from "../lib/queries";
import { useShown } from "../lib/shown";

const whole = (value: number) => amount(value, 0);

const TILES: Record<WeekMeasure, { label: string; icon: LucideIcon; route: Route; text: (value: number) => string }> = {
  kcal: { label: t("Calories per day"), icon: Utensils, route: "nutrition", text: kcal },
  protein: { label: t("Protein per day"), icon: Beef, route: "nutrition", text: grams },
  steps: { label: t("Steps per day"), icon: Footprints, route: "activity", text: whole },
  sleep: { label: t("Sleep per night"), icon: Moon, route: "sleep", text: hours },
  workouts: { label: t("Workouts"), icon: Dumbbell, route: "activity", text: whole },
  weight: { label: t("Weight"), icon: Scale, route: "body", text: (value) => measureText(value, MEASURES[0]) },
};

export function WeekCard({ date }: { date: string }) {
  const { go } = useApp();
  const { data, error, reload } = useShown(queries.weekReview(date), (d) => d.date === date);

  useDataChanged(reload);

  if (error) return <ErrorNote message={error} />;
  if (!data?.changes.length) return null;
  return (
    <Card title={t("Week in review")} actions={<span className="tabular text-xs text-muted">{`${shortDate(data.from)} - ${shortDate(data.to)}`}</span>}>
      <ul className="grid gap-3 p-4 lg:auto-cols-fr lg:grid-flow-col">
        {data.changes.map(({ measure, value, before }) => {
          const { label, icon: Icon, route, text } = TILES[measure];
          return (
            <li key={measure}>
              <button type="button" onClick={() => go(route)} className="flex h-full w-full items-center gap-3 rounded-md bg-subtle p-3 text-left hover:bg-hover">
                <Icon className="size-5 shrink-0 text-muted" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-body font-medium">{label}</span>
                  <span className="tabular text-xs text-muted">{t("{value} instead of {before}", { value: text(value), before: text(before) })}</span>
                </span>
                <span className={`${FIGURE} shrink-0 whitespace-nowrap`}>{`${value > before ? "+" : "-"}${text(Math.abs(value - before))}`}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
