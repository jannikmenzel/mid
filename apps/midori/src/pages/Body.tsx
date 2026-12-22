import { useState } from "react";
import { Scale } from "lucide-react";
import { Card, Empty, ErrorNote, FIGURE_LG, Kpi, ListGroup, ListRow, RangeBar, Skeleton, addDays, cx, date, t, todayIso, useDataChanged, useQuery } from "@mid/ui";
import { FitnessHeader } from "../components/FitnessHeader";
import { MeasurementSheet, type MeasurementTarget } from "../components/MeasurementSheet";
import { WeightChart } from "../components/WeightChart";
import { useApp } from "../lib/app";
import { useChoice } from "../lib/choice";
import { MEASURES, amount, change, latest, measureText, shortDate, sourceText, type Measure } from "../lib/format";
import { queries } from "../lib/queries";

const [WEIGHT, BODY_FAT] = MEASURES;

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
  const newestFat = latest(rows, "body_fat_permille");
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
              <div role="group" aria-label={WEIGHT.label} className="px-4 pt-4 pb-3">
                <span className="text-xs text-muted">{WEIGHT.label}</span>
                <div className={cx(FIGURE_LG, "mt-0.5")}>{measureText(newestWeight.value, WEIGHT)}</div>
                <div className="mt-1 text-xs text-muted">{subline(WEIGHT, newestWeight.date)}</div>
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

          {newestFat && (
            <div role="group" aria-label={BODY_FAT.label} className="grid min-w-0">
              <Kpi label={BODY_FAT.label} value={measureText(newestFat.value, BODY_FAT)} sub={subline(BODY_FAT, newestFat.date)} />
            </div>
          )}

          <Card className="overflow-hidden" title={t("Measurements")}>
            <ListGroup>
              {[...rows].reverse().map((row) => (
                <ListRow
                  key={row.id}
                  title={[date(row.date), row.time].filter(Boolean).join(" ")}
                  meta={[row.body_fat_permille === null ? null : `${BODY_FAT.label} ${measureText(row.body_fat_permille, BODY_FAT)}`, row.imported ? sourceText(row.source, true) : null]}
                  value={row.weight_g === null ? undefined : measureText(row.weight_g, WEIGHT)}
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
