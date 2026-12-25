import { useState } from "react";
import { Footprints, Plus } from "lucide-react";
import { Button, Card, Empty, ErrorNote, ListGroup, ListRow, Placeholder, RangeBar, Skeleton, Stat, StatRow, t, todayIso, useDataChanged, useDesktop } from "@mid/ui";
import { DayBars } from "../components/DayBars";
import { DaySwitch } from "../components/DaySwitch";
import { FitnessHeader } from "../components/FitnessHeader";
import { MovesCard } from "../components/MovesCard";
import { OfGoal } from "../components/OfGoal";
import { WorkoutSheet, type WorkoutTarget } from "../components/WorkoutSheet";
import { useApp } from "../lib/app";
import { EARLIEST, RANGES, rangeBars, type Range } from "../lib/bars";
import { useChoice } from "../lib/choice";
import { KINDS, amount, kcal, sourceText, short } from "../lib/format";
import { queries } from "../lib/queries";
import { useShown } from "../lib/shown";

export default function Activity() {
  const { day, params } = useApp();
  const date = day ?? todayIso();
  const activity = useShown(queries.activity(EARLIEST, date), (d) => d.to === date);
  const data = activity.data;
  const shown = data?.to ?? date;
  const targets = useShown(queries.targets(date), (d) => d.date === date);
  const target = targets.data?.steps ?? null;
  const resting = targets.data?.resting_kcal ?? null;
  const everyday = targets.data?.everyday_kcal ?? null;
  const activeTarget = resting === null || everyday === null ? null : everyday - resting;
  const current = data?.days.find((d) => d.date === shown);
  const workouts = data?.workouts.filter((w) => w.date === shown) ?? [];
  const [range, setRange] = useChoice<Range>("steps-range", RANGES, "week");
  const phone = !useDesktop();
  const [workout, setWorkout] = useState<WorkoutTarget>(() => (params.new === "1" ? { new: true } : null));

  useDataChanged(() => {
    void activity.reload();
    void targets.reload();
  });

  const create = () => setWorkout({ new: true });
  const bars = rangeBars((data?.days ?? []).map((d) => ({ date: d.date, value: d.steps })), range, shown, phone);
  const figure = (value: number | null | undefined) => (!data ? <Placeholder className="w-[5ch]" /> : (value ?? null) === null ? "-" : amount(value as number, 0));

  return (
    <div className="flex flex-col gap-4">
      <FitnessHeader tab="activity" add={{ label: t("Add workout"), onClick: create }} />

      {(activity.error ?? targets.error) && <ErrorNote message={(activity.error ?? targets.error)!} />}

      {data && targets.data && <MovesCard date={shown} steps={current?.steps ?? null} active={current?.active_kcal ?? null} workouts={workouts.length} targets={{ steps: target, active: activeTarget }} />}

      <Card className="overflow-hidden" actions={<DaySwitch />}>
        <StatRow>
          <Stat
            label={t("Steps")}
            value={
              <>
                {figure(current?.steps)}
                <OfGoal value={target === null ? null : amount(target, 0)} />
              </>
            }
          />
          <Stat
            label={t("Active calories")}
            value={
              <>
                {figure(current?.active_kcal)}
                <OfGoal value={activeTarget === null ? null : amount(activeTarget, 0)} />
              </>
            }
          />
        </StatRow>
      </Card>

      <Card className="@container overflow-hidden" title={t("Steps")}>
        {!data ? activity.loading && <Skeleton rows={3} /> : bars.every((b) => b.value === null) ? <Empty title={t("No steps in this range")} /> : <DayBars bars={bars} label={t("Steps")} format={(v) => amount(v, 0)} axis={short} least={1000} />}
        <RangeBar items={RANGES} value={range} onChange={setRange} />
      </Card>

      <Card
        className="overflow-hidden"
        title={t("Workouts")}
        actions={
          workouts.length > 0 && (
            <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} aria-label={t("Add workout")} onClick={create}>
              {t("Add")}
            </Button>
          )
        }
      >
        {!data ? (
          activity.loading && <Skeleton rows={3} />
        ) : workouts.length === 0 ? (
          <Empty
            icon={<Footprints className="size-6" />}
            title={t("No workouts")}
            action={
              <Button icon={<Plus className="size-3.5" />} onClick={create}>
                {t("Add workout")}
              </Button>
            }
          />
        ) : (
          <ListGroup>
            {workouts.map((w) => (
              <ListRow
                key={w.id}
                title={KINDS.find((k) => k.key === w.kind)?.label ?? w.kind}
                meta={[w.start_time, w.minutes === null ? null : `${w.minutes} min`, w.note, sourceText(w.source, w.imported)]}
                value={w.active_kcal === null ? undefined : kcal(w.active_kcal)}
                onClick={() => activity.settled && setWorkout(w)}
              />
            ))}
          </ListGroup>
        )}
      </Card>

      <WorkoutSheet target={workout} date={date} onClose={() => setWorkout(null)} />
    </div>
  );
}
