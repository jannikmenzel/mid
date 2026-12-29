import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "@mid/ui";
import { calculate, toIds, toNames, type Cell, type Columns } from "./formula";

const columns: Columns = new Map<string, Cell[]>([
  ["Note", [1.3, 2, null, 3.7]],
  ["Credits", [6, 9, 5, 3]],
  ["Kosten", ["1200 €", "~300 €", "", "kostenlos"]],
  ["Status", ["Fertig", "Offen", "fertig", null]],
  ["Tags", [["Info", "Mathe"], ["Info"], [], ["Physik"]]],
  ["Datum", ["2026-01-10", "2026-03-01T10:00", null, "2025-12-24"]],
  ["Da", [true, false, true, false]],
  ["Preis [EUR]", [1, 2, 3, 4]],
]);
const run = (text: string) => calculate(text, columns, 4);
const close = (text: string, value: number) => expect(run(text)).toBeCloseTo(value, 8);

describe("formulas", () => {
  it("adds up, averages and skips what is empty or no number", () => {
    close("SUM([Credits])", 23);
    close("=summe([Credits])", 23);
    close("AVG([Note])", 7 / 3);
    close("MEDIAN([Credits])", 5.5);
    close("MIN([Note]) + MAX([Note])", 5);
    close("SUM([Kosten])", 1500);
    close("COUNT([Status])", 3);
    close("COUNT([Da])", 2);
    close("ROWS()", 4);
    close("UNIQUE([Tags])", 3);
    close("RANGE([Credits])", 6);
    close("SUM([Preis [EUR]])", 10);
    expect(run("AVG([Tags])")).toBeNull();
  });

  it("follows the usual order of operations", () => {
    close("1 + 2 * 3", 7);
    close("(1 + 2) * 3", 9);
    close("2 ^ 3 ^ 2", 512);
    close("-2 ^ 2", -4);
    close("2 ^ -1", 0.5);
    close("10 - 4 - 3", 3);
    close("50% * 8", 4);
    close("SUM(1, 2)", 3);
    close("SUM(1,2)", 3);
    close("IF(7>5,1,0)", 1);
    close("ROUND(2.345, 2)", 2.35);
    expect(run("1 + 1 = 2")).toBe(true);
    expect(run('"a" <> "A"')).toBe(false);
  });

  it("calculates row by row before it sums up", () => {
    close("SUM([Note] * [Credits]) / SUM([Credits])", (1.3 * 6 + 18 + 3.7 * 3) / 23);
    close("WAVG([Note]; [Credits])", (1.3 * 6 + 18 + 3.7 * 3) / 18);
    close("SUM(IF([Credits] > 5; [Credits]; 0))", 15);
    close("SUMIF([Status]; \"Fertig\"; [Credits])", 11);
    close("SUMMEWENN([Status] = \"Fertig\"; [Credits])", 11);
    close("COUNTIF([Tags]; \"info\")", 2);
    close("COUNTIF([Credits]; \">=6\")", 2);
    close("COUNTIF([Status]; \"<>Fertig\")", 2);
    close("COUNTIF(UND([Credits] > 4; [Da]))", 2);
    close("AVGIF([Status]; \"Fertig\"; [Credits])", 5.5);
    close("SUMIF([Credits]; \">5\")", 15);
  });

  it("leaves out rows without a grade and weights one of them differently", () => {
    close('FLOOR(WAVG(IF([Note] >= 1.5; [Note]); IF([Status] = "Offen"; 30; [Credits])); 1)', 2.1);
    close('FLOOR(WAVG(IF([Note] >= 1; [Note]); IF([Status] = "Offen"; 30; [Credits])); 1)', 2);
    close("WAVG(IF([Note] >= 1.5; [Note]); [Credits])", (18 + 3.7 * 3) / 12);
  });

  it("knows dates", () => {
    expect(run("MIN([Datum])")).toBe("2025-12-24");
    expect(run("MAX([Datum])")).toBe("2026-03-01T10:00");
    close('"2026-03-01" - "2026-02-01"', 28);
    expect(run('"2026-01-31" + 1')).toBe("2026-02-01");
    close("RANGE([Datum])", 67);
    close('COUNTIF([Datum]; ">2026-01-01")', 2);
  });

  it("says what is wrong", () => {
    for (const text of ["", "1 +", "SUM([Credits]", "SUM([Gibt es nicht])", "NOPE(1)", "[Credits]", "1 / 0", "ROUND()", "SQRT(-1)", '"offen', "1 2", "2 ^ 99999", "SUM(1;)", "(".repeat(500)]) expect(() => run(text), text).toThrow();
    expect(calculate("SUM([Credits]) / COUNT([Credits])", new Map([["Credits", []]]), 0, true)).toBeNull();
  });

  it("keeps pointing at a property that gets a new name", () => {
    const names = [
      { id: "p1", name: "Note" },
      { id: "p2", name: "Note 2" },
      { id: "p3", name: "a]b" },
    ];
    const stored = toIds('SUM([note] * [Note 2]) + MAX([a]b]) + COUNTIF([Note]; "[Note]")', names);
    expect(stored).toBe('SUM([p1] * [p2]) + MAX([p3]) + COUNTIF([p1]; "[Note]")');
    expect(toNames(stored, names)).toBe('SUM([Note] * [Note 2]) + MAX([a]b]) + COUNTIF([Note]; "[Note]")');
    expect(toNames("SUM([gone])", names)).toBe("SUM([gone])");
  });
});

describe("numbers with a comma", () => {
  afterEach(() => setLang("en"));
  const fields = [{ id: "n1", name: "Note 1,5" }];
  it("is stored with a point and shown with a comma in German", () => {
    setLang("de");
    expect(toIds('SUM([Note 1,5]) * 1,5 & "2,5"', fields)).toBe('SUM([n1]) * 1.5 & "2,5"');
    expect(toNames("SUM([n1]) * 1.5", fields)).toBe("SUM([Note 1,5]) * 1,5");
    expect(toIds("IF(7>5,1,0)", fields)).toBe("IF(7>5,1,0)");
  });
  it("separates values in English", () => {
    setLang("en");
    expect(toIds("ROUND(10/3,2)", fields)).toBe("ROUND(10/3,2)");
  });
});
