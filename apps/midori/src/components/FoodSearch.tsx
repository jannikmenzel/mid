import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { ListGroup, ListRow, errorMessage, t, useDebounced, useToast } from "@mid/ui";
import { api, type FoodSummary } from "../lib/api";
import { kcal, macroParts } from "../lib/format";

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

export function FoodResults({ foods, title, onPick }: { foods: FoodSummary[]; title: string; onPick: (food: FoodSummary) => void }) {
  return (
    <div className="overflow-hidden rounded-lg border border-line">
      <ListGroup title={title}>
        {foods.map((f) => (
          <ListRow
            key={f.food_ref}
            title={f.name}
            badge={f.favourite && <Star aria-label={t("Favourites")} className="size-3 shrink-0 fill-current text-muted" />}
            meta={[f.brand, ...macroParts(f)]}
            value={kcal(f.kcal)}
            onClick={() => onPick(f)}
          />
        ))}
      </ListGroup>
    </div>
  );
}
