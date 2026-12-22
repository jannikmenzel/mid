import { type FoodDetail, type FoodSummary, type Macros } from "./api";

export const looksLikeBarcode = (text: string) => /^\d{8,14}$/.test(text.replace(/[\s-]/g, ""));

export function macrosOf(nutrients: Record<string, number>): Macros {
  const value = (key: string) => nutrients[key] ?? null;
  return { kcal: value("energy_kcal"), protein: value("protein"), carbs: value("carbs"), fat: value("fat") };
}

export const fromDetail = (food: FoodDetail): FoodSummary => ({ ...food, ...macrosOf(food.nutrients) });

export function energyDiffers(nutrients: Record<string, number | null | undefined>): boolean {
  const { energy_kcal, protein, carbs, fat, fibre } = nutrients;
  if (energy_kcal == null || protein == null || carbs == null || fat == null) return false;
  const expected = 4 * protein + 4 * carbs + 9 * fat + 2 * (fibre ?? 0);
  return Math.abs(energy_kcal - expected) > Math.max(20, 0.15 * energy_kcal);
}
