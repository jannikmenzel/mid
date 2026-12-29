export type MoveRating = "great" | "good" | "some" | "little" | "recorded" | "none";
export type EatenRating = "reached" | "over" | "under" | "recorded" | "none";

export interface Rated<T> {
  rating: T;
  share: number;
}

const WITH_WORKOUT = 0.7;
const SOME = 0.35;
const CLOSE = 0.1;
const UNRATED = 0.5;

const shareOf = (value: number | null, target: number | null) => (value === null || !target || target < 0 ? [] : [value / target]);

export function rateMoves({ steps, active, workouts }: { steps: number | null; active: number | null; workouts: number }, targets: { steps: number | null; active: number | null }): Rated<MoveRating> {
  if (steps === null && active === null && workouts === 0) return { rating: "none", share: 0 };
  const shares = [...shareOf(steps, targets.steps), ...shareOf(active, targets.active), ...(workouts > 0 ? [WITH_WORKOUT] : [])];
  if (shares.length === 0) return { rating: "recorded", share: UNRATED };
  const share = Math.min(1, Math.max(...shares));
  return { rating: share >= 1 ? "great" : share >= WITH_WORKOUT ? "good" : share >= SOME ? "some" : "little", share };
}

export function rateEaten(entries: number, kcal: number | null, target: number | null, partial = false): Rated<EatenRating> {
  if (entries === 0) return { rating: "none", share: 0 };
  if (kcal === null || !target) return { rating: "recorded", share: UNRATED };
  const share = kcal / target;
  if (partial && share < 1 - CLOSE) return { rating: "recorded", share: UNRATED };
  return { rating: share > 1 + CLOSE ? "over" : share >= 1 - CLOSE ? "reached" : "under", share: Math.min(1, share) };
}
