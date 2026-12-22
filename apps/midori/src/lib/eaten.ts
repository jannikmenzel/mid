import { type DayTotals, type Macros, type Total } from "./api";

type Totals = Record<keyof Macros, Total>;

const PER_GRAM = { protein: 4, carbs: 4, fat: 9 } as const;

export function macroEnergy(macros: Macros): Record<keyof typeof PER_GRAM, number> | null {
  const { protein, carbs, fat } = macros;
  if (protein === null || carbs === null || fat === null) return null;
  return { protein: protein * PER_GRAM.protein, carbs: carbs * PER_GRAM.carbs, fat: fat * PER_GRAM.fat };
}

export const sums = (totals: Totals): Macros => ({ kcal: totals.kcal.sum, protein: totals.protein.sum, carbs: totals.carbs.sum, fat: totals.fat.sum });

export function eatenAverage(days: DayTotals[], from: string, to: string, today: string): Macros | null {
  const shown = days.filter((d) => d.date >= from && d.date <= to && d.date < today);
  if (shown.length === 0) return null;
  const mean = (key: keyof Macros) => {
    const known = shown.flatMap(({ totals }) => (totals[key].sum === null ? [] : [totals[key].sum]));
    return known.length ? known.reduce((sum, v) => sum + v, 0) / known.length : null;
  };
  return { kcal: mean("kcal"), protein: mean("protein"), carbs: mean("carbs"), fat: mean("fat") };
}
