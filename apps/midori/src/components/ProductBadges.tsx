import { Badge, t } from "@mid/ui";
import { type Diet, type ProductLabels } from "../lib/api";

const DIETS: Record<Diet, string> = {
  vegan: t("Vegan"),
  vegetarian: t("Vegetarian"),
  pescetarian: t("Pescetarian"),
  omnivore: t("Not vegetarian"),
};

const FREE: Record<string, string> = { gluten: t("Gluten-free"), lactose: t("Lactose-free") };

const ALLERGENS: Record<string, string> = {
  gluten: t("Gluten"),
  milk: t("Milk"),
  eggs: t("Egg"),
  nuts: t("Nuts"),
  peanuts: t("Peanuts"),
  soy: t("Soy"),
  sesame: t("Sesame"),
  mustard: t("Mustard"),
  celery: t("Celery"),
  fish: t("Fish"),
  crustaceans: t("Crustaceans"),
  molluscs: t("Molluscs"),
  lupin: t("Lupin"),
  sulphites: t("Sulphites"),
};

const names = (keys: string[]) => keys.map((key) => ALLERGENS[key] ?? key).join(", ");

export function ProductBadges({ labels, diet = labels.diet }: { labels: ProductLabels; diet?: Diet | null }) {
  const { allergens, traces, free_from } = labels;
  return (
    <div className="flex flex-wrap gap-1.5">
      {diet && <Badge tone={diet === "vegan" || diet === "vegetarian" ? "pos" : "neutral"}>{DIETS[diet]}</Badge>}
      {free_from.map((key) => (
        <Badge key={key} tone="pos">
          {FREE[key] ?? key}
        </Badge>
      ))}
      {allergens.length > 0 && (
        <Badge tone="warn" className="whitespace-normal!">
          {t("Contains {names}", { names: names(allergens) })}
        </Badge>
      )}
      {traces.length > 0 && <Badge className="whitespace-normal!">{t("May contain traces: {names}", { names: names(traces) })}</Badge>}
      {allergens.length + traces.length === 0 && <Badge>{free_from.length > 0 ? t("Other allergens unknown") : t("Allergens unknown")}</Badge>}
    </div>
  );
}
