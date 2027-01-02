import { beforeAll, describe, expect, it } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { suggest } from "./complete";
import { EMPTY_CONTEXT, type Mode, setFocus } from "./context";
import { createEditor, textOf } from "./create";

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});

const TEXT = `## Exercise 1

> [!exercise] Beds
> A garden has three beds.
> a) How many fit?
> (b) Draw a plan.
> **c)** Why?

a) Twelve.

b)
- two paths
c) Shade.

d) one more

f) not asked

## Notes

a) no exercise above
`;

function make(text: string, mode: Mode = "live"): EditorView {
  const parent = document.body.appendChild(document.createElement("div"));
  return createEditor({ parent, text, mode, context: { ...EMPTY_CONTEXT, path: "Here.md" }, label: "Text", names: () => ({ notes: [], files: [], tags: [] }), onChange: () => {}, onFiles: () => {} });
}

const parts = (view: EditorView, inside: string) => [...view.dom.querySelectorAll(`.cm-line.part${inside}`)].map((line) => [...line.querySelectorAll(".part-mark")].map((mark) => mark.textContent).join("").trim());

describe("an exercise", () => {
  it("shows its title and marks its parts in the task and in the answer", () => {
    for (const mode of ["live", "read"] as const) {
      const view = make(TEXT, mode);
      expect(view.dom.querySelector(".callout-title")?.textContent).toBe("Beds");
      expect(view.dom.querySelectorAll(".callout.tone-exercise")).toHaveLength(5);
      expect(parts(view, ".callout")).toEqual(["a)", "(b)", "c)"]);
      expect(parts(view, ":not(.callout)")).toEqual(["a)", "b)", "c)", "d)"]);
      expect(textOf(view.state)).toBe(TEXT);
    }
  });

  it("marks the answers below deeper headings up to the next one of its level", () => {
    const task = "> [!exercise]\n> a) one\n> b) two\n> 1. first\n> 2. second\n> c) three\n\n";
    const view = make(`## Exercise 1\n\n${task}a) yes\n\n### Why\n- so\n\n#### Example\n\nb)\n1. x\n\nc) no\n\n## Exercise 2\n\na) other\n`);
    expect(parts(view, ".callout")).toEqual(["a)", "b)", "c)"]);
    expect(parts(view, ":not(.callout)")).toEqual(["a)", "b)", "c)"]);
    expect(parts(make(`${task}a) yes\n\n### Other\n\nb) no\n`), ":not(.callout)")).toEqual(["a)"]);
  });

  it("counts the answers from a) when the task names no parts", () => {
    const view = make("## 1\n\n> [!exercise]\n> Solve (a) this and (b) that.\n\n**(a)** x\n\n**(b)** y\n\nd) no\n\na) again\n\n## 2\n\na) no\n");
    expect(parts(view, "")).toEqual(["(a)", "(b)", "a)"]);
    expect(parts(make("> [!exercise]\n> Solve it.\n\nb) no\n"), "")).toEqual([]);
  });

  it("is called Exercise without a title", () => {
    expect(make("> [!exercise]\n> Draw it.\n").dom.querySelector(".callout-title")?.textContent).toBe("Exercise");
  });

  it("keeps the marks while the cursor is in the line", () => {
    const view = make(TEXT);
    view.dispatch({ selection: { anchor: TEXT.indexOf("How") }, effects: setFocus.of(true) });
    expect(parts(view, ".callout")).toEqual(["a)", "(b)", "c)"]);
  });

  it("leaves other quotes, code, lists and the plain Markdown alone", () => {
    const others = ["> a) one\n\na) two\n", "> [!note] N\n> a) one\n\na) two\n", "> [!exercise]\n> ```\n> a) one\n> ```\n", "> [!exercise]\n> - a) one\n", "> [!exercise]\n> a)one\n"];
    for (const text of others) expect(make(text).dom.querySelectorAll(".part")).toHaveLength(0);
    expect(make(TEXT, "source").dom.querySelectorAll(".part")).toHaveLength(0);
    expect(parts(make("> [!exercise]\n> a) one\n\n> a) quoted\n"), ":not(.callout)")).toEqual([]);
  });

  it("is suggested", () => {
    const state = EditorState.create({ doc: "> [!exer" });
    const found = suggest(() => ({ notes: [], files: [], tags: [] }))(new CompletionContext(state, 8, false));
    expect(found?.options.map(({ label }) => label)).toEqual(["exercise"]);
  });
});
