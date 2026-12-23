import { describe, expect, it } from "vitest";
import { crossed } from "./goals";

describe("crossed", () => {
  it("is true only for the step that reaches the target", () => {
    expect(crossed(1750, 2000, 2000)).toBe(true);
    expect(crossed(2000, 2250, 2000)).toBe(false);
    expect(crossed(1000, 1250, 2000)).toBe(false);
    expect(crossed(0, 250, null)).toBe(false);
  });
});
