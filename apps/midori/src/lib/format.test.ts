import { describe, expect, it, vi } from "vitest";
import { setMasked } from "@mid/ui";
import "./i18n";
import { MEASURES, change, fromUnit, hours, latest, measureText, parseCount, parseDay, parseSigned, sourceText, toUnit, typeDay } from "./format";

vi.hoisted(() => localStorage.setItem("language", "de"));

const measure = (key: string) => MEASURES.find((m) => m.key === key)!;

describe("units", () => {
  it("reads kg, percent and cm with a decimal comma", () => {
    expect(fromUnit("82,4", measure("weight_g"))).toBe(82400);
    expect(fromUnit(" 18,5 ", measure("body_fat_permille"))).toBe(185);
    expect(fromUnit("85,5", measure("waist_mm"))).toBe(855);
    expect(fromUnit("82.4", measure("muscle_g"))).toBe(82400);
    expect(fromUnit("", measure("weight_g"))).toBeNull();
    for (const bad of ["abc", "-3", "1,2,3"]) expect(fromUnit(bad, measure("weight_g"))).toBeUndefined();
  });

  it("writes stored values back with a decimal comma", () => {
    expect(toUnit(82450, measure("weight_g"))).toBe("82,45");
    expect(toUnit(185, measure("body_fat_permille"))).toBe("18,5");
    expect(toUnit(850, measure("hip_mm"))).toBe("85");
    expect(toUnit(null, measure("hip_mm"))).toBe("");
    expect(measureText(82450, measure("weight_g"))).toBe("82,5 kg");
    expect(measureText(185, measure("body_fat_permille"))).toBe("18,5 %");
  });

  it("hides body values with the privacy toggle", () => {
    setMasked(true);
    expect(measureText(82450, measure("weight_g"))).toBe("•••• kg");
    expect(measureText(850, measure("waist_mm"))).toBe("•••• cm");
    setMasked(false);
    expect(measureText(850, measure("waist_mm"))).toBe("85 cm");
  });

  it("reads thousands separators of the language", () => {
    expect(parseCount("8.000")).toBe(8000);
    expect(parseCount("1.234.567")).toBe(1234567);
    for (const bad of ["8,000", "8,5", "8.5", "8.00", "8.0000", "0.500", "8000.000", "8.000,5"]) expect(parseCount(bad)).toBeUndefined();
  });

  it("puts the separators into a date while typing", () => {
    const type = (keys: string) => [...keys].reduce((text, key) => typeDay(text + key, text), "");
    expect(type("15061990")).toBe("15.06.1990");
    expect(type("5.6.1990")).toBe("05.06.1990");
    expect(type("150619901")).toBe("15.06.1990");
    expect(type("15")).toBe("15.");
    expect(typeDay("15", "15.")).toBe("15");
    expect(typeDay("15061990", "")).toBe("15.06.1990");
  });

  it("reads a typed date", () => {
    expect(parseDay("15.6.1990")).toBe("1990-06-15");
    expect(parseDay(" 05.06.1990 ")).toBe("1990-06-05");
    expect(parseDay("29.2.2000")).toBe("2000-02-29");
    expect(parseDay("")).toBeNull();
    for (const bad of ["29.2.2001", "1.13.1990", "1.6.90", "1990", "x"]) expect(parseDay(bad)).toBeUndefined();
  });

  it("reads a signed adjustment", () => {
    expect(parseSigned("-200")).toBe(-200);
    expect(parseSigned("+1.000")).toBe(1000);
    expect(parseSigned("")).toBeNull();
    for (const bad of ["-", "--1", "1,5"]) expect(parseSigned(bad)).toBeUndefined();
  });

  it("reads whole numbers only", () => {
    expect(parseCount("8000")).toBe(8000);
    expect(parseCount(" 0 ")).toBe(0);
    expect(parseCount("")).toBeNull();
    for (const bad of ["1,5", "-1", "x"]) expect(parseCount(bad)).toBeUndefined();
  });
});

describe("source", () => {
  it("names where a value comes from", () => {
    expect(sourceText("manual")).toBe("Manuell");
    expect(sourceText("health_connect")).toBe("Health Connect");
    expect(sourceText("health_connect", true)).toBe("Health Connect");
    expect(sourceText("manual", true)).toBe("Health Connect, bearbeitet");
    expect(sourceText(null)).toBeUndefined();
  });
});

describe("change", () => {
  const rows = (values: [string, number | null][]) => values.map(([date, weight_g]) => ({ date, weight_g }));

  it("compares the latest value with the one about 30 days before", () => {
    const list = rows([
      ["2026-01-01", 90000],
      ["2026-02-02", 85000],
      ["2026-02-10", 84000],
      ["2026-03-05", 82000],
      ["2026-03-06", null],
    ]);
    expect(latest(list, "weight_g")).toEqual({ date: "2026-03-05", value: 82000 });
    expect(change(list, "weight_g")).toEqual({ date: "2026-02-02", diff: -3000 });
  });

  it("has no change without a value from that time", () => {
    expect(
      change(
        rows([
          ["2026-01-01", 90000],
          ["2026-02-28", 85000],
          ["2026-03-05", 82000],
        ]),
        "weight_g",
      ),
    ).toBeNull();
    expect(change(rows([["2026-03-05", 82000]]), "weight_g")).toBeNull();
    expect(latest(rows([]), "weight_g")).toBeNull();
  });
});

describe("hours", () => {
  it("leaves out what is zero", () => {
    expect([0, 24, 60, 444, 119.7].map(hours)).toEqual(["0 min", "24 min", "1 h", "7 h 24 min", "2 h"]);
  });
});
