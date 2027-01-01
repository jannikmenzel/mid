import { expect, it } from "vitest";
import { closeBelow, closeTab, movedPath, moveTabs, NO_TABS, readTabs, showTab } from "./tabs";

it("replaces the open note and adds one only when asked", () => {
  const one = showTab(NO_TABS, "a");
  expect(showTab(one, "b")).toEqual({ open: ["b"], active: 0 });
  const two = showTab(one, "b", true);
  expect(two).toEqual({ open: ["a", "b"], active: 1 });
  expect(showTab(two, "a")).toEqual({ open: ["a", "b"], active: 0 });
  const twice = showTab(two, "b", true);
  expect(twice).toEqual({ open: ["a", "b", "b"], active: 2 });
  expect(showTab(twice, "b")).toEqual(twice);
  expect(showTab(twice, "c")).toEqual({ open: ["a", "b", "c"], active: 2 });
});

it("closes the right one", () => {
  const tabs = { open: ["a", "b", "c"], active: 1 };
  expect(closeTab(tabs, 0)).toEqual({ open: ["b", "c"], active: 0 });
  expect(closeTab(tabs, 1)).toEqual({ open: ["a", "c"], active: 1 });
  expect(closeTab({ open: ["a"], active: 0 }, 0)).toEqual({ open: [], active: -1 });
  expect(closeBelow({ open: ["a", "b/x", "a", "b/x"], active: 2 }, "b")).toEqual({ open: ["a", "a"], active: 1 });
});

it("follows moved folders and ignores broken memories", () => {
  expect(moveTabs({ open: ["A/x.md", "AB/y.md"], active: 0 }, (path) => movedPath(path, "A", "B")).open).toEqual(["B/x.md", "AB/y.md"]);
  expect(readTabs("x")).toEqual(NO_TABS);
  expect(readTabs('{"open":["a"],"active":4}')).toEqual({ open: ["a"], active: 0 });
});
