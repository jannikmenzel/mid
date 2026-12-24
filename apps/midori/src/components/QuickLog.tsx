import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { IconButton, dataChanged, errorMessage, t, todayIso, useToast } from "@mid/ui";
import { api, type FoodAmount } from "../lib/api";
import { useApp } from "../lib/app";
import { MEALS, mealAt, shortDate } from "../lib/format";
import { useProteinGoal } from "../lib/goals";
import { DrawnCheck } from "./DrawnCheck";

const LOGGED_MS = 1200;

export function useQuickLog() {
  const { day } = useApp();
  const toast = useToast();
  const withProteinGoal = useProteinGoal();
  const [logging, setLogging] = useState<{ food_ref: string; done: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(timer.current), []);

  const log = async ({ food_ref, name, amount_mg }: FoodAmount & { name: string }) => {
    const date = day ?? todayIso();
    const meal = mealAt(new Date().getHours());
    setLogging({ food_ref, done: false });
    try {
      await withProteinGoal(date, () => api.addEntries(date, meal, [{ food_ref, amount_mg }]));
      dataChanged();
      const label = MEALS.find((m) => m.key === meal)?.label ?? "";
      toast.success(t("{meal}: {name} logged", { meal: date === todayIso() ? label : `${label}, ${shortDate(date)}`, name }));
      setLogging({ food_ref, done: true });
      timer.current = setTimeout(() => setLogging(null), LOGGED_MS);
    } catch (e) {
      setLogging(null);
      toast.error(errorMessage(e));
    }
  };

  const logButton = (food: FoodAmount & { name: string }) => (
    <IconButton label={t("Log {name}", { name: food.name })} className="relative z-10 -my-1.5" disabled={logging !== null} onClick={() => void log(food)}>
      {logging?.food_ref === food.food_ref && logging.done ? <DrawnCheck className="text-pos touch:size-5" /> : <Plus className="size-4 touch:size-5" />}
    </IconButton>
  );

  return { logButton, logging: logging !== null };
}
