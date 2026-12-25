import { useMemo, useState, type ReactNode } from "react";
import { Card, Empty, FIGURE_LG, RangeBar, date as day, t } from "@mid/ui";
import { type Measurement, type TrendPoint } from "../lib/api";
import { RANGES, rangeStart, type Range } from "../lib/bars";
import { useChoice } from "../lib/choice";
import { bodyCurve } from "../lib/curve";
import { MEASURES, amount, measureText } from "../lib/format";
import { ValueLine } from "./ValueLine";

const WEIGHT = MEASURES[0];
const LEAST_SPAN = 2000;

export function WeightTrend({ trend, rows, to, children }: { trend: TrendPoint[]; rows: Measurement[]; to: string; children?: ReactNode }) {
  const [range, setRange] = useChoice<Range>("weight-range", RANGES, "3m");
  const [hover, setHover] = useState<string | null>(null);
  const all = useMemo(() => trend.filter((p) => p.date <= to), [trend, to]);
  const from = rangeStart(
    all.map((p) => ({ date: p.date, value: p.weight_g })),
    range,
    to,
  );
  const curve = useMemo(() => bodyCurve(all, from), [all, from]);
  const days = all.filter((p) => p.date >= from);
  const current = (hover && days.filter((p) => p.date <= hover).pop()) || days[days.length - 1];
  const change = current ? Math.round((current.weight_g - days[0].weight_g) / 100) / 10 || 0 : 0;
  const own = rows
    .filter((m) => m.date === hover)
    .flatMap((m) => MEASURES.flatMap((measure) => (m[measure.key] === null ? [] : [{ id: `${m.id}:${measure.key}`, measure, value: m[measure.key]! }])));

  return (
    <Card className="@container overflow-hidden">
      <div className="flex flex-col gap-1 p-4 pb-2">
        <span className="flex justify-between gap-3 text-xs text-muted">
          {t("Weight trend")}
          {current && (
            <span className="flex gap-2">
              {days.length > 1 && <span className="tabular">{`${change > 0 ? "+" : ""}${amount(change)} ${WEIGHT.unit}`}</span>}
              <span>{day(current.date)}</span>
            </span>
          )}
        </span>
        <span className={FIGURE_LG}>{current ? measureText(current.weight_g, WEIGHT) : "-"}</span>
      </div>
      {current ? (
        <div className="px-2">
          <ValueLine label={t("Weight trend")} days={curve} least={LEAST_SPAN} hover={hover} onHover={setHover}>
            {own.length > 0 && (
              <div className="grid gap-x-4 text-muted">
                {own.map(({ id, measure, value }) => (
                  <span key={id} className="flex justify-between gap-3">
                    {measure.label}
                    <span className="tabular text-right">{measureText(value, measure)}</span>
                  </span>
                ))}
              </div>
            )}
          </ValueLine>
        </div>
      ) : (
        <Empty title={t("No measurements in this range")} />
      )}
      {children}
      <RangeBar items={RANGES} value={range} onChange={setRange} />
    </Card>
  );
}
