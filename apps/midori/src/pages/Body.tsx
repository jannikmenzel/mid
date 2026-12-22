import { useState } from "react";
import { Scale } from "lucide-react";
import { Card, Empty, ErrorNote, FIGURE_LG, Kpi, ListGroup, ListRow, RangeBar, Skeleton, addDays, cx, date, t, todayIso, useDataChanged, useQuery } from "@mid/ui";
import { FitnessHeader } from "../components/FitnessHeader";
import { MeasurementSheet, type MeasurementTarget } from "../components/MeasurementSheet";
import { WeightChart } from "../components/WeightChart";
import { type Measurement } from "../lib/api";
import { useApp } from "../lib/app";
import { useChoice } from "../lib/choice";
import { MEASURES, amount, change, latest, measureText, shortDate, sourceText, type Measure } from "../lib/format";
import { queries } from "../lib/queries";

type Range = "30" | "90" | "365" | "all";

const RANGES: { value: Range; label: string }[] = [
  { value: "30", label: t("1M") },
  { value: "90", label: t("3M") },
  { value: "365", label: t("1Y") },
  { value: "all", label: t("All") },
];

function since(diff: number, from: string, { factor, unit }: Measure) {
  const rounded = Math.round((diff / factor) * 10) / 10 || 0;
  const change = `${rounded > 0 ? "+" : ""}${amount(rounded)} ${unit}`;
  return t("{change} since {date}", { change, date: shortDate(from) });
}

function details(row: Measurement) {
  const parts = MEASURES.slice(1).flatMap((m) => {
    const value = row[m.key];
    return value === null ? [] : [`${m.label} ${measureText(value, m)}`];
  });
  return parts.length > 2 ? [...parts.slice(0, 2), `+${parts.length - 2}`] : parts;
}

export default function Body() {
  const { params } = useApp();
  const [range, setRange] = useChoice<Range>("weight-range", RANGES, "90");
  const [sheet, setSheet] = useState<MeasurementTarget>(() => (params.new === "1" ? { new: true } : null));
  const measurements = useQuery(queries.measurements());
  const rows = measurements.data ?? [];
  const weighed = rows.filter((m) => m.weight_g !== null);
  const today = todayIso();
  const newest = weighed[weighed.length - 1]?.date;
  const to = newest && newest > today ? newest : today;
  const from = range === "all" ? (weighed[0]?.date ?? to) : addDays(to, 1 - Number(range));
  const trend = useQuery(queries.trend(from, to));
  const shown = weighed.filter((m) => m.date >= from && m.date <= to);

  useDataChanged(() => {
    void measurements.reload();
    void trend.reload();
  });

  const newestWeight = latest(rows, "weight_g");
  const others = MEASURES.slice(1).flatMap((measure) => {
    const last = latest(rows, measure.key);
    return last ? [{ measure, last }] : [];
  });
  const subline = (measure: Measure, last: string) => {
    const delta = change(rows, measure.key);
    return delta ? since(delta.diff, delta.date, measure) : date(last);
  };

  const create = () => setSheet({ new: true });
  const error = measurements.error ?? trend.error;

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
          {newestWeight && (
            <Card className="@container overflow-hidden">
              <div role="group" aria-label={MEASURES[0].label} className="px-4 pt-4 pb-3">
                <span className="text-xs text-muted">{MEASURES[0].label}</span>
                <div className={cx(FIGURE_LG, "mt-0.5")}>{measureText(newestWeight.value, MEASURES[0])}</div>
                <div className="mt-1 text-xs text-muted">{subline(MEASURES[0], newestWeight.date)}</div>
              </div>
              {weighed.length > 1 && (
                <>
                  {shown.length === 0 ? (
                    <Empty title={t("No weight in this range")} />
                  ) : (
                    <WeightChart values={shown} trend={(trend.data ?? []).filter((p) => p.date >= from && p.date <= to)} from={from} to={to} />
                  )}
                  <RangeBar items={RANGES} value={range} onChange={setRange} />
                </>
              )}
            </Card>
          )}

          {others.length > 0 && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
              {others.map(({ measure, last }) => (
                <div key={measure.key} role="group" aria-label={measure.label} className="grid min-w-0 max-md:last:odd:col-span-2">
                  <Kpi label={measure.label} value={measureText(last.value, measure)} sub={subline(measure, last.date)} />
                </div>
              ))}
            </div>
          )}

          <Card className="overflow-hidden" title={t("Measurements")}>
            <ListGroup>
              {[...rows].reverse().map((row) => (
                <ListRow
                  key={row.id}
                  title={[date(row.date), row.time].filter(Boolean).join(" ")}
                  meta={[...details(row), row.imported ? sourceText(row.source, true) : null]}
                  value={row.weight_g === null ? undefined : measureText(row.weight_g, MEASURES[0])}
                  onClick={() => setSheet(row)}
                />
              ))}
            </ListGroup>
          </Card>
        </>
      )}

      <MeasurementSheet target={sheet} onClose={() => setSheet(null)} />
    </div>
  );
}
