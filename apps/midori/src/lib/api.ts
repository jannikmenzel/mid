import { invoke } from "@tauri-apps/api/core";
import { api as core } from "@mid/ui";

export type Meal = "breakfast" | "lunch" | "dinner" | "snack";

export interface Macros {
  kcal: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
}

export interface FoodSummary extends Macros {
  food_ref: string;
  name: string;
  brand: string | null;
  portion_name: string | null;
  portion_mg: number | null;
  favourite: boolean;
}

export type Diet = "vegan" | "vegetarian" | "pescetarian" | "omnivore";

export interface DietCheck {
  diet: Diet;
  suits: "yes" | "no" | "maybe" | null;
}

export interface ProductLabels {
  diet: Diet | null;
  allergens: string[];
  traces: string[];
  free_from: string[];
}

export interface FoodDetail extends Omit<FoodSummary, keyof Macros> {
  diet: Diet | null;
  nutrients: Record<string, number>;
}

export interface OwnFood {
  id: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  portion_name: string | null;
  portion_mg: number | null;
  diet: Diet | null;
  nutrients: Record<string, number>;
}

export interface FoodInput extends Omit<OwnFood, "id"> {
  id: string | null;
}

export interface Product {
  barcode: string;
  name: string;
  brand: string | null;
  portion_mg: number | null;
  diet: Diet | null;
  nutrients: Record<string, number>;
}

export interface BarcodeMatch {
  barcode: string | null;
  food: FoodDetail | null;
  product: Product | null;
  diet_check: DietCheck | null;
  labels: ProductLabels | null;
  database: boolean;
}

export interface ProductDatabase {
  date: string;
  products: number;
  bytes: number;
}

export interface Ingredient extends Macros {
  food_ref: string;
  name: string;
  amount_mg: number;
}

export interface Recipe extends Macros {
  id: string;
  name: string;
  servings: number;
  yield_mg: number | null;
  weight_mg: number;
  serving_mg: number;
  ingredients: Ingredient[];
}

export interface RecipeInput {
  id: string | null;
  name: string;
  servings: number;
  yield_mg: number | null;
  ingredients: FoodAmount[];
}

export interface EntryInput {
  id: string | null;
  date: string;
  meal: Meal;
  food_ref: string;
  amount_mg: number;
  refresh?: boolean;
}

export interface Entry extends Macros {
  id: string;
  date: string;
  meal: Meal;
  food_ref: string;
  name: string;
  amount_mg: number;
}

export interface FoodAmount {
  food_ref: string;
  amount_mg: number;
}

export interface UsualFood extends FoodSummary {
  amount_mg: number;
}

export interface Total {
  sum: number | null;
  unknown: number;
}

export interface Day {
  date: string;
  entries: Entry[];
  totals: Record<keyof Macros, Total>;
}

export interface HealthScore {
  date: string;
  score: number;
  steps: number | null;
  sleep: number | null;
  calories: number | null;
  water: number | null;
}

export interface DayTotals {
  date: string;
  entries: number;
  totals: Record<keyof Macros, Total>;
}

export type Source = "manual" | "health_connect";

export type WorkoutKind = "walking" | "running" | "cycling" | "hiking" | "swimming" | "strength" | "yoga" | "team_sport" | "other";

export interface MeasurementValues {
  weight_g: number | null;
  body_fat_permille: number | null;
}

export interface Measurement extends MeasurementValues {
  id: string;
  date: string;
  time: string | null;
  source: Source;
  imported: boolean;
}

export interface MeasurementInput extends Omit<Measurement, "id" | "source" | "imported"> {
  id: string | null;
}

export interface TrendPoint {
  date: string;
  weight_g: number;
  fat_mass_g: number | null;
}

export interface DayValues {
  steps: number | null;
  active_kcal: number | null;
}

export interface DayActivity extends DayValues {
  date: string;
  steps_source: Source | null;
  active_kcal_source: Source | null;
  manual: DayValues;
}

export interface WorkoutInput {
  id: string | null;
  date: string;
  start_time: string | null;
  minutes: number | null;
  kind: WorkoutKind;
  active_kcal: number | null;
  note: string | null;
}

export interface Workout extends Omit<WorkoutInput, "id"> {
  id: string;
  source: Source;
  imported: boolean;
}

