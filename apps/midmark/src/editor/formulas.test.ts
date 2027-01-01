import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { acceptCompletion, completionStatus, currentCompletions, startCompletion } from "@codemirror/autocomplete";
import katex from "katex";
import { undo } from "@codemirror/commands";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { EMPTY_CONTEXT } from "./context";
import { createEditor } from "./create";
import { offersFor, USUAL_HELP, type FormulaHelp } from "./formulas";
import { BLOCKS, COMMANDS, readShortcuts } from "./shortcuts";

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterEach(() => document.body.replaceChildren());

const offers = (before: string, after = "") => offersFor(before, after, USUAL_HELP.shortcuts).map(({ text, size }) => before.slice(0, before.length - size) + text);

function open(marked: string, help: FormulaHelp = USUAL_HELP): EditorView {
  const at = marked.indexOf("|");
  const view = createEditor({ parent: document.body.appendChild(document.createElement("div")), text: marked.replace("|", ""), mode: "live", context: EMPTY_CONTEXT, label: "Text", names: () => ({ notes: [], files: [], tags: [] }), help: () => help, onChange: () => {}, onFiles: () => {} });
  view.dispatch({ selection: { anchor: at } });
  return view;
}
const shown = (view: EditorView) => {
  const { head } = view.state.selection.main;
  const text = view.state.doc.toString();
  return `${text.slice(0, head)}|${text.slice(head)}`;
};
const press = (view: EditorView, key: string, more: KeyboardEventInit = {}) => runScopeHandlers(view, new KeyboardEvent("keydown", { key, ...more }), "editor");
const type = (view: EditorView, text: string) => {
  for (const char of text) {
    const { from, to } = view.state.selection.main;
    if (!view.state.facet(EditorView.inputHandler).some((run) => run(view, from, to, char, () => view.state.update({})))) view.dispatch({ changes: { from, to, insert: char }, selection: { anchor: from + 1 }, userEvent: "input.type" });
  }
};
const popup = async (view: EditorView) => {
  for (let n = 0; n < 40 && completionStatus(view.state) !== "active"; n++) await new Promise((done) => setTimeout(done, 10));
  return currentCompletions(view.state).map(({ label }) => label);
};

describe("what is offered", () => {
  it("knows short forms and commands", () => {
    expect(offers("2al")).toEqual(["2\\alpha", "2\\aleph"]);
    expect(offers("x_al")).toEqual(["x_\\alpha", "x_{al}", "x_\\aleph"]);
    expect(offers("real")).toEqual([]);
    expect(offers("\\alp")).toEqual(["\\alpha"]);
    expect(offers("\\alpha")).toEqual([]);
    expect(offers("\\in")).toEqual([]);
    expect(offers("\\\\al")).toEqual(["\\\\\\alpha", "\\\\\\aleph"]);
    expect(offers("\\fra", "{a}{b}")).toEqual(["\\frac"]);
    expect(offers("\\begin{pm")).toEqual(["\\begin{pmatrix}"]);
    expect(offers("\\text{al")).toEqual([]);
    expect(offers("al", "l")).toEqual([]);
  });

  it("knows commands and blocks without the backslash", () => {
    expect(offers("a gt")).toEqual(["a \\gt"]);
    expect(offers("alph")).toEqual(["\\alpha"]);
    expect(offers("1/alph")[0]).toBe("1/\\alpha");
    expect(offers("in").slice(0, 2)).toEqual(["\\in", "\\int"]);
    expect(offers("frac")).toEqual(["\\frac{}{}"]);
    expect(offers("pmat")).toEqual(["\\begin{pmatrix}"]);
    expect(offers("g")).toEqual([]);
    expect(offers("\\text{gt")).toEqual([]);
  });

  it("only offers what can be drawn", () => {
    const broken = [...COMMANDS.filter((text) => !/^\\(left|right|middle|limits|nolimits|hline|[bB]igg?)$/.test(text)), ...readShortcuts("").map(({ text }) => text), ...BLOCKS.map((name) => `\\begin{${name}}a\\end{${name}}`)].filter((text) => {
      try {
        const source = /color/.test(text) ? text.replace("{}", "{red}").replace("{}", "{x}") : text.replace(/\{\}/g, "{x}").replace("[]", "[3]");
        katex.renderToString(source, { displayMode: true, strict: "ignore" });
        return false;
      } catch {
        return true;
      }
    });
    expect(broken).toEqual([]);
  });

  it("builds fractions", () => {
    expect(offers("e/2")).toEqual(["\\frac{e}{2}"]);
    expect(offers("1+(a+b)/(c+d)")).toEqual(["1+\\frac{a+b}{c+d}"]);
    expect(offers("f(x)/\\sqrt{2}")).toEqual(["\\frac{f(x)}{\\sqrt{2}}"]);
    expect(offers("(a)(b)/2")).toEqual(["\\frac{(a)(b)}{2}"]);
    expect(offers("= x^2/3")).toEqual(["= \\frac{x^2}{3}"]);
    expect(offers("\\\\a/b")).toEqual(["\\\\\\frac{a}{b}"]);
    for (const text of ["a/", "/b", "a/b+", "a / b", "a/b/c", "1/(a"]) expect(offers(text)).toEqual([]);
  });

  it("puts braces around scripts and grows brackets", () => {
    expect(offers("x^10")).toEqual(["x^{10}"]);
    expect(offers("a_ij")).toEqual(["a_{ij}"]);
    expect(offers("x^-1")).toEqual(["x^{-1}"]);
    expect(offers("\\sum_i=1")).toEqual(["\\sum_{i=1}"]);
    for (const text of ["x^2", "x_i=1", "x^{10}", "(a+b)", "\\left(\\frac{a}{b}\\right)"]) expect(offers(text)).toEqual([]);
    expect(offers("2(\\frac{a}{b})")).toEqual(["2\\left(\\frac{a}{b}\\right)"]);
  });

  it("reads own short forms", () => {
    expect(readShortcuts("-> \\to\n\nhalf  \\frac{1}{2} \nbroken")).toEqual([{ key: "->", text: "\\to" }, { key: "half", text: "\\frac{1}{2}" }]);
    expect(readShortcuts(" ")).toHaveLength(43);
  });
});

