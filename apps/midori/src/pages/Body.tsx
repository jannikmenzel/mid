import { useState } from "react";
import { Scale } from "lucide-react";
import { Card, Empty, ErrorNote, Skeleton, Stat, StatRow, date, t, todayIso, useDataChanged, useQuery } from "@mid/ui";
import { DaySwitch } from "../components/DaySwitch";
import { FitnessHeader } from "../components/FitnessHeader";
import { MeasurementSheet, type MeasurementTarget } from "../components/MeasurementSheet";
import { WeightTrend } from "../components/WeightTrend";
import { useApp } from "../lib/app";
import { EARLIEST } from "../lib/bars";
import { MEASURES, amount, change, latest, measureText, monthYear, shortDate, type Measure } from "../lib/format";
import { queries } from "../lib/queries";

const WEIGHT = MEASURES[0];

function since(diff: number, from: string, { factor, unit }: Measure) {
  const rounded = Math.round((diff / factor) * 10) / 10 || 0;
  const change = `${rounded > 0 ? "+" : ""}${amount(rounded)} ${unit}`;
  return t("{change} since {date}", { change, date: shortDate(from) });
}

export default function Body() {
  const { day, params } = useApp();
  const [sheet, setSheet] = useState<MeasurementTarget>(() => (params.new === "1" ? { new: true } : null));
  const measurements = useQuery(queries.measurements());
  const rows = measurements.data ?? [];
  const weighed = rows.filter((m) => m.weight_g !== null);
  const today = todayIso();
  const shown = day ?? today;
  const newest = weighed[weighed.length - 1]?.date;
  const to = newest && newest > today ? newest : today;
  const trend = useQuery(queries.trend(EARLIEST, to));
  const goal = useQuery(queries.weightGoal(today));

  useDataChanged(() => {
    void measurements.reload();
    void trend.reload();
    void goal.reload();
  });

  const known = rows.filter((m) => m.date <= shown);
  const subline = (measure: Measure, last: string) => {
    const delta = last === shown && change(known, measure.key);
    return delta ? since(delta.diff, delta.date, measure) : date(last);
  };

  const target = goal.data?.target_weight_g ?? null;
  const outlook = goal.data?.reached ? t("Target weight reached") : goal.data?.reach_date && t("At this trend in {month}", { month: monthYear(goal.data.reach_date) });

  const create = () => setSheet({ new: true });
  const error = measurements.error ?? trend.error ?? goal.error;

  return (
    <div className="flex flex-col gap-4">
      <FitnessHeader tab="body" add={{ label: t("Add measurement"), onClick: create }} />

      {error && <ErrorNote message={error} />}

      {!measurements.data ? (
        measurements.loading && (
          <Card>
            <Skeleton rows={4} />
          </Card>
        )
      ) : rows.length === 0 ? (
        <Card>
          <Empty icon={<Scale className="size-6" />} title={t("No measurements yet")} />
        </Card>
      ) : (
        <>
          <Card className="overflow-hidden" actions={<DaySwitch />}>
            <StatRow>
              {MEASURES.map((measure) => {
                const last = latest(known, measure.key);
                const own = known.filter((m) => m.date === shown && m[measure.key] !== null).pop();
                return (
                  <button key={measure.key} type="button" className="flex min-w-0 flex-1 text-left hover:bg-subtle" onClick={() => setSheet(own ?? { new: true })}>
                    <Stat label={measure.label} value={last ? measureText(last.value, measure) : "-"} sub={last ? subline(measure, last.date) : undefined} />
                  </button>
                );
              })}
            </StatRow>
          </Card>

          {weighed.length > 1 && trend.data && (
            <WeightTrend trend={trend.data} rows={rows} to={shown}>
              {target !== null && (
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-line px-4 py-3 text-body">
                  <span className="font-medium">{t("Target weight {value}", { value: measureText(target, WEIGHT) })}</span>
                  {outlook && <span className="text-muted">{outlook}</span>}
                </div>
              )}
            </WeightTrend>
          )}
        </>
      )}

      <MeasurementSheet target={sheet} date={shown} onClose={() => setSheet(null)} />
    </div>
  );
}
