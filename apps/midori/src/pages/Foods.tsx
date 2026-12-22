import { useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { Button, Card, Empty, ErrorNote, ListGroup, ListRow, Skeleton, t, useDataChanged, useQuery } from "@mid/ui";
import { FoodSheet, type FoodTarget } from "../components/FoodSheet";
import { NutritionHeader } from "../components/NutritionHeader";
import { RecipeSheet, type RecipeTarget } from "../components/RecipeSheet";
import { kcal, macroParts } from "../lib/format";
import { queries } from "../lib/queries";

function OwnCard({ title, empty, create, onCreate, count, loading, children }: { title: string; empty: string; create: string; onCreate: () => void; count?: number; loading: boolean; children: ReactNode }) {
  return (
    <Card
      className="flex flex-col overflow-hidden"
      title={title}
      meta={Boolean(count) && <span className="text-xs text-muted">{t("per 100 g")}</span>}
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
        <OwnCard title={t("Foods")} empty={t("No own foods yet")} create={t("New food")} onCreate={newFood} count={foods.data?.length} loading={foods.loading}>
          {foods.data?.map((f) => {
            const value = (key: string) => f.nutrients[key] ?? null;
            const macros = { kcal: value("energy_kcal"), protein: value("protein"), carbs: value("carbs"), fat: value("fat") };
            return <ListRow key={f.id} title={f.name} meta={[f.brand, ...macroParts(macros)]} value={kcal(macros.kcal)} onClick={() => setFood(f)} />;
          })}
        </OwnCard>
        <OwnCard title={t("Recipes")} empty={t("No recipes yet")} create={t("New recipe")} onCreate={newRecipe} count={recipes.data?.length} loading={recipes.loading}>
          {recipes.data?.map((r) => (
            <ListRow key={r.id} title={r.name} meta={macroParts(r)} value={kcal(r.kcal)} onClick={() => setRecipe(r)} />
          ))}
        </OwnCard>
      </div>

      <FoodSheet target={food} onClose={() => setFood(null)} />
      <RecipeSheet target={recipe} onClose={() => setRecipe(null)} />
    </div>
  );
}
