import { t, todayIso, useMoment } from "@mid/ui";
import { api } from "./api";
import { grams } from "./format";

export const crossed = (before: number, after: number, target: number | null) => Boolean(target) && before < target! && after >= target!;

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