describe("the popup", () => {
  it("takes over with Enter and one undo takes it back", async () => {
    const view = open("$x|$");
    type(view, "+al");
    expect(await popup(view)).toEqual(["\\alpha", "\\aleph"]);
    press(view, "Enter");
    expect(shown(view)).toBe("$x+\\alpha|$");
    undo(view);
    expect(shown(view)).toBe("$x+al|$");
  });

  it("closes with Escape, then Enter is a normal one", async () => {
    const view = open("$$\nx|\n$$");
    type(view, "+al");
    await popup(view);
    press(view, "Escape");
    expect(completionStatus(view.state)).toBeNull();
    press(view, "Enter");
    expect(shown(view)).toBe("$$\nx+al\n|\n$$");
  });

  it("stays away from text, code and a space", async () => {
    for (const text of ["|", "`|`", "```\n|\n```"]) {
      const view = open(text);
      type(view, "al");
      startCompletion(view);
      await new Promise((done) => setTimeout(done, 60));
      expect(completionStatus(view.state)).toBeNull();
    }
    const view = open("$x|$");
    type(view, "+al ");
    await new Promise((done) => setTimeout(done, 60));
    expect(shown(view)).toBe("$x+al |$");
    expect(completionStatus(view.state)).toBeNull();
  });

  it("goes through the fields with Tab", async () => {
    const view = open("$x|$");
    type(view, "+bi");
    await popup(view);
    acceptCompletion(view);
    expect(shown(view)).toBe("$x+\\binom{|}{}$");
    type(view, "n");
    press(view, "Tab");
    expect(shown(view)).toBe("$x+\\binom{n}{|}$");
    type(view, "k");
    press(view, "Tab");
    expect(shown(view)).toBe("$x+\\binom{n}{k}|$");
    press(view, "Tab");
    expect(shown(view)).toBe("$x+\\binom{n}{k}$|");
  });

  it("completes an environment", async () => {
    const view = open("> $$\n> A = |\n> $$");
    type(view, "\\begin{pm");
    expect(await popup(view)).toEqual(["\\begin{pmatrix}"]);
    press(view, "Enter");
    expect(shown(view)).toBe("> $$\n> A = \\begin{pmatrix}\n> |\n> \\end{pmatrix}\n> $$");
  });

  it("can be turned off", async () => {
    const view = open("$x|$", { on: false, shortcuts: [] });
    type(view, "+al");
    await new Promise((done) => setTimeout(done, 60));
    expect(completionStatus(view.state)).toBeNull();
  });
});

describe("matrices and the like", () => {
  it("writes rows and columns and leaves at the end", () => {
    const view = open("$$\n\\begin{pmatrix}\n|\n\\end{pmatrix}\n$$");
    type(view, "1");
    press(view, "Tab");
    type(view, "2");
    press(view, "Enter");
    expect(shown(view)).toBe("$$\n\\begin{pmatrix}\n1 & 2 \\\\\n|\n\\end{pmatrix}\n$$");
    type(view, "3");
    press(view, "Enter", { shiftKey: true });
    expect(shown(view)).toContain("3\n|\n\\end");
    press(view, "Tab");
    press(view, "Tab");
    expect(shown(view)).toContain("\\end{pmatrix}|");
    press(view, "Tab");
    expect(shown(view).endsWith("$$|")).toBe(true);
  });

  it("keeps the row in an inline formula", async () => {
    const view = open("$A|$");
    type(view, "=pmat");
    await popup(view);
    press(view, "Enter");
    type(view, "1");
    press(view, "Enter");
    expect(shown(view)).toBe("$A=\\begin{pmatrix} 1 \\\\ | \\end{pmatrix}$");
  });

  it("stays inside a quote", () => {
    const view = open("> $$\n> \\begin{cases}\n> x|\n> \\end{cases}\n> $$");
    press(view, "Enter");
    expect(shown(view)).toBe("> $$\n> \\begin{cases}\n> x \\\\\n> |\n> \\end{cases}\n> $$");
  });

  it("opens a block with dollars and brackets in front of them", () => {
    const view = open("|");
    type(view, "$$");
    expect(shown(view)).toBe("$$|$$");
    press(view, "Enter");
    expect(shown(view)).toBe("$$\n|\n$$");
    const inline = open("|");
    type(inline, "$x$");
    expect(shown(inline)).toBe("$x$|");
    const bracket = open("$x|$");
    type(bracket, "(a)");
    expect(shown(bracket)).toBe("$x(a)|$");
  });

  it("leaves Enter and Tab alone elsewhere", () => {
    const view = open("- a|");
    press(view, "Enter");
    expect(shown(view)).toBe("- a\n- |");
    press(view, "Tab");
    expect(shown(view)).toBe("- a\n    - |");
  });
});
