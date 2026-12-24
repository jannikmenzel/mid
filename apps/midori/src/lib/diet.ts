import { t } from "@mid/ui";
import { type Diet, type DietCheck } from "./api";

export const DIETS: { value: Diet; label: string }[] = [
  { value: "pescetarian", label: t("Pescetarian") },
  { value: "vegetarian", label: t("Vegetarian") },
  { value: "vegan", label: t("Vegan") },
];

const HINTS: Record<Exclude<Diet, "omnivore">, { no: string; maybe: string; unknown: string }> = {
  vegan: { no: t("Not vegan"), maybe: t("Maybe not vegan"), unknown: t("No information whether it is vegan") },
  vegetarian: { no: t("Not vegetarian"), maybe: t("Maybe not vegetarian"), unknown: t("No information whether it is vegetarian") },
  pescetarian: { no: t("Not pescetarian"), maybe: t("Maybe not pescetarian"), unknown: t("No information whether it is pescetarian") },
};

export function dietHint(check: DietCheck | null | undefined): string | null {
  if (!check || check.diet === "omnivore" || check.suits === "yes") return null;
  return HINTS[check.diet][check.suits ?? "unknown"];
}
