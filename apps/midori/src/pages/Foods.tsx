import { useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { Button, Card, Empty, ErrorNote, ListGroup, ListRow, Skeleton, t, useDataChanged, useQuery } from "@mid/ui";
import { FoodSheet, type FoodTarget } from "../components/FoodSheet";
import { NutritionHeader } from "../components/NutritionHeader";
import { useQuickLog } from "../components/QuickLog";
import { RecipeSheet, type RecipeTarget } from "../components/RecipeSheet";
import { macrosOf } from "../lib/barcode";
import { kcal, macroParts, scale } from "../lib/format";
import { queries } from "../lib/queries";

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
  const { logButton } = useQuickLog();
  const [food, setFood] = useState<FoodTarget>(null);
  const [recipe, setRecipe] = useState<RecipeTarget>(null);
  const foods = useQuery(queries.foods());
  const recipes = useQuery(queries.recipes());

  useDataChanged(() => {
    void foods.reload();
    void recipes.reload();
  });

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
                    {logButton({ food_ref: `recipe:${r.id}`, name: r.name, amount_mg: r.serving_mg })}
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
