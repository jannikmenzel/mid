import type { PickOption } from "@mid/ui";
import type { AssetCategory, Share } from "./api";

export const FULL = 10_000;

export function toBp(input: string): number | null {
  const m = input.trim().replace(",", ".").match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

export function fromBp(bp: number): string {
  return (bp / 100).toFixed(2).replace(/\.?0+$/, "");
}

export function totalBp(rows: Share[]): number {
  return rows.reduce((s, r) => s + r.weight_bp, 0);
}

export function evenTargets(pcts: number[]): number[] {
  if (pcts.length === 0) return [];
  const sum = pcts.reduce((s, p) => s + Math.max(0, p), 0);
  const weights = sum > 0 ? pcts.map((p) => Math.max(0, p) / sum) : pcts.map(() => 1 / pcts.length);
  const exact = weights.map((w) => w * FULL);
  const out = exact.map(Math.floor);
  let rest = FULL - out.reduce((s, v) => s + v, 0);
  const order = exact.map((x, i) => [x - out[i], i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (rest <= 0) break;
    out[i] += 1;
    rest -= 1;
  }
  return out;
}

export function categoryOptions(categories: AssetCategory[], keep: (c: AssetCategory) => boolean = () => true): PickOption[] {
  const byKey = new Map(categories.map((c) => [c.key, c]));
  const path = (c: AssetCategory) => {
    const names: string[] = [];
    let p = c.parent ? byKey.get(c.parent) : undefined;
    while (p) {
      names.unshift(p.name);
      p = p.parent ? byKey.get(p.parent) : undefined;
    }
    return names.length ? names.join(" › ") : null;
  };
  return categories.filter(keep).map((c) => ({ value: c.key, label: c.name, description: path(c), color: c.color }));
}
