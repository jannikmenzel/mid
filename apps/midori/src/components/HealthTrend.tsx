import { useMemo, useState } from "react";
import { Card, Empty, ErrorNote, FIGURE_LG, RangeBar, Skeleton, addDays, cx, date as day, t, todayIso, useDataChanged } from "@mid/ui";
import { EARLIEST, RANGES, rangeStart, type Range } from "../lib/bars";
import { useChoice } from "../lib/choice";
import { scoreCurve } from "../lib/curve";
import { amount, percent } from "../lib/format";
import { queries } from "../lib/queries";
import { useShown } from "../lib/shown";
import { ValueLine } from "./ValueLine";

const LEAST_SPAN = 20;

const PARTS = [
  { key: "steps", label: t("Steps") },
  { key: "sleep", label: t("Sleep") },
  { key: "calories", label: t("Calories") },
  { key: "water", label: t("Water") },
] as const;

export function HealthTrend({ date }: { date: string }) {
  const yesterday = addDays(todayIso(), -1);
  const to = date > yesterday ? yesterday : date;
  const health = useShown(queries.healthScore(EARLIEST, to), (d) => d.to === to);
  const [range, setRange] = useChoice<Range>("health-range", RANGES, "month");
  const [hover, setHover] = useState<string | null>(null);

  useDataChanged(() => void health.reload());

  const all = health.data?.days ?? [];
  const from = rangeStart(all.map((d) => ({ date: d.date, value: d.score })), range, health.data?.to ?? to);
  const curve = useMemo(() => scoreCurve(health.data?.days ?? [], from), [health.data, from]);
  const days = all.filter((d) => d.date >= from);
  const current = days.find((d) => d.date === hover) ?? days[days.length - 1];
  const points = current ? Math.round(current.score) - Math.round(days[0].score) : 0;

  return (
    <Card className="@container overflow-hidden">
      {health.error ? (
        <ErrorNote message={health.error} />
      ) : !health.data ? (
        health.loading && <Skeleton rows={4} />
      ) : (
        <>
          <div role="group" aria-label={t("Health")} className="flex flex-col gap-1 p-4 pb-2">
            <span className="flex justify-between gap-3 text-xs text-muted">
              {t("Health")}
              {current && (
                <span className="flex gap-2">
                  {days.length > 1 && <span className={cx("tabular", points > 0 && "text-pos", points < 0 && "text-neg")}>{t("{n} points", { n: `${points > 0 ? "+" : ""}${amount(points, 0)}` })}</span>}
                  <span>{day(current.date)}</span>
                </span>
              )}
            </span>
            <span className={FIGURE_LG}>{current ? percent(current.score) : "-"}</span>
          </div>
          {current ? (
            <div className="px-2">
              <ValueLine label={t("Health")} days={curve} least={LEAST_SPAN} even hover={hover} onHover={setHover}>
                <div className="grid grid-cols-2 gap-x-4 text-muted">
                  {PARTS.map(({ key, label }) => (
                    <span key={key} className="flex justify-between gap-3">
                      {label}
                      <span className="tabular min-w-[5ch] text-right">{current[key] === null ? "-" : percent(current[key])}</span>
                    </span>
                  ))}
                </div>
              </ValueLine>
            </div>
          ) : (
            <Empty title={t("Not enough data in this range")} />
          )}
        </>
      )}
      <RangeBar items={RANGES} value={range} onChange={setRange} />
    </Card>
  );
}
