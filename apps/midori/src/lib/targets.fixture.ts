import { type Targets } from "./api";

export const targets = (patch: Partial<Targets> = {}): Targets => ({
  date: "2026-03-01",
  kcal: 2900,
  reason: null,
  weight_g: 80000,
  weight_date: "2026-02-27",
  age: 36,
  resting_kcal: 1750,
  factor_percent: 140,
  everyday_kcal: 2450,
  workout_kcal: 650,
  workouts_without_kcal: 0,
  adjust_kcal: -200,
  protein_g: null,
  carbs_g: null,
  fat_g: null,
  water_ml: null,
  steps: null,
  ...patch,
});
