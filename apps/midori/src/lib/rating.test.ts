import { describe, expect, it } from "vitest";
import { rateEaten, rateMoves } from "./rating";

const targets = { steps: 10000, active: 500 };
const moves = (steps: number | null, active: number | null = null, workouts = 0) => rateMoves({ steps, active, workouts }, targets).rating;

describe("rateMoves", () => {
  it("follows the better of steps and active calories", () => {
    expect([1000, 3500, 7000, 10000].map((steps) => moves(steps))).toEqual(["little", "some", "good", "great"]);
    expect(moves(1000, 500)).toBe("great");
  });

  it("counts a workout as a good day", () => {
    expect(moves(null, null, 1)).toBe("good");
    expect(moves(12000, null, 1)).toBe("great");
  });

  it("does not rate without a record or a target", () => {
    expect(moves(null)).toBe("none");
    expect(rateMoves({ steps: 5000, active: null, workouts: 0 }, { steps: null, active: null }).rating).toBe("recorded");
  });
});

describe("rateEaten", () => {
  it("allows 10 % around the target", () => {
    expect([1799, 1800, 2200, 2201].map((kcal) => rateEaten(2, kcal, 2000).rating)).toEqual(["under", "reached", "reached", "over"]);
  });

  it("does not rate without entries, calories or a target", () => {
    expect(rateEaten(0, null, 2000)).toEqual({ rating: "none", share: 0 });
    expect(rateEaten(1, null, 2000).rating).toBe("recorded");
    expect(rateEaten(1, 500, null).rating).toBe("recorded");
  });
});
