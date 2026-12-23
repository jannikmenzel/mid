import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { ListGroup, ListRow, errorMessage, t, useDebounced, useToast } from "@mid/ui";
import { api, type FoodSummary } from "../lib/api";
import { grams, kcal, macroParts, scale } from "../lib/format";

export function useFoodSearch(query: string, active: boolean) {
  const toast = useToast();
  const [found, setFound] = useState<{ query: string; foods: FoodSummary[] } | null>(null);
  const typed = query.trim();
  const settled = useDebounced(typed, 250);

  useEffect(() => {
    if (!active) return;
    let live = true;
    api
      .searchFoods(settled)
      .then((foods) => live && setFound({ query: settled, foods }))
      .catch((e) => live && toast.error(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [settled, active]);

  return found?.query === typed ? found.foods : null;
}

export function FoodResults<T extends FoodSummary>({ foods, title, amountOf, onPick }: { foods: T[]; title: string; amountOf?: (food: T) => number; onPick: (food: T) => void }) {
  return (
    <div className="overflow-hidden rounded-lg border border-line">
      <ListGroup title={title}>
        {foods.map((f) => {
          const mg = amountOf?.(f);
          const shown = mg ? scale(f, mg / 100_000) : f;
          return (
            <ListRow
              key={f.food_ref}
              title={f.name}
              badge={f.favourite && <Star aria-label={t("Favourites")} className="size-3 shrink-0 fill-current text-muted" />}
              meta={[f.brand, mg && grams(mg / 1000), ...macroParts(shown)]}
              value={kcal(shown.kcal)}
              onClick={() => onPick(f)}
            />
          );
        })}
      </ListGroup>
    </div>
  );
}
