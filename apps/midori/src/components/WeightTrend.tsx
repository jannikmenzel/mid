import { useState, type ReactNode } from "react";
import { Card, Empty, FIGURE_LG, RangeBar, date as day, t } from "@mid/ui";
import { type Measurement, type TrendPoint } from "../lib/api";
import { RANGES, rangeStart, type Range } from "../lib/bars";
import { useChoice } from "../lib/choice";
import { MEASURES, amount, measureText } from "../lib/format";
import { ValueLine } from "./ValueLine";

const WEIGHT = MEASURES[0];
const LEAST_SPAN = 2000;

export function WeightTrend({ trend, weighed, to, children }: { trend: TrendPoint[]; weighed: Measurement[]; to: string; children?: ReactNode }) {
  const [range, setRange] = useChoice<Range>("weight-range", RANGES, "3m");
  const [hover, setHover] = useState<string | null>(null);
  const all = trend.map((p) => ({ date: p.date, value: p.weight_g }));
  const from = rangeStart(all, range, to);
  const days = all.filter((d) => d.date >= from);
  const current = days.find((d) => d.date === hover) ?? days[days.length - 1];
  const change = current ? Math.round((current.value - days[0].value) / 100) / 10 || 0 : 0;
  const own = weighed.filter((m) => m.date === hover);

  return (
    <Card className="@container overflow-hidden">
      <div className="flex flex-col gap-1 p-4 pb-2">
        <span className="flex justify-between gap-3 text-xs text-muted">
          {t("Trend")}
          {current && (
            <span className="flex gap-2">
              {days.length > 1 && <span className="tabular">{`${change > 0 ? "+" : ""}${amount(change)} ${WEIGHT.unit}`}</span>}
              <span>{day(current.date)}</span>
            </span>
          )}
        </span>
        <span className={FIGURE_LG}>{current ? measureText(current.value, WEIGHT) : "-"}</span>
      </div>
      {current ? (
        <div className="px-2">
          <ValueLine label={WEIGHT.label} days={days} least={LEAST_SPAN} hover={hover} onHover={setHover}>
            {own.length > 0 && (
              <div className="grid gap-x-4 text-muted">
                {own.map((m) => (
                  <span key={m.id} className="flex justify-between gap-3">
                    {WEIGHT.label}
                    <span className="tabular text-right">{measureText(m.weight_g ?? 0, WEIGHT)}</span>
                  </span>
                ))}
              </div>
            )}
          </ValueLine>
        </div>
      ) : (
        <Empty title={t("No weight in this range")} />
      )}
      {children}
      <RangeBar items={RANGES} value={range} onChange={setRange} />
    </Card>
  );
}
