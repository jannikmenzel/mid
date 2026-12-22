import { useState } from "react";
import { Copy, Utensils } from "lucide-react";
import { Button, Card, Empty, ErrorNote, ListGroup, ListRow, RangeBar, Sheet, Skeleton, addDays, dataChanged, errorMessage, t, todayIso, useDataChanged, useDesktop, useToast } from "@mid/ui";
import { DayBars } from "../components/DayBars";
import { DiaryCard } from "../components/DiaryCard";
import { EntrySheet, type EntryTarget } from "../components/EntrySheet";
import { NutritionHeader } from "../components/NutritionHeader";
import { TargetBreakdown } from "../components/TargetBreakdown";
import { api, type Entry, type Meal } from "../lib/api";
import { useApp } from "../lib/app";
import { EARLIEST, RANGES, dayBars, rangeStart, type Range } from "../lib/bars";
import { useChoice } from "../lib/choice";
import { eatenAverage } from "../lib/eaten";
import { MEALS, grams, kcal, macroParts, mealAt, short } from "../lib/format";
import { queries } from "../lib/queries";
import { useShown } from "../lib/shown";

const sumKcal = (entries: Entry[]) => kcal(entries.reduce((sum, e) => sum + (e.kcal ?? 0), 0));

export default function Nutrition() {
  const { day, params } = useApp();
  const toast = useToast();
  const date = day ?? todayIso();
  const diary = useShown(queries.diary(date), (d) => d.date === date);
  const data = diary.data;
  const targets = useShown(queries.targets(date), (d) => d.date === date);
  const goals = targets.data;
  const explainable = goals && goals.reason !== "no_profile";
  const [explain, setExplain] = useState(false);
  const [range, setRange] = useChoice<Range>("diary-range", RANGES, "week");
  const phone = !useDesktop();
  const history = useShown(queries.diaryDays(EARLIEST, date), (d) => d.to === date);
  const days = history.data?.days ?? [];
  const shown = history.data?.to ?? date;
  const values = days.map((d) => ({ date: d.date, value: d.totals.kcal.sum }));
  const from = rangeStart(values, range, shown);
  const bars = dayBars(values, from, shown, phone);
  const previous = addDays(date, -1);
  const before = useShown(queries.diary(previous), (d) => d.date === previous);
  const last = before.data?.entries ?? [];
  const settled = diary.settled && before.settled;
  const today = date === todayIso();
  const fresh = () => ({ new: true as const, meal: mealAt(new Date().getHours()) });
  const [sheet, setSheet] = useState<EntryTarget>(() => (params.new === "1" ? { ...fresh(), scan: params.scan === "1" } : null));

  useDataChanged(() => {
    void diary.reload();
    void before.reload();
    void targets.reload();
    void history.reload();
  });

  const copy = async (meal: Meal | null) => {
    if (!settled) return;
    try {
      const copied = await api.copyDay(previous, date, meal);
      if (!copied) return toast.warn(t("Already copied"));
      dataChanged();
      toast.success(t("Meals copied"));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const copyLabel = today ? t("Like yesterday") : t("Like the day before");

  const meals = MEALS.map((meal) => ({ meal, entries: (data?.entries ?? []).filter((e) => e.meal === meal.key), before: last.filter((e) => e.meal === meal.key) })).filter((m) => m.entries.length + m.before.length > 0);

  return (
    <div className="flex flex-col gap-4">
      <NutritionHeader tab="nutrition" />

      {diary.error && <ErrorNote message={diary.error} />}

      <DiaryCard day={data} targets={goals} average={eatenAverage(days, from, shown, todayIso())} range={range} onOpen={explainable ? () => setExplain(true) : undefined} />

      <Card
        className="overflow-hidden"
        title={t("Meals")}
        actions={
          data &&
          last.length > 0 && (
            <Button size="sm" variant="ghost" icon={<Copy className="size-3.5" />} onClick={() => void copy(null)}>
              {copyLabel}
            </Button>
          )
        }
      >
        {!data ? (
          diary.loading && <Skeleton rows={4} />
        ) : meals.length === 0 ? (
          <Empty icon={<Utensils className="size-6" />} title={t("Nothing logged yet")} />
        ) : (
          meals.map(({ meal, entries, before }) => (
            <ListGroup key={meal.key} title={meal.label} aside={entries.length > 0 && entries.every((e) => e.kcal !== null) && sumKcal(entries)}>
              {entries.map((e) => (
                <ListRow key={e.id} title={e.name} meta={[grams(e.amount_mg / 1000), ...macroParts(e)]} value={kcal(e.kcal)} onClick={() => diary.settled && setSheet(e)} />
              ))}
              {entries.length === 0 && <ListRow lead={<Copy className="size-4 text-muted" />} title={copyLabel} meta={[before.map((e) => e.name).join(", ")]} onClick={() => void copy(meal.key)} />}
            </ListGroup>
          ))
        )}
      </Card>

      <Card className="@container overflow-hidden" title={t("Calories")}>
        {!history.data ? (
          history.loading && <Skeleton rows={3} />
        ) : bars.every((b) => b.value === null) ? (
          <Empty title={t("Nothing logged in this range")} />
        ) : (
          <DayBars bars={bars} label={t("Calories")} format={kcal} axis={short} least={1500} />
        )}
        <RangeBar items={RANGES} value={range} onChange={setRange} />
      </Card>

      <EntrySheet target={sheet} date={date} onClose={() => setSheet(null)} />
      <Sheet open={explain && goals !== null} onClose={() => setExplain(false)} title={t("Calorie target")}>
        {goals && <TargetBreakdown targets={goals} />}
      </Sheet>
    </div>
  );
}
