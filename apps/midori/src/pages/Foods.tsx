import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { Button, Card, Empty, ErrorNote, IconButton, ListGroup, ListRow, Skeleton, dataChanged, errorMessage, t, todayIso, useDataChanged, useQuery, useToast } from "@mid/ui";
import { DrawnCheck } from "../components/DrawnCheck";
import { FoodSheet, type FoodTarget } from "../components/FoodSheet";
import { NutritionHeader } from "../components/NutritionHeader";
import { RecipeSheet, type RecipeTarget } from "../components/RecipeSheet";
import { api, type Recipe } from "../lib/api";
import { useApp } from "../lib/app";
import { macrosOf } from "../lib/barcode";
import { MEALS, kcal, macroParts, mealAt, scale, shortDate } from "../lib/format";
import { useProteinGoal } from "../lib/goals";
import { queries } from "../lib/queries";

const LOGGED_MS = 1200;

function OwnCard({ title, unit, empty, create, onCreate, count, loading, children }: { title: string; unit: string; empty: string; create: string; onCreate: () => void; count?: number; loading: boolean; children: ReactNode }) {
  return (
    <Card
      className="flex flex-col overflow-hidden"
      title={title}
      meta={Boolean(count) && <span className="text-xs text-muted">{unit}</span>}
      actions={
        Boolean(count) && (
          <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} aria-label={create} onClick={onCreate}>
            {t("Add")}
          </Button>
        )
      }
    >
      {count === undefined ? (
        loading && <Skeleton rows={4} />
      ) : count === 0 ? (
        <div className="my-auto">
          <Empty
            title={empty}
            action={
              <Button icon={<Plus className="size-3.5" />} onClick={onCreate}>
                {create}
              </Button>
            }
          />
        </div>
      ) : (
        <ListGroup>{children}</ListGroup>
      )}
    </Card>
  );
}

export default function Foods() {
  const { day } = useApp();
  const toast = useToast();
  const withProteinGoal = useProteinGoal();
  const [logging, setLogging] = useState<{ id: string; done: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [food, setFood] = useState<FoodTarget>(null);
  const [recipe, setRecipe] = useState<RecipeTarget>(null);
  const foods = useQuery(queries.foods());
  const recipes = useQuery(queries.recipes());

  useDataChanged(() => {
    void foods.reload();
    void recipes.reload();
  });

  useEffect(() => () => clearTimeout(timer.current), []);

  const log = async (r: Recipe) => {
    const date = day ?? todayIso();
    const meal = mealAt(new Date().getHours());
    setLogging({ id: r.id, done: false });
    try {
      await withProteinGoal(date, () => api.addEntries(date, meal, [{ food_ref: `recipe:${r.id}`, amount_mg: r.serving_mg }]));
      dataChanged();
      const label = MEALS.find((m) => m.key === meal)?.label ?? "";
      toast.success(t("{meal}: {name} logged", { meal: date === todayIso() ? label : `${label}, ${shortDate(date)}`, name: r.name }));
      setLogging({ id: r.id, done: true });
      timer.current = setTimeout(() => setLogging(null), LOGGED_MS);
    } catch (e) {
      setLogging(null);
      toast.error(errorMessage(e));
    }
  };

  const newFood = () => setFood({ new: true, name: "" });
  const newRecipe = () => setRecipe({ new: true });
  const error = foods.error ?? recipes.error;

  return (
    <div className="flex flex-col gap-4">
      <NutritionHeader tab="foods" />

      {error && <ErrorNote message={error} />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <OwnCard title={t("Dishes")} unit={t("per serving")} empty={t("No dishes yet")} create={t("New dish")} onCreate={newRecipe} count={recipes.data?.length} loading={recipes.loading}>
          {recipes.data?.map((r) => {
            const serving = scale(r, r.serving_mg / 100_000);
            return (
              <ListRow
                key={r.id}
                title={r.name}
                meta={macroParts(serving)}
                value={
                  <span className="flex items-center gap-2">
                    {kcal(serving.kcal)}
                    <IconButton label={t("Log {name}", { name: r.name })} className="relative z-10 -my-1.5" disabled={logging !== null} onClick={() => void log(r)}>
                      {logging?.id === r.id && logging.done ? <DrawnCheck className="text-pos touch:size-5" /> : <Plus className="size-4 touch:size-5" />}
                    </IconButton>
                  </span>
                }
                onClick={() => setRecipe(r)}
              />
            );
          })}
        </OwnCard>
        <OwnCard title={t("Own foods")} unit={t("per 100 g")} empty={t("No own foods yet")} create={t("New food")} onCreate={newFood} count={foods.data?.length} loading={foods.loading}>
          {foods.data?.map((f) => {
            const macros = macrosOf(f.nutrients);
            return <ListRow key={f.id} title={f.name} meta={[f.brand, ...macroParts(macros)]} value={kcal(macros.kcal)} onClick={() => setFood(f)} />;
          })}
        </OwnCard>
      </div>

      <FoodSheet target={food} onClose={() => setFood(null)} />
      <RecipeSheet target={recipe} onClose={() => setRecipe(null)} />
    </div>
  );
}
