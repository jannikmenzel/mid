import { useState } from "react";
import { ChevronLeft, ChevronRight, Scale } from "lucide-react";
import { Card, Empty, ErrorNote, IconButton, Kpi, ListGroup, ListRow, Skeleton, date, t, todayIso, useDataChanged, useQuery } from "@mid/ui";
import { FitnessHeader } from "../components/FitnessHeader";
import { MeasurementSheet, type MeasurementTarget } from "../components/MeasurementSheet";
import { WeightTrend } from "../components/WeightTrend";
import { useApp } from "../lib/app";
import { EARLIEST } from "../lib/bars";
import { MEASURES, amount, change, latest, measureText, monthYear, shortDate, sourceText, type Measure } from "../lib/format";
import { queries } from "../lib/queries";

const [WEIGHT, BODY_FAT] = MEASURES;

const PAGE = 10;

function since(diff: number, from: string, { factor, unit }: Measure) {
  const rounded = Math.round((diff / factor) * 10) / 10 || 0;
  const change = `${rounded > 0 ? "+" : ""}${amount(rounded)} ${unit}`;
  return t("{change} since {date}", { change, date: shortDate(from) });
}

export default function Body() {
  const { params } = useApp();
  const [sheet, setSheet] = useState<MeasurementTarget>(() => (params.new === "1" ? { new: true } : null));
  const [page, setPage] = useState(0);
  const measurements = useQuery(queries.measurements());
  const rows = measurements.data ?? [];
  const weighed = rows.filter((m) => m.weight_g !== null);
  const today = todayIso();
  const newest = weighed[weighed.length - 1]?.date;
  const to = newest && newest > today ? newest : today;
  const trend = useQuery(queries.trend(EARLIEST, to));
  const goal = useQuery(queries.weightGoal(today));

  useDataChanged(() => {
    void measurements.reload();
    void trend.reload();
    void goal.reload();
  });

  const current = MEASURES.flatMap((measure) => {
    const last = latest(rows, measure.key);
    return last ? [{ measure, last }] : [];
  });
  const subline = (measure: Measure, last: string) => {
    const delta = change(rows, measure.key);
    return delta ? since(delta.diff, delta.date, measure) : date(last);
  };

  const target = goal.data?.target_weight_g ?? null;
  const outlook = goal.data?.reached ? t("Target weight reached") : goal.data?.reach_date && t("At this trend in {month}", { month: monthYear(goal.data.reach_date) });

  const pages = Math.ceil(rows.length / PAGE);
  const shownPage = Math.min(page, Math.max(pages - 1, 0));
  const listed = [...rows].reverse().slice(shownPage * PAGE, (shownPage + 1) * PAGE);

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
          <div className="grid auto-cols-fr grid-flow-col gap-3 md:gap-4">
            {current.map(({ measure, last }) => (
              <div key={measure.key} role="group" aria-label={measure.label} className="grid min-w-0">
                <Kpi label={measure.label} value={measureText(last.value, measure)} sub={subline(measure, last.date)} />
              </div>
            ))}
          </div>

          {weighed.length > 1 && trend.data && (
            <WeightTrend trend={trend.data} weighed={weighed} to={to}>
              {target !== null && (
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-line px-4 py-3 text-body">
                  <span className="font-medium">{t("Target {value}", { value: measureText(target, WEIGHT) })}</span>
                  {outlook && <span className="text-muted">{outlook}</span>}
                </div>
              )}
            </WeightTrend>
          )}

          <Card
            className="overflow-hidden"
            title={t("Measurements")}
            actions={
              pages > 1 && (
                <div className="-mr-2 flex shrink-0 items-center gap-1">
                  <IconButton label={t("Previous page")} disabled={shownPage === 0} onClick={() => setPage(shownPage - 1)}>
                    <ChevronLeft className="size-3.5 touch:size-5" />
                  </IconButton>
                  <span className="tabular text-xs text-muted">{`${shownPage + 1} / ${pages}`}</span>
                  <IconButton label={t("Next page")} disabled={shownPage === pages - 1} onClick={() => setPage(shownPage + 1)}>
                    <ChevronRight className="size-3.5 touch:size-5" />
                  </IconButton>
                </div>
              )
            }
          >
            <ListGroup>
              {listed.map((row) => (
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
