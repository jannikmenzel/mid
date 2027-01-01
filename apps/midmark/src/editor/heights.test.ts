import { describe, expect, it } from "vitest";
import css from "./editor.css?raw";

const MEASURED = /(\.cm-line(\.[\w-]+)*|\.note-block|\.rule|\.note-table|\.note-diagram)$/;

describe("heights", () => {
  it("leaves no margin on lines and blocks, the editor does not count it", () => {
    expect(css).toContain(".rule");
    const wrong = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, names, body]) => /\bmargin(-top|-bottom|-block)?:/.test(body) && names.split(",").some((name) => MEASURED.test(name.trim())))
      .map(([, names]) => names.trim());
    expect(wrong).toEqual([]);
  });
});
