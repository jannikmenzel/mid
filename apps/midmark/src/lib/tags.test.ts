import { expect, it } from "vitest";
import { tagRows } from "./tags";

it("puts tags below their parent", () => {
  const rows = tagRows([
    { name: "garden", notes: 2 },
    { name: "garden-tools", notes: 1 },
    { name: "Garden/beds", notes: 3 },
    { name: "study/math/graphs", notes: 1 },
  ]);
  expect(rows.map(({ name, label, depth, notes }) => [name, label, depth, notes])).toEqual([
    ["garden", "garden", 0, 2],
    ["Garden/beds", "beds", 1, 3],
    ["garden-tools", "garden-tools", 0, 1],
    ["study", "study", 0, null],
    ["study/math", "math", 1, null],
    ["study/math/graphs", "graphs", 2, 1],
  ]);
});
