import { describe, expect, it } from "vitest";
import { blend, themeOf } from "../editor/mermaid";
import type { PageRow, Property, View } from "./api";
import { barsOf, partsOf, spanOf, timeGroups, days, addDays } from "./chart";
import { EMPTY_CONFIG } from "./labels";

const due: Property = { id: "due", name: "Due", kind: "date", options: [], target: null };
const end: Property = { ...due, id: "end", name: "End" };
const effort: Property = { ...due, id: "effort", name: "Effort", kind: "number" };
const status: Property = { ...due, id: "status", name: "Status", kind: "select", options: [{ id: "a", name: "A", color: "info" }, { id: "b", name: "B", color: "pos" }, { id: "c", name: "C", color: "neutral" }] };
const row = (values: PageRow["values"]) => ({ title: "x", values }) as PageRow;
const view = (config: Partial<View["config"]>): View => ({ id: "v", type_id: "t", block_id: null, name: "V", layout: "chart", config: { ...EMPTY_CONFIG, ...config } });

describe("charts", () => {
  it("groups dates by day, month or year without holes", () => {
    const of = (...dates: string[]) => timeGroups("due", dates.map((date) => row({ due: date }))).map((group) => [group.id, group.rows.length]);
    expect(of("2026-01-03", "2026-01-01T08:00", "2026-01-03")).toEqual([["2026-01-01", 1], ["2026-01-02", 0], ["2026-01-03", 2]]);
    expect(of("2025-11-30", "2026-02-01")).toEqual([["2025-11", 1], ["2025-12", 0], ["2026-01", 0], ["2026-02", 1]]);
    expect(of("2020-01-01", "2026-02-01").length).toBe(7);
    expect(of("0001-01-01", "9999-01-01").length).toBeLessThanOrEqual(200);
    expect(timeGroups("due", [row({})])).toEqual([]);
  });

  it("calculates one value for each group", () => {
    const rows = [row({ status: "a", effort: 2 }), row({ status: "a", effort: -5 }), row({ status: "b" })];
    const props = [status, effort];
    const read = (measure: string) => barsOf(props, view({ group: "status", measure }), rows, new Map()).bars.map((bar) => [bar.label, bar.value]);
    expect(read("")).toEqual([["A", 2], ["B", 1]]);
    expect(read("SUM([effort])")).toEqual([["A", -3], ["B", 0]]);
    expect(read("AVG([effort])")).toEqual([["A", -1.5], ["B", null]]);
    expect(barsOf(props, view({ group: "status", measure: "NOPE(" }), rows, new Map()).error).toBeTruthy();
  });

  it("folds small parts of a ring together and leaves out what is not above zero", () => {
    const parts = partsOf(Array.from({ length: 9 }, (_, i) => ({ id: String(i), label: String(i), value: i, color: null })));
    expect(parts.map((part) => part.value)).toEqual([8, 7, 6, 5, 4, 3, 3]);
    expect(parts[6].id).toBe("rest");
    expect(new Set(parts.map((part) => part.color)).size).toBe(7);
  });
});

describe("time spans", () => {
  it("reads start and end and never ends before it starts", () => {
    expect(spanOf(row({ due: "2026-01-05", end: "2026-01-08T10:00" }), due, end)).toEqual({ from: "2026-01-05", to: "2026-01-08" });
    expect(spanOf(row({ due: "2026-01-05", end: "2026-01-01" }), due, end)).toEqual({ from: "2026-01-05", to: "2026-01-05" });
    expect(spanOf(row({ due: "2026-01-05T08:00" }), due, null)).toEqual({ from: "2026-01-05", to: "2026-01-05" });
    expect(spanOf(row({ end: "2026-01-05" }), due, end)).toBeNull();
    expect(days("2026-02-27", addDays("2026-02-27", 3))).toBe(3);
  });
});

describe("colors of Mermaid diagrams", () => {
  it("come from the tokens of the app", () => {
    const token = (name: string) => ({ panel: "#ffffff", ember: "#b8492c" })[name] ?? "#111111";
    const theme = themeOf(false, token);
    expect(theme.pie1).toBe("#b8492c");
    expect(theme.primaryColor).toBe(blend("#b8492c", "#ffffff", 0.14));
    expect(blend("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(JSON.stringify(theme)).not.toMatch(/NaN|undefined/);
  });
});
