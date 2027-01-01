import { GFM, parser } from "@lezer/markdown";
import { describe, expect, it } from "vitest";
import { notesSyntax } from "./syntax";
import { cleanCell, gridOf, readCells, stepTable, writeTable } from "./table";

const notes = parser.configure([GFM, notesSyntax]);
function table(text: string) {
  const node = notes.parse(text).topNode.getChild("Table")!;
  const grid = gridOf(node, text, 0);
  return { ...grid, cells: readCells(grid, text, 0) };
}

describe("tables", () => {
  it("reads cells with and without outer lines, empty ones included", () => {
    expect(table("| a | b |  |\n|:--|:-:|--:|\n| 1 |  | 3 |\n| x |\n")).toMatchObject({ aligns: ["left", "center", "right"], cells: [["a", "b", ""], ["1", "", "3"], ["x", "", ""]] });
    expect(table("a | b\n--|--\n1 | 2").cells).toEqual([["a", "b"], ["1", "2"]]);
    expect(table("| a\\|b | `c` |\n|---|---|\n| $x$ | **y** |").cells).toEqual([["a\\|b", "`c`"], ["$x$", "**y**"]]);
  });

  it("writes them back", () => {
    const text = "| a | b |\n| --- | --: |\n| 1 |  |";
    const { cells, aligns } = table(text);
    expect(writeTable(cells, aligns)).toBe(text);
    expect(writeTable(cells, aligns, "> ")).toBe(text.replace(/\n/g, "\n> "));
  });

  it("loses no cell when a row is longer than the header", () => {
    const text = "| a |\n| --- |\n| 1 | 2 |";
    const node = notes.parse(text).topNode.getChild("Table")!;
    const grid = gridOf(node, text, 0, true);
    expect(writeTable(readCells(grid, text, 0), grid.aligns)).toBe("| a |  |\n| --- | --- |\n| 1 | 2 |");
  });

  it("keeps typed text inside its cell", () => {
    expect(cleanCell(" a|b\nc ")).toBe("a\\|b<br>c");
    expect(cleanCell("a\\|b")).toBe("a\\|b");
  });

  it("adds, removes and aligns", () => {
    const cells = [["a", "b"], ["1", "2"]];
    expect(stepTable(cells, ["", ""], 0, 0, "row-above").cells).toEqual([["a", "b"], ["", ""], ["1", "2"]]);
    expect(stepTable(cells, ["", ""], 1, 1, "column-left").cells).toEqual([["a", "", "b"], ["1", "", "2"]]);
    expect(stepTable(cells, ["", ""], 1, 0, "delete-column")).toEqual({ cells: [["b"], ["2"]], aligns: [""] });
    expect(stepTable(cells, ["", ""], 1, 0, "right").aligns).toEqual(["right", ""]);
    expect(stepTable([["a"]], [""], 0, 0, "delete-row").cells).toEqual([["a"]]);
  });
});
