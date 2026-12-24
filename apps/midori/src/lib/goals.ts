import { t, todayIso, useMoment } from "@mid/ui";
import { api } from "./api";
import { MEASURES, amount, grams, measureText } from "./format";

export const crossed = (before: number, after: number, target: number | null) => Boolean(target) && before < target! && after >= target!;

const PACE_KCAL = 275;

export function paces(target: number | null, weight: number | null): { value: number; label: string }[] {
  const towards = target !== null && weight !== null ? Math.sign(target - weight) : 0;
  return [-3, -2, -1, 0, 1, 2, 3]
    .filter((step) => !step || !towards || Math.sign(step) === towards)
    .map((step) => ({ value: step * PACE_KCAL, label: step ? t("{value} kg/week", { value: `${step > 0 ? "+" : ""}${amount(step / 4, 2)}` }) : t("Hold weight") }));
}

export function useWeightGoal() {
  const moment = useMoment();
  return async <T>(task: () => Promise<T>): Promise<{ result: T; reached: boolean }> => {
    const goal = () => api.weightGoal(todayIso()).catch(() => null);
    const before = await goal();
    const result = await task();
    const after = before?.reached === false ? await goal() : null;
    const reached = after?.reached === true;
    if (reached) void moment.show({ tone: "pos", title: t("Target weight reached"), detail: measureText(after.target_weight_g ?? 0, MEASURES[0]) });
    return { result, reached };
  };
}

export function useProteinGoal() {
  const moment = useMoment();
  return async <T>(date: string, task: () => Promise<T>): Promise<{ result: T; reached: boolean }> => {
    if (date !== todayIso()) return { result: await task(), reached: false };
    const today = () => api.getToday(date).catch(() => null);
    const before = await today();
    const result = await task();
    const after = before && (await today());
    const eaten = after?.eaten.protein.sum ?? 0;
    const reached = after !== null && crossed(before?.eaten.protein.sum ?? 0, eaten, after.targets.protein_g);
    if (reached) void moment.show({ tone: "pos", title: t("Protein target reached"), detail: grams(eaten) });
    return { result, reached };
  };
}
