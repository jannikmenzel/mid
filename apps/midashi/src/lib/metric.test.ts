import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "@mid/ui";
import signatures from "../../src-tauri/data/functions.json";
import type { PageRow, Property, View, ViewConfig } from "./api";
import { calculate, completionsAt, SIGNATURES, textToIds, textToNames } from "./formula";
import { EMPTY_CONFIG } from "./labels";
import { metricOf, noteError } from "./metric";

const property = (id: string, name: string, kind: Property["kind"], options: string[] = []): Property => ({ id, name, kind, options: options.map((option) => ({ id: option.toLowerCase(), name: option, color: "" })), target: null });
const properties = [property("p1", "Bewertung", "number"), property("p2", "Kürzel", "text"), property("p3", "LP", "number"), property("p4", "Status", "select", ["Abgeschlossen", "Offen"])];
const course = (grade: number | null, short: string, credits: number, status: string) => ({ title: short, values: { p1: grade, p2: short, p3: credits, p4: status } }) as unknown as PageRow;
const rows = [course(1.3, "AuD", 10, "abgeschlossen"), course(0, "Sport", 5, "abgeschlossen"), course(2, "BA", 15, "abgeschlossen"), course(null, "DB", 10, "offen")];
const metric = (config: Partial<ViewConfig>, from = rows) => {
  const view: View = { id: "v", type_id: "t", block_id: null, name: "V", layout: "metric", config: { ...EMPTY_CONFIG, ...config, measure: textToIds(`{${config.measure ?? "ROWS()"}}`, properties).slice(1, -1), note: textToIds(config.note ?? "", properties) } };
  return metricOf(properties, view, from, new Map());
};

const GRADE = 'FLOOR(WAVG(IF([Bewertung] >= 1; [Bewertung]); IF([Kürzel] = "BA"; 30; [LP])); 1)';
const PROGRESS = 'SUMIF([Status]; "Abgeschlossen"; [LP]) / SUM([LP])';
const OPEN = 'SUM([LP]) - SUMIF([Status]; "Abgeschlossen"; [LP])';

describe("key figures", () => {
  afterEach(() => setLang("en"));

  it("calculate grade, progress and open credits", () => {
    expect(metric({ measure: GRADE }).value).toBe("1.8");
    expect(metric({ measure: PROGRESS, format: "percent" })).toMatchObject({ value: "75%", share: 0.75 });
    expect(metric({ measure: OPEN, note: "of {SUM([LP])} LP, {ROWS()} courses" })).toEqual({ value: "10", share: null, note: "of 40 LP, 4 courses", error: null });
    setLang("de");
    expect(metric({ measure: GRADE }).value).toBe("1,8");
    expect(metric({ measure: "1 / 3", format: "percent" }).value).toBe("33,3\u00a0%");
  });

  it("stay calm without rows and say what is wrong", () => {
    expect(metric({ measure: PROGRESS, format: "percent" }, [])).toEqual({ value: "-", share: null, note: "", error: null });
    expect(metric({}).value).toBe("4");
    expect(metric({ measure: "SUM([gone])" })).toMatchObject({ value: "Error", error: "There is no column [gone]" });
    expect(metric({ note: "{ROWS()" })).toMatchObject({ value: "4", error: "The formula is not finished" });
  });

  it("keep the line below pointing at renamed properties", () => {
    const fields = [...properties, { id: "p5", name: "a}b" }];
    const text = 'LP: {SUM([LP])}, {COUNTIF([Kürzel]; "}")} [LP] {SUM([a}b])}';
    const stored = textToIds(text, fields);
    expect(stored).toBe('LP: {SUM([p3])}, {COUNTIF([p2]; "}")} [LP] {SUM([p5])}');
    expect(textToNames(stored, fields)).toBe(text);
    expect(textToNames("{SUM([p3]", fields)).toBe("{SUM([LP]");
    expect([noteError(stored, new Map(fields.map(({ id }) => [id, []]))), noteError("{}", new Map())]).toEqual([null, "The formula is not finished"]);
  });
});

it("suggests columns and functions for the word at the caret", () => {
  const labels = (text: string, braces = false, caret = text.length) => completionsAt(text, caret, properties, braces).map((entry) => entry.label);
  const apply = (text: string, label: string, caret = text.length) => {
    const entry = completionsAt(text, caret, properties).find((found) => found.label === label)!;
    const written = text.slice(0, entry.from) + entry.text + text.slice(entry.to);
    return `${written.slice(0, entry.caret)}|${written.slice(entry.caret)}`;
  };
  expect(labels("SUM([LP]) / st")).toEqual(["Status", "STDEV"]);
  expect(labels("[")).toEqual(["Bewertung", "Kürzel", "LP", "Status"]);
  expect(labels("[tu")).toEqual(["Bewertung", "Status"]);
  expect([labels(""), labels("SUM("), labels("[LP]"), labels('"st'), labels("12")]).toEqual([[], [], [], [], []]);
  expect([labels("st", true), labels("of {SUM([LP])} st", true), labels("of {st", true)]).toEqual([[], [], ["Status", "STDEV"]]);
  expect(apply("SUM(l", "LP")).toBe("SUM([LP]|");
  expect(apply("SUM([l])", "LP", 6)).toBe("SUM([LP]|)");
  expect(apply("1 + su", "SUM")).toBe("1 + SUM(|)");
  expect(apply("row", "ROWS")).toBe("ROWS()|");
  expect(apply("av([LP])", "AVG", 2)).toBe("AVG(|[LP])");
});

it("the MCP server knows the same functions", () => {
  expect(signatures.map(({ names, args }) => ({ names, args }))).toEqual(SIGNATURES);
  for (const { names, args, by_row } of signatures.filter((entry) => entry.args[0])) {
    const run = () => calculate(`${names[0]}(${Array(args[0]).fill("[A]").join("; ")})`, new Map([["A", [1, 2]]]), 2);
    if (by_row) expect(run, names[0]).toThrow("Sum up");
    else expect(run, names[0]).not.toThrow();
  }
});
