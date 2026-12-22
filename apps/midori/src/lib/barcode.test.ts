import { describe, expect, it } from "vitest";
import { energyDiffers, looksLikeBarcode } from "./barcode";

describe("barcode", () => {
  it("tells a barcode from a name or an amount", () => {
    for (const text of ["4006381333931", "96385074", "4006381 333931"]) expect(looksLikeBarcode(text), text).toBe(true);
    for (const text of ["", "250", "Skyr", "7up", "123456789012345"]) expect(looksLikeBarcode(text), text).toBe(false);
  });

  it("notices calories that do not match the macros", () => {
    const bar = { energy_kcal: 400, protein: 12, carbs: 60, fat: 10 };
    expect(energyDiffers(bar)).toBe(false);
    expect(energyDiffers({ ...bar, energy_kcal: 95 })).toBe(true);
    expect(energyDiffers({ ...bar, energy_kcal: 850 })).toBe(true);
    expect(energyDiffers({ ...bar, fat: null })).toBe(false);
    expect(energyDiffers({ energy_kcal: 1, protein: 0, carbs: 0.2, fat: 0 })).toBe(false);
  });

  it("counts fibre", () => {
    const bran = { energy_kcal: 270, protein: 15, carbs: 18, fat: 5 };
    expect(energyDiffers(bran)).toBe(true);
    expect(energyDiffers({ ...bran, fibre: 45 })).toBe(false);
  });
});
