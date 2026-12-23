import { describe, expect, it } from "vitest";
import { amountMg, amountOf, firstAmount, inUnit } from "./portion";

describe("portion amounts", () => {
  it("counts portions or grams", () => {
    expect(amountMg({ text: "2", unit: "portion" }, 50_000)).toBe(100_000);
    expect(amountMg({ text: "1,5", unit: "portion" }, 50_000)).toBe(75_000);
    expect(amountMg({ text: "30", unit: "g" }, 50_000)).toBe(30_000);
    for (const text of ["", "0", "x", "-1"]) {
      expect(amountMg({ text, unit: "portion" }, 50_000)).toBeNull();
      expect(amountMg({ text, unit: "g" }, null)).toBeNull();
    }
  });

  it("shows a logged amount as portions when it fits", () => {
    expect(amountOf(100_000, 50_000)).toEqual({ text: "2", unit: "portion" });
    expect(amountOf(75_000, 50_000)).toEqual({ text: "1.5", unit: "portion" });
    expect(amountOf(60_000, 50_000)).toEqual({ text: "60", unit: "g" });
    expect(amountOf(60_000, null)).toEqual({ text: "60", unit: "g" });
  });

  it("starts with one portion", () => {
    expect(firstAmount(50_000)).toEqual({ text: "1", unit: "portion" });
    expect(firstAmount(null)).toEqual({ text: "", unit: "g" });
  });

  it("keeps the weight when the unit changes", () => {
    expect(inUnit({ text: "2", unit: "portion" }, "g", 50_000)).toEqual({ text: "100", unit: "g", mg: 100_000 });
    expect(inUnit({ text: "75", unit: "g" }, "portion", 50_000)).toEqual({ text: "1.5", unit: "portion", mg: 75_000 });
    const odd = inUnit({ text: "100", unit: "g" }, "portion", 150_000);
    expect(odd.text).toBe("0.67");
    expect(amountMg(odd, 150_000)).toBe(100_000);
    expect(inUnit(odd, "g", 150_000).text).toBe("100");
    expect(inUnit({ text: "", unit: "g" }, "portion", 50_000)).toEqual({ text: "", unit: "portion" });
  });
});
