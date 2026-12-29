import { useEffect, useRef, useState } from "react";
import { RefreshCw, Undo2 } from "lucide-react";
import { Button, Card, ErrorNote, FIGURE_LG, IconButton, Meter, PageHeader, Skeleton, dataChanged, doneMessage, errorMessage, t, todayIso, useDataChanged, useMoment, useSyncStatus, useToast } from "@mid/ui";
import { DaySwitch } from "../components/DaySwitch";
import { EatenCard } from "../components/EatenCard";
import { HealthTrend } from "../components/HealthTrend";
import { OfGoal } from "../components/OfGoal";
import { WeekCard } from "../components/WeekCard";
import { WeightLine } from "../components/WeightLine";
import { api } from "../lib/api";
import { useApp } from "../lib/app";
import { MEASURES, amount, kcal, measureText } from "../lib/format";
import { crossed } from "../lib/goals";
import { connected, syncAll, useHealth } from "../lib/health";
import { queries } from "../lib/queries";
import { useShown } from "../lib/shown";

const GLASS_ML = 250;

const millilitres = (value: number) => `${amount(value, 0)} ml`;

export default function Today() {
  const { day, go } = useApp();
  const toast = useToast();
  const moment = useMoment();
  const date = day ?? todayIso();
  const today = useShown(queries.today(date), (d) => d.date === date);
  const data = today.data;
  const trend = useShown(queries.weightLine(date), (d) => d.date === date);
  const line = trend.data?.points ?? [];
  const { info } = useSyncStatus();
  const { status } = useHealth();
  const canSync = Boolean(info?.configured) || connected(status);
  const [syncing, setSyncing] = useState(false);
  const adding = useRef(0);
  const [undone, setUndone] = useState<string | null>(null);

  useEffect(() => {
    adding.current = 0;
  }, [today.data]);

  useDataChanged(() => {
    void today.reload();
    void trend.reload();
  });

  const add = async () => {
    const target = data?.targets.water_ml ?? null;
    const before = (data?.water_ml ?? 0) + adding.current;
    const drunk = before + GLASS_ML;
    adding.current += GLASS_ML;
    try {
      await api.addWater(date, GLASS_ML);
      dataChanged();
      if (data && date === todayIso() && today.settled && crossed(before, drunk, target)) {
        void moment.show({ tone: "pos", title: t("Water target reached"), detail: millilitres(drunk) });
      }
    } catch (e) {
      adding.current -= GLASS_ML;
      toast.error(errorMessage(e));
    }
  };

  const undo = async (id: string) => {
    setUndone(id);
    try {
      await api.deleteWater(id);
      dataChanged();
    } catch (e) {
      setUndone(null);
      toast.error(errorMessage(e));
    }
  };

  const sync = async () => {
    setSyncing(true);
    try {
      const done = doneMessage(await syncAll());
      if (done) toast.success(done);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSyncing(false);
    }
  };

  const targets = data?.targets;
  const weight = targets?.weight_g ?? null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("Today")}
        subtitle={t("Food, water and activity.")}
        actions={
          canSync && (
            <Button variant="ghost" aria-label={t("Sync now")} title={t("Sync now")} icon={<RefreshCw className="size-4 touch:size-5" />} loading={syncing} onClick={() => void sync()} />
          )
        }
      />

      {(today.error ?? trend.error) && <ErrorNote message={(today.error ?? trend.error)!} />}

      {!data || !targets ? (
        today.loading && (
          <Card actions={<DaySwitch />}>
            <Skeleton rows={6} />
          </Card>
        )
      ) : (
        <>
          <EatenCard totals={data.eaten} entries={data.entries} targets={targets} onOpen={() => go("nutrition")} />

          <HealthTrend date={date} />

          <WeekCard date={date} />

          <div className="grid grid-cols-1 gap-4">
            <Card className="overflow-hidden">
              <div role="group" aria-label={t("Steps")} className="h-full">
                <button type="button" className="flex h-full w-full flex-col justify-between gap-3 p-4 text-left hover:bg-subtle" onClick={() => go("activity")}>
                  <span className="flex flex-col gap-1">
                    <span className="flex justify-between gap-3 text-xs text-muted">
                      {t("Steps")}
                      {!!data.active_kcal && <span className="tabular">{t("{value} active", { value: kcal(data.active_kcal) })}</span>}
                    </span>
                    <span className={FIGURE_LG}>
                      {data.steps === null ? "-" : amount(data.steps, 0)}
                      <OfGoal value={targets.steps === null ? null : amount(targets.steps, 0)} />
                    </span>
                  </span>
                  {targets.steps !== null && <Meter tone="pos" label={t("Steps")} value={data.steps ?? 0} max={targets.steps} />}
                </button>
              </div>
            </Card>

            <Card>
              <div role="group" aria-label={t("Water")} className="flex h-full items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 flex-1 flex-col gap-3">
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="text-xs text-muted">{t("Water")}</span>
                    <span className={FIGURE_LG}>
                      {targets.water_ml === null ? millilitres(data.water_ml) : amount(data.water_ml, 0)}
                      <OfGoal value={targets.water_ml === null ? null : millilitres(targets.water_ml)} />
                    </span>
                  </span>
                  {targets.water_ml !== null && <Meter tone="pos" label={t("Water")} value={data.water_ml} max={targets.water_ml} />}
                </div>
                <span className="flex shrink-0 items-center gap-1">
                  {data.last_water_id && (
                    <IconButton label={t("Undo")} disabled={data.last_water_id === undone} onClick={() => today.settled && data.last_water_id && void undo(data.last_water_id)}>
                      <Undo2 className="size-3.5 touch:size-5" />
                    </IconButton>
                  )}
                  <Button size="sm" onClick={() => void add()}>{`+${millilitres(GLASS_ML)}`}</Button>
                </span>
              </div>
            </Card>

            <Card className="overflow-hidden">
              <div role="group" aria-label={t("Weight")} className="h-full">
                <button type="button" className="flex h-full w-full items-start gap-6 p-4 text-left hover:bg-subtle" onClick={() => go("body")}>
                  <span className="flex shrink-0 flex-col gap-1">
                    <span className="text-xs text-muted">{t("Weight")}</span>
                    <span className={FIGURE_LG}>{weight === null ? "-" : measureText(weight, MEASURES[0])}</span>
                    {data.weight_trend_g !== null && <span className="tabular text-xs text-muted">{t("Trend {value}", { value: measureText(data.weight_trend_g, MEASURES[0]) })}</span>}
                  </span>
                  {line.length > 0 && <WeightLine trend={line} />}
                </button>
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
