import { useState } from "react";
import { BookmarkPlus, Utensils } from "lucide-react";
import { Card, Empty, ErrorNote, IconButton, ListGroup, ListRow, RangeBar, Sheet, Skeleton, t, todayIso, useDataChanged, useDesktop, useToast, useQuery, useRemembered } from "@mid/ui";
import { DayBars } from "../components/DayBars";
import { DiaryCard } from "../components/DiaryCard";
import { EntrySheet, type EntryTarget } from "../components/EntrySheet";
import { MealsCard } from "../components/MealsCard";
import { NutritionHeader } from "../components/NutritionHeader";
import { RecipeSheet, type RecipeTarget } from "../components/RecipeSheet";
import { TargetBreakdown } from "../components/TargetBreakdown";
import { api, type Entry } from "../lib/api";
import { useApp } from "../lib/app";
import { EARLIEST, LATEST, RANGES, dayBars, rangeStart, type Range } from "../lib/bars";
import { eatenAverage } from "../lib/eaten";
import { MEALS, grams, kcal, macroParts, mainMealAt, mealAt, short } from "../lib/format";
import { fromDetail } from "../lib/barcode";
import { queries } from "../lib/queries";
import { useShown } from "../lib/shown";

const sumKcal = (entries: Entry[]) => kcal(entries.reduce((sum, e) => sum + (e.kcal ?? 0), 0));

export default function Nutrition() {
  const { day, params } = useApp();
  const toast = useToast();
  const [dish, setDish] = useState<RecipeTarget>(null);
  const date = day ?? todayIso();
  const diary = useShown(queries.diary(date), (d) => d.date === date);
  const data = diary.data;
  const targets = useShown(queries.targets(date), (d) => d.date === date);
  const goals = targets.data;
  const explainable = goals && goals.reason !== "no_profile";
  const [explain, setExplain] = useState(false);
  const [range, setRange] = useRemembered<Range>("diary-range", "week", RANGES);
  const phone = !useDesktop();
  const history = useQuery(queries.diaryDays(EARLIEST, LATEST));
  const days = history.data?.days ?? [];
  const values = days.map((d) => ({ date: d.date, value: d.totals.kcal.sum }));
  const from = rangeStart(values, range, date);
  const bars = dayBars(values, from, date, phone);
  const [sheet, setSheet] = useState<EntryTarget>(() => {
    if (params.new !== "1") return null;
    const scan = params.scan === "1";
    return { new: true, meal: (scan ? mainMealAt : mealAt)(new Date().getHours()), scan };
  });

  useDataChanged(() => {
    void diary.reload();
    void targets.reload();
    void history.reload();
  });

  const asDish = async (entries: Entry[]) => {
    const foods = await Promise.all(entries.map((e) => api.getFood(e.food_ref).then(fromDetail).catch(() => null)));
    const missing = entries.filter((_, i) => !foods[i]);
    if (missing.length > 0) toast.warn(t("No longer available: {names}", { names: missing.map((e) => e.name).join(", ") }));
    const parts = entries.flatMap((e, i) => {
      const food = foods[i];
      return food ? [{ food_ref: e.food_ref, name: food.name, per100: food, amount_mg: e.amount_mg }] : [];
    });
    if (parts.length > 0) setDish({ new: true, parts });
  };

  const error = diary.error ?? targets.error ?? history.error;
  const meals = MEALS.map((meal) => ({ meal, entries: (data?.entries ?? []).filter((e) => e.meal === meal.key) })).filter((m) => m.entries.length > 0);

  return (
    <div className="flex flex-col gap-4">
      <NutritionHeader tab="nutrition" />

      {error && <ErrorNote message={error} />}

      {data && goals && <MealsCard date={data.date} entries={data.entries.length} kcal={data.totals.kcal.sum} partial={data.totals.kcal.unknown > 0} target={goals.kcal} />}

      <DiaryCard day={data} targets={goals} average={eatenAverage(days, from, date, todayIso())} range={range} onOpen={explainable ? () => setExplain(true) : undefined} />

      <Card className="overflow-hidden" title={t("Meals")}>
        {!data ? (
          diary.loading && <Skeleton rows={4} />
        ) : meals.length === 0 ? (
          <Empty icon={<Utensils className="size-6" />} title={t("Nothing logged yet")} />
        ) : (
          meals.map(({ meal, entries }) => (
            <ListGroup
              key={meal.key}
              title={meal.label}
              aside={
                <span className="flex items-center gap-1">
                  {entries.every((e) => e.kcal !== null) && sumKcal(entries)}
                  {entries.length > 1 && (
                    <IconButton label={t("Save {meal} as dish", { meal: meal.label })} className="-my-1.5 -mr-2 touch:-my-2.5" onClick={() => diary.settled && void asDish(entries)}>
                      <BookmarkPlus className="size-3.5 touch:size-5" />
                    </IconButton>
                  )}
                </span>
              }
            >
              {entries.map((e) => (
                <ListRow key={e.id} title={e.name} meta={[grams(e.amount_mg / 1000), ...macroParts(e)]} value={kcal(e.kcal)} onClick={() => diary.settled && setSheet(e)} />
              ))}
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
      <RecipeSheet target={dish} onClose={() => setDish(null)} />
      <Sheet open={explain && goals !== null} onClose={() => setExplain(false)} title={t("Calorie target")}>
        {goals && <TargetBreakdown targets={goals} />}
      </Sheet>
    </div>
  );
}