export interface SleepPhases {
  deep_minutes: number | null;
  light_minutes: number | null;
  rem_minutes: number | null;
  awake_minutes: number | null;
}

export interface SleepInput {
  id: string | null;
  date: string;
  start_time: string;
  end_time: string;
}

export interface SleepSession extends SleepInput, SleepPhases {
  id: string;
  minutes: number;
  asleep_minutes: number;
  source: Source;
  imported: boolean;
}

export interface SleepDay extends SleepPhases {
  date: string;
  asleep_minutes: number;
}

export interface Sleep {
  from: string;
  to: string;
  days: SleepDay[];
  sessions: SleepSession[];
}

export type Sex = "female" | "male";

export interface Profile {
  sex: Sex | null;
  birth_date: string | null;
  height_mm: number | null;
  activity_factor_percent: number | null;
  target_weight_g: number | null;
  adjust_kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  water_ml: number | null;
  steps: number | null;
  diet: Diet | null;
}

export interface WeightGoal {
  date: string;
  target_weight_g: number | null;
  weight_g: number | null;
  change_g_per_week: number | null;
  reach_date: string | null;
  reached: boolean;
}

export type TargetReason = "no_profile" | "no_birth_date" | "underage" | "no_formula" | "no_height" | "no_weight" | "no_factor" | "no_positive_target";

export interface Targets {
  date: string;
  kcal: number | null;
  reason: TargetReason | null;
  weight_g: number | null;
  weight_date: string | null;
  age: number | null;
  resting_kcal: number | null;
  factor_percent: number | null;
  formula_kcal: number | null;
  measured_kcal: number | null;
  measured_on: string | null;
  everyday_kcal: number | null;
  workout_kcal: number;
  workouts_without_kcal: number;
  adjust_kcal: number;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  water_ml: number | null;
  steps: number | null;
}

export type NeedReason = "no_resting" | "few_days" | "few_weights" | "uneven_weights" | "uncertain" | "implausible";

export interface EnergyNeed {
  date: string;
  reason: NeedReason | null;
  days: number;
  logged_days: number;
  needed_days: number;
  weigh_days: number;
  needed_weights: number;
  eaten_kcal: number | null;
  weight_change_g_per_week: number | null;
  workout_kcal: number | null;
  everyday_kcal: number | null;
  range_kcal: number | null;
  formula_kcal: number | null;
}

export interface TodayWorkout {
  id: string;
  kind: WorkoutKind;
  start_time: string | null;
  minutes: number | null;
  active_kcal: number | null;
}

export interface Today {
  date: string;
  entries: number;
  eaten: Record<keyof Macros, Total>;
  targets: Targets;
  water_ml: number;
  last_water_id: string | null;
  steps: number | null;
  steps_source: Source | null;
  active_kcal: number | null;
  active_kcal_source: Source | null;
  workouts: TodayWorkout[];
  weight_trend_g: number | null;
}

export type WeekMeasure = "kcal" | "protein" | "steps" | "sleep" | "workouts" | "weight";

export interface WeekChange {
  measure: WeekMeasure;
  value: number;
  before: number;
}

export interface WeekReview {
  date: string;
  from: string;
  to: string;
  changes: WeekChange[];
}

export interface NutrientRow {
  key: string;
  group: string;
  unit: string;
  name_en: string;
  name_de: string;
  sum: number | null;
  average: number | null;
  reference: number | null;
  maximum: boolean;
  unknown: number;
  entries: number;
}

export interface NutrientSource {
  food_ref: string;
  name: string;
  average: number;
  share: number;
}

export interface NutrientIdea extends FoodSummary {
  amount_mg: number;
  value: number;
  eaten_before: boolean;
}

export interface NutrientDetail {
  key: string;
  unit: string;
  from: string;
  to: string;
  sources: NutrientSource[];
  ideas: NutrientIdea[];
}

export interface Activity {
  from: string;
  to: string;
  days: DayActivity[];
  workouts: Workout[];
}

export interface HealthStatus {
  availability: "available" | "update_required" | "unsupported";
  steps: boolean;
  active_calories: boolean;
  exercise: boolean;
  sleep: boolean;
  weight: boolean;
  body_fat: boolean;
}

export interface HealthImport {
  status: HealthStatus;
  found: boolean;
  days: number;
  workouts: number;
  sleep: number;
  body: number;
}

