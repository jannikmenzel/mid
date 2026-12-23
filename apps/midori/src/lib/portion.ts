import { numberText, parseValue, toInput, toMg } from "./format";

export type Unit = "g" | "portion";

export interface AmountInput {
  text: string;
  unit: Unit;
  mg?: number;
}

export function amountMg({ text, unit, mg }: AmountInput, portion_mg: number | null): number | null {
  if (mg) return mg;
  if (unit === "g" || !portion_mg) return toMg(text);
  const count = parseValue(text);
  return count ? Math.round(count * portion_mg) || null : null;
}

export function amountOf(mg: number, portion_mg: number | null): AmountInput {
  const count = portion_mg ? mg / portion_mg : 0;
  return count > 0 && Number.isInteger(count * 2) ? { text: numberText(count), unit: "portion" } : { text: toInput(mg), unit: "g" };
}

export const firstAmount = (portion_mg: number | null): AmountInput => (portion_mg ? { text: "1", unit: "portion" } : { text: "", unit: "g" });

export function inUnit(amount: AmountInput, unit: Unit, portion_mg: number | null): AmountInput {
  const mg = amountMg(amount, portion_mg);
  if (unit === amount.unit || !mg || !portion_mg) return { ...amount, unit };
  return { text: unit === "g" ? toInput(mg) : numberText(Math.round((mg / portion_mg) * 100) / 100), unit, mg };
}
