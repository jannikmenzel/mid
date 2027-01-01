import { describe, expect, it } from "vitest";
import { blend, themeOf } from "./mermaid";

describe("the colors of diagrams", () => {
  it("mixes short and long colors alike", () => {
    expect(blend("#000000", "#fff", 0.5)).toBe("#808080");
    expect(blend("#000", "#ffffff", 0.5)).toBe("#808080");
  });

  it("has no broken color when the build shortens the tokens", () => {
    for (const ground of ["#fff", "#111"]) expect(JSON.stringify(themeOf(ground === "#111", (name) => (name === "panel" ? ground : "#b8492c")))).not.toContain("NaN");
  });
});
