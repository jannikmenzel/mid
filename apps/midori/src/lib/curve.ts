import { addDays } from "@mid/ui";
import { type HealthScore, type TrendPoint } from "./api";

const DAY = 86_400_000;
const LEAST_SPREAD = 2;
const SPREADS_PER_RANGE = 25;
const SCORE_SPREAD = 3;
const SCORES_PER_SPREAD = 10;

const dayOf = (iso: string) => Math.round(Date.parse(iso) / DAY);

function fill(known: { at: number; value: number }[], length: number): number[] {
  let next = 0;
  return Array.from({ length }, (_, i) => {
    while (next < known.length && known[next].at < i) next++;
    const [before, after] = [known[next - 1], known[next]];
    if (!after) return before.value;
    if (!before) return after.value;
    return before.value + ((after.value - before.value) * (i - before.at)) / (after.at - before.at);
  });
}

function smooth(values: number[], spread: number): number[] {
  const reach = Math.ceil(spread * 3);
  const weights = Array.from({ length: reach + 1 }, (_, i) => Math.exp(-(i * i) / (2 * spread * spread)));
  return values.map((_, i) => {
    let [sum, total] = [0, 0];
    for (let k = Math.max(0, i - reach); k <= Math.min(values.length - 1, i + reach); k++) {
      const weight = weights[Math.abs(k - i)];
      sum += values[k] * weight;
      total += weight;
    }
    return sum / total;
  });
}

export function bodyCurve(trend: TrendPoint[], from: string): { date: string; value: number }[] {
  if (trend.length === 0) return [];
  const first = dayOf(trend[0].date);
  const last = dayOf(trend[trend.length - 1].date);
  const length = last - first + 1;
  const weight = fill(
    trend.map((p) => ({ at: dayOf(p.date) - first, value: p.weight_g })),
    length,
  );
  const shares = trend.flatMap((p) => (p.fat_mass_g === null ? [] : [{ at: dayOf(p.date) - first, value: p.fat_mass_g / p.weight_g }]));
  const share = shares.length > 0 ? fill(shares, length) : weight.map(() => 0);
  const start = Math.max(0, dayOf(from) - first);
  const spread = Math.max(LEAST_SPREAD, (length - start) / SPREADS_PER_RANGE);
  return smooth(
    weight.map((w, i) => w * (1 + share[i])),
    spread,
  )
    .map((value, i) => ({ date: addDays(trend[0].date, i), value }))
    .slice(start);
}

export function scoreCurve(days: HealthScore[], from: string): { date: string; value: number }[] {
  const count = days.filter((d) => d.date >= from).length;
  if (count === 0) return [];
  const spread = Math.max(Math.min(SCORE_SPREAD, count / SCORES_PER_SPREAD), count / SPREADS_PER_RANGE);
  return smooth(
    days.map((d) => d.score),
    spread,
  )
    .map((value, i) => ({ date: days[i].date, value }))
    .filter((d) => d.date >= from);
}
