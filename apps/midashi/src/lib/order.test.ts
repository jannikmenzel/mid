import { expect, it } from "vitest";
import type { NavEntry } from "./api";
import { moved, moveNav, stepNav } from "./order";

const entry = (id: string, parent: string | null = null, kind: NavEntry["kind"] = "page"): NavEntry => ({ id, parent, kind, target: id, name: id, icon: null, type_id: null });
const items = [entry("a"), entry("g", null, "group"), entry("x", "g"), entry("y", "g"), entry("b"), entry("h", null, "group")];
const text = (spots: ReturnType<typeof moveNav>) => spots?.map((spot) => (spot.parent ? `${spot.parent}/${spot.id}` : spot.id)).join(" ");

it("moves entries within and between groups", () => {
  expect(text(moveNav(items, "b", "a", "before"))).toBe("b a g g/x g/y h");
  expect(text(moveNav(items, "a", "g", "inside"))).toBe("g g/x g/y g/a b h");
  expect(text(moveNav(items, "x", "a", "after"))).toBe("a x g g/y b h");
  expect(text(moveNav(items, "a", "y", "before"))).toBe("g g/x g/a g/y b h");
  expect(text(moveNav(items, "g", "b", "after"))).toBe("a b g g/x g/y h");
});

it("keeps groups at the top and out of themselves", () => {
  expect(moveNav(items, "h", "g", "inside")).toBeNull();
  expect(moveNav(items, "h", "x", "after")).toBeNull();
  expect(moveNav(items, "g", "x", "before")).toBeNull();
  expect(moveNav(items, "a", "b", "inside")).toBeNull();
  expect(moveNav(items, "a", "a", "after")).toBeNull();
});

it("steps up and down within a level", () => {
  expect(text(stepNav(items, "y", -1))).toBe("a g g/y g/x b h");
  expect(stepNav(items, "x", -1)).toBeNull();
  expect(text(stepNav(items, "a", 1))).toBe("g g/x g/y a b h");
});

it("moves items in a plain list", () => {
  expect(moved(["a", "b", "c"], "a", "c", "after")).toEqual(["b", "c", "a"]);
  expect(moved(["a", "b", "c"], "c", "a", "before")).toEqual(["c", "a", "b"]);
  expect(moved(["a", "b"], "a", "x", "after")).toEqual(["a", "b"]);
});