export const api = {
  ...core,
  searchFoods: (query: string, limit?: number) => invoke<FoodSummary[]>("search_foods", { query, limit }),
  getFood: (foodRef: string) => invoke<FoodDetail>("get_food", { foodRef }),
  listFoods: () => invoke<OwnFood[]>("list_foods"),
  saveFood: (input: FoodInput) => invoke<string>("save_food", { input }),
  deleteFood: (id: string) => invoke<void>("delete_food", { id }),
  setFavourite: (foodRef: string, on: boolean) => invoke<void>("set_favourite", { foodRef, on }),
  findBarcode: (barcode: string) => invoke<BarcodeMatch>("find_barcode", { barcode }),
  scanBarcode: () => invoke<string | null>("scan_barcode"),
  productDatabase: () => invoke<ProductDatabase | null>("product_database"),
  loadProducts: () => invoke<ProductDatabase>("load_products"),
  deleteProducts: () => invoke<void>("delete_products"),
  listRecipes: () => invoke<Recipe[]>("list_recipes"),
  saveRecipe: (input: RecipeInput) => invoke<string>("save_recipe", { input }),
  deleteRecipe: (id: string) => invoke<void>("delete_recipe", { id }),
  getDiary: (date: string) => invoke<Day>("get_diary", { date }),
  healthScore: (from: string, to: string) => invoke<HealthScore[]>("health_score", { from, to }),
  diaryDays: (from: string, to: string) => invoke<DayTotals[]>("diary_days", { from, to }),
  saveEntry: (input: EntryInput) => invoke<Entry>("save_entry", { input }),
  addEntries: (date: string, meal: Meal, foods: FoodAmount[]) => invoke<Entry[]>("add_entries", { date, meal, foods }),
  usualFoods: (date: string, meal: Meal) => invoke<UsualFood[]>("usual_foods", { date, meal }),
  deleteEntry: (id: string) => invoke<void>("delete_entry", { id }),
  listMeasurements: (from: string, to: string) => invoke<Measurement[]>("list_measurements", { from, to }),
  saveMeasurement: (input: MeasurementInput) => invoke<string>("save_measurement", { input }),
  deleteMeasurement: (id: string) => invoke<void>("delete_measurement", { id }),
  weightTrend: (from: string, to: string) => invoke<TrendPoint[]>("weight_trend", { from, to }),
  getProfile: () => invoke<Profile | null>("get_profile"),
  saveProfile: (input: Profile) => invoke<void>("save_profile", { input }),
  getTargets: (date: string) => invoke<Targets>("get_targets", { date }),
  energyNeed: (date: string) => invoke<EnergyNeed>("energy_need", { date }),
  applyEnergyNeed: (on: boolean) => invoke<void>("apply_energy_need", { on }),
  weightGoal: (date: string) => invoke<WeightGoal>("weight_goal", { date }),
  getToday: (date: string) => invoke<Today>("get_today", { date }),
  weekReview: (date: string) => invoke<WeekReview>("week_review", { date }),
  addWater: (date: string, ml: number) => invoke<string>("add_water", { date, ml }),
  deleteWater: (id: string) => invoke<void>("delete_water", { id }),
  nutrientReport: (from: string, to: string) => invoke<NutrientRow[]>("nutrient_report", { from, to }),
  nutrientDetail: (key: string, from: string, to: string) => invoke<NutrientDetail>("nutrient_detail", { key, from, to }),
  listActivity: (from: string, to: string) => invoke<Activity>("list_activity", { from, to }),
  saveWorkout: (input: WorkoutInput) => invoke<string>("save_workout", { input }),
  deleteWorkout: (id: string) => invoke<void>("delete_workout", { id }),
  listSleep: (from: string, to: string) => invoke<Sleep>("list_sleep", { from, to }),
  saveSleep: (input: SleepInput) => invoke<string>("save_sleep", { input }),
  deleteSleep: (id: string) => invoke<void>("delete_sleep", { id }),
  healthStatus: () => invoke<HealthStatus>("health_status"),
  healthConnect: () => invoke<HealthStatus>("health_connect"),
  healthOpenSettings: () => invoke<void>("health_open_settings"),
  healthImport: () => invoke<HealthImport>("health_import"),
};
