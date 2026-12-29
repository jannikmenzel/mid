import { todayIso } from "@mid/ui";
import { expect, it } from "vitest";
import type { Filter, PageRow, Property, Value, View } from "./api";
import { EMPTY_CONFIG } from "./labels";
import { defaultsOf, groupsOf, monthOf, ordered, regroup, sectionsOf, shiftMonth, visible } from "./rows";

const property = (id: string, kind: Property["kind"]): Property => ({ id, name: id, kind, target: null, options: kind.includes("select") ? [{ id: "a", name: "A", color: "" }, { id: "b", name: "B", color: "" }] : [] });
const row = (id: string, values: Record<string, Value>): PageRow => ({ id, title: id, icon: null, type_id: "t", space_id: "s", created_at: "", changed_at: "", trashed_at: null, unlisted: false, narrow: false, values });
const view = (config: Partial<View["config"]>): View => ({ id: "v", type_id: "t", block_id: null, name: "V", layout: "table", config: { ...EMPTY_CONFIG, ...config } });
const shape = (p: Property, rows: PageRow[], pages = new Map()) => groupsOf(p, rows, pages).map((group) => `${group.id}:${group.rows.map((r) => r.id).join("")}`);

it("groups rows by every kind that can group", () => {
  expect(shape(property("s", "select"), [row("1", { s: "b" }), row("2", {}), row("3", { s: "gone" })])).toEqual(["a:", "b:1", ":23"]);
  expect(shape(property("m", "multi_select"), [row("1", { m: ["a", "b"] })])).toEqual(["a:1", "b:1"]);
  expect(shape(property("c", "checkbox"), [row("1", { c: true }), row("2", {})])).toEqual([":2", "true:1"]);
  const pages = new Map([["x", row("x", {})], ["y", row("y", {})]]);
  expect(shape(property("r", "relation"), [row("1", { r: ["y"] }), row("2", { r: ["x", "gone"] })], pages)).toEqual(["x:2", "y:1"]);
});

it("orders the groups by a sort on their property, rows without a value last", () => {
  const ids = (kind: Property["kind"], rows: PageRow[], descending: boolean) => sectionsOf(property("p", kind), view({ sorts: [{ property: "p", descending }] }), rows, new Map()).map((group) => group.id);
  const rows = [row("1", { p: "b" }), row("2", {}), row("3", { p: "a" })];
  expect(ids("select", rows, false)).toEqual(["a", "b", ""]);
  expect(ids("select", rows, true)).toEqual(["b", "a", ""]);
  expect(ids("checkbox", [row("1", { p: true }), row("2", {})], true)).toEqual(["true", ""]);
});

it("changes only the value a card was moved by", () => {
  expect(regroup(property("s", "select"), "a", "a", "")).toBeNull();
  expect(regroup(property("m", "multi_select"), ["a", "c"], "a", "b")).toEqual(["c", "b"]);
  expect(regroup(property("r", "relation"), ["x"], "x", "")).toBeNull();
  expect(regroup(property("c", "checkbox"), null, "", "true")).toBe(true);
});

it("fills a new page with what the filters ask for", () => {
  const properties = [property("s", "select"), property("r", "relation"), property("d", "date"), property("n", "number")];
  const is = (id: string, value: Value, op: Filter["op"] = "is"): Filter => ({ property: id, op, value });
  const filters = [is("s", ["a"]), is("r", ["this"]), is("d", "today"), is("n", 5), is("n", 9, "less"), is("title", "x")];
  expect(defaultsOf(view({ filters }), properties, "page")).toEqual({ s: "a", r: ["page"], d: todayIso(), n: 5 });
  expect(defaultsOf(view({ filters: [is("s", ["a", "b"]), is("r", ["this"])] }), properties, null)).toEqual({});
  expect(defaultsOf(view({ filters, any: true }), properties, "page")).toEqual({});
});

it("keeps the order of columns and puts new ones last", () => {
  const properties = ["a", "b", "c"].map((id) => property(id, "text"));
  expect(ordered(properties, view({ order: ["c", "a"] })).map((p) => p.id)).toEqual(["c", "a", "b"]);
  expect(visible(properties, view({ hidden: ["b"] })).map((p) => p.id)).toEqual(["a", "c"]);
});

it("lays out months from Monday to Sunday", () => {
  const march = monthOf("2026-03-15");
  expect([march.length, march[0], march[march.length - 1]]).toEqual([42, "2026-02-23", "2026-04-05"]);
  expect([shiftMonth("2026-01-31", -1), shiftMonth("2026-12-01", 1)]).toEqual(["2025-12-01", "2027-01-01"]);
});
