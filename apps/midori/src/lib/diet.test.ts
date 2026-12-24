import { describe, expect, it } from "vitest";
import { dietHint } from "./diet";

describe("dietHint", () => {
  it("speaks up when a product does not fit or nobody knows", () => {
    expect(dietHint({ diet: "vegan", suits: "no" })).toBe("Not vegan");
    expect(dietHint({ diet: "vegetarian", suits: "maybe" })).toBe("Maybe not vegetarian");
    expect(dietHint({ diet: "pescetarian", suits: null })).toBe("No information whether it is pescetarian");
  });

  it("stays quiet when it fits or no diet is set", () => {
    expect(dietHint({ diet: "vegan", suits: "yes" })).toBeNull();
    expect(dietHint(null)).toBeNull();
  });
});
