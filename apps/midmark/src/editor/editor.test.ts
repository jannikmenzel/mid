import { beforeAll, describe, expect, it, vi } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import { type EditorView, runScopeHandlers } from "@codemirror/view";
import { waitFor } from "@testing-library/react";
import { IS_MAC } from "@mid/ui";
import { Places } from "../lib/places";
import { wrapIn } from "./commands";
import { suggest } from "./complete";
import { EMPTY_CONTEXT, type Mode, type NoteContext, setFocus } from "./context";
import { createEditor, freeze, sectionOf, setText, textOf } from "./create";
import { findHeading, headingsOf, spotsOf } from "./outline";

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});

const TEXT = `# One **two**

Text with [[Other|link]], [web](https://example.com), #tag and $x$.

| a | b |
| --- | --: |
| 1 | $y$ |

- [ ] open
    - deep

> [!tip] Look
> here

\`\`\`rust
# no heading
\`\`\`

## Three
end
`;

function make(text: string, mode: Mode = "live", context: Partial<NoteContext> = {}): { view: EditorView; changes: string[] } {
  const changes: string[] = [];
  const parent = document.body.appendChild(document.createElement("div"));
  const places = new Places(["Here.md", "Other.md"]);
  const view = createEditor({ parent, text, mode, context: { ...EMPTY_CONTEXT, path: "Here.md", places, ...context }, label: "Text", names: () => ({ notes: [], files: [], tags: [] }), onChange: (next) => changes.push(next), onFiles: () => {} });
  return { view, changes };
}

describe("the editor", () => {
  it("keeps code, tables and deeper items inside their quote", () => {
    const { view } = make("> a\n> - b\n>     - c\n> ```js\n> x\n> ```\n> d\n\n> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n");
    const lines = [...view.dom.querySelectorAll(".cm-line")];
    expect(lines.slice(0, 7).every((line) => line.classList.contains("quote"))).toBe(true);
    expect(lines.map((line) => line.classList.contains("is-last"))).toEqual([false, false, false, false, false, false, true, false, true, false]);
    expect([lines[3].className, lines[5].className].map((name) => /code-first|code-last/.exec(name)?.[0])).toEqual(["code-first", "code-last"]);
    expect(lines[2].textContent).toBe("- c");
    expect([...view.dom.querySelectorAll(".quote .note-table td")].map((cell) => cell.textContent)).toEqual(["1", "2"]);
  });

  it("hangs a preview on the next line so that typing keeps the line break", () => {
    const { view } = make("$$g$$\n\n### A\n");
    view.dispatch({ selection: { anchor: 3 }, effects: setFocus.of(true) });
    const shown = view.dom.querySelector<HTMLElement>(".cm-content > .tex-block")!;
    expect(view.posAtDOM(shown)).toBe(6);
    shown.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    expect(view.state.selection.main.head).toBe(5);
    view.dispatch({ selection: { anchor: 7 } });
    const drawn = view.dom.querySelector<HTMLElement>(".cm-content > .tex-block")!;
    expect(view.posAtDOM(drawn)).toBe(0);
  });

  it("shows the Markdown of a picture on a click", () => {
    const places = new Places(["Here.md", "a.png", "b.png"]);
    const context = { places, readFile: async () => new ArrayBuffer(0) };
    const click = (text: string, nth = 0, mode: Mode = "live") => {
      const { view } = make(text, mode, context);
      view.dispatch({ effects: setFocus.of(true) });
      view.dom.querySelectorAll(".note-image")[nth].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
      const { head } = view.state.selection.main;
      return [text.slice(0, head), view.dom.textContent!.includes("![")];
    };
    expect(click("x\n\n![[a.png]]\n\ny")).toEqual(["x\n\n![[a.png]]", true]);
    expect(click("x\n\n![a](a.png)")).toEqual(["x\n\n![a](a.png)", true]);
    expect(click("x\n\n![[a.png]]\n![[b.png]]\ny")).toEqual(["x\n\n![[a.png]]", true]);
    expect(click("x\n\n![[a.png]]\n![[b.png]]\ny", 1)).toEqual(["x\n\n![[a.png]]\n![[b.png]]", true]);
    expect(click("x\n\nsee ![[a.png]] and ![[b.png]] here", 1)).toEqual(["x\n\nsee ![[a.png]] and ![[b.png]]", true]);
    expect(click("x\n\n> ![[a.png]]\n> y")).toEqual(["x\n\n> ![[a.png]]", true]);
    expect(click("x\n\n![[a.png]]\n\ny", 0, "read")[1]).toBe(false);
  });

  it("edits a table inside a quote", () => {
    const { view } = make("> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n");
    const cell = view.dom.querySelector<HTMLElement>("td")!;
    cell.click();
    cell.textContent = "9";
    cell.dispatchEvent(new InputEvent("input", { bubbles: true }));
    expect(textOf(view.state)).toBe("> | a | b |\n> | --- | --- |\n> | 9 | 2 |\n");
  });

  it("reads formulas that start behind text or touch a number", () => {
    const { view } = make("Text $$\n\\begin{aligned}\na\n\\end{aligned}\n$$\nafter 28$\\times$28 and $5 and $10\n\n$$\nx\n$$  \nend\n");
    expect(view.dom.querySelectorAll(".tex-block").length).toBe(2);
    expect(view.dom.querySelectorAll(".tex").length).toBe(1);
    expect(view.dom.textContent).toContain("and $5 and $10");
    expect([...view.dom.querySelectorAll(".cm-line")].map((line) => line.textContent)).toContain("end");
  });

  it("justifies long paragraphs, also in quotes and callouts, but no lists", () => {
    const long = "Die Bohnen kommen erst nach den letzten kalten Nächten in die Erde und werden danach nicht mehr umgesetzt. ".repeat(3).trim();
    const justified = (text: string) => [...make(text).view.dom.querySelectorAll(".prose-line")].map((line) => [line.textContent?.trim(), line.getAttribute("lang")]);
    for (const text of [`${long}\n\nkurz\n`, `> ${long}\n> kurz\n`, `> [!note] Titel\n> ${long}\n`]) expect(justified(text)).toEqual([[long, "de"]]);
    for (const text of [`- ${long}\n`, `> - ${long}\n`]) expect(justified(text)).toEqual([]);
  });

  it("shows text after a list flush and signs as signs", () => {
    const { view } = make("-   wide\nflush &amp; <https://example.com>\n\ta\n\t- item\n");
    const lines = [...view.dom.querySelectorAll(".cm-line")];
    expect(lines.slice(0, 2).map((line) => line.textContent)).toEqual(["-wide", "flush & https://example.com"]);
    expect(lines[1].className).not.toContain("item");
    expect(lines[3].classList.contains("item")).toBe(true);
  });

  it("puts the cursor behind the marker of an empty list item", () => {
    const { view } = make("- \n- full\n\n1. \n");
    expect([...view.dom.querySelectorAll(".cm-line")].map((line) => line.querySelectorAll(".list-start").length)).toEqual([1, 0, 0, 1, 0]);
    view.dispatch({ changes: { from: 2, insert: "a" }, selection: { anchor: 3 } });
    expect(view.dom.querySelector(".cm-line .list-start")?.closest(".cm-line")?.textContent).toBe("1. ");
  });

  it("keeps every byte", () => {
    for (const text of [TEXT, TEXT.replace(/\n/g, "\r\n"), "a\r\nb\nc", "", "\n\n", "no end"]) expect(textOf(make(text).view.state)).toBe(text);
  });

  it("keeps the preview of a formula inside its quote while editing", () => {
    for (const text of ["> [!note] E\n> $$\n> x^2\n> $$\n> end", "> $$x^2$$", "> text\n> $$\n> x^2\n> $$"]) {
      const { view } = make(text);
      view.dispatch({ selection: EditorSelection.cursor(text.indexOf("x^2")), effects: setFocus.of(true) });
      expect(view.contentDOM.querySelectorAll(".cm-line:is(.quote, .callout) .tex-block")).toHaveLength(1);
      expect(view.contentDOM.textContent).toContain("x^2");
      expect((view.contentDOM.textContent?.match(/>/g) ?? []).length).toBeLessThanOrEqual(1);
    }
  });

  it("closes the box of a quote that ends with a formula", () => {
    const { view } = make("> text\n> $$\n> x^2\n> $$\n\nend");
    expect(view.contentDOM.querySelector(".quote.is-last .tex-block")).toBeTruthy();
  });

  it("hides the marks until the cursor is there", () => {
    const { view } = make(TEXT);
    const shown = () => view.contentDOM.textContent ?? "";
    expect(shown()).not.toContain("**");
    expect(shown()).not.toContain("[[");
    view.dispatch({ selection: EditorSelection.cursor(TEXT.indexOf("two")), effects: setFocus.of(true) });
    expect(shown()).toContain("**two**");
    expect(make(TEXT, "source").view.contentDOM.textContent).toContain("[[Other|link]]");
  });

  it("shows simple HTML tags as formatting until the cursor is there", () => {
    const text = "- Bed: <u>BedNo</u>, H<sub>2</sub>O, <u>open, <x>odd</x>\n\nend";
    const { view } = make(text);
    expect([...view.dom.querySelectorAll(".cm-line u, .cm-line sub")].map((tag) => tag.outerHTML)).toEqual(["<u>BedNo</u>", "<sub>2</sub>"]);
    expect(view.dom.querySelector(".cm-line")!.textContent).toContain("Bed: BedNo, H2O, <u>open, <x>odd</x>");
    expect(textOf(view.state)).toBe(text);
    view.dispatch({ selection: { anchor: text.indexOf("BedNo") }, effects: setFocus.of(true) });
    expect(view.dom.querySelector(".cm-line")!.textContent).toContain("<u>BedNo</u>, H2O");
  });

  it("opens links, tags and addresses", () => {
    const openNote = vi.fn();
    const openTag = vi.fn();
    const openLink = vi.fn();
    const { view } = make(TEXT, "read", { openNote, openTag, openLink });
    for (const name of ["note", "tag", "url"]) view.contentDOM.querySelector(`[data-${name}]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(openNote).toHaveBeenCalledWith("Other", null);
    expect(openTag).toHaveBeenCalledWith("tag");
    expect(openLink).toHaveBeenCalledWith("https://example.com");
  });

  it("changes only the edited cell of a table", () => {
    const { view, changes } = make(TEXT);
    const cell = view.contentDOM.querySelectorAll<HTMLElement>("td")[0];
    cell.click();
    cell.textContent = "1|2";
    cell.dispatchEvent(new Event("input", { bubbles: true }));
    expect(changes.pop()).toBe(TEXT.replace("| 1 |", "| 1\\|2 |"));
  });

  it("draws tables and inserts text in a note with Windows line ends", () => {
    const { view, changes } = make("one\r\n\r\n| a | b |\r\n| --- | --- |\r\n| 1 | 2 |\r\n");
    expect([...view.contentDOM.querySelectorAll("th, td")].map((cell) => cell.textContent)).toEqual(["a", "b", "1", "2"]);
    view.dispatch({ changes: { from: 0, insert: view.state.toText("x\ny\n") } });
    expect(changes.pop()).toBe("x\r\ny\r\none\r\n\r\n| a | b |\r\n| --- | --- |\r\n| 1 | 2 |\r\n");
    setText(view, "x\ny\n");
    expect(textOf(view.state)).toBe("x\ny\n");
  });

  it("takes no change while it is frozen", () => {
    const { view, changes } = make(TEXT);
    freeze(view, true);
    view.contentDOM.querySelectorAll<HTMLElement>("td")[0].click();
    expect(view.contentDOM.querySelector(".is-editing")).toBeNull();
    expect(view.state.readOnly).toBe(true);
    freeze(view, false);
    expect(view.state.readOnly).toBe(false);
    expect(changes).toEqual([]);
  });

  it("checks boxes inside a line and picks one of several options", () => {
    const shown = (text: string) => {
      const { view } = make(text);
      const inputs = () => [...view.contentDOM.querySelectorAll<HTMLInputElement>("input")];
      return { view, inputs, look: () => inputs().map(({ type, checked }) => `${type}${checked ? " on" : ""}`) };
    };
    const marks = shown("[ ] bad|[ x ] good|[] fine\n\nA [ ] b and [x] c");
    expect(marks.look()).toEqual(["radio", "radio on", "radio", "checkbox", "checkbox on"]);
    expect(marks.inputs().map((box) => box.getAttribute("aria-label"))).toEqual(["bad", "good", "fine", "b and", "c"]);
    expect(marks.view.contentDOM.textContent).not.toContain("|");
    marks.inputs()[2].click();
    marks.inputs()[3].click();
    marks.inputs()[4].click();
    expect(marks.view.state.doc.toString()).toBe("[ ] bad|[ ] good|[x] fine\n\nA [x] b and [ ] c");
    marks.inputs()[2].click();
    expect(marks.view.state.doc.toString()).toBe("[ ] bad|[ ] good|[ ] fine\n\nA [x] b and [ ] c");

    const mixed = shown("> Mood: [x] a | [ ] b | and [x] c\n\n- [x] d | [ ] e |\n- [x] f");
    expect(mixed.look()).toEqual(["radio on", "radio", "checkbox on", "radio on", "radio", "checkbox on"]);
    mixed.inputs()[1].click();
    mixed.inputs()[4].click();
    expect(mixed.view.state.doc.toString()).toBe("> Mood: [ ] a | [x] b | and [x] c\n\n- [ ] d | [x] e |\n- [x] f");
    expect(mixed.view.contentDOM.querySelectorAll(".is-done")).toHaveLength(1);

    expect(shown("`[ ]` a[] [x](b) [[x]] [x]y \\[ ] [xy] \n\n```\n[ ] a | [ ] b\n```").look()).toEqual([]);
  });

  it("checks a task", () => {
    const { view, changes } = make(TEXT);
    view.contentDOM.querySelector<HTMLElement>('input[type="checkbox"]')!.click();
    expect(changes.pop()).toBe(TEXT.replace("[ ]", "[x]"));
  });

  it("lists headings, finds them and cuts out a section", () => {
    const { state } = make(TEXT).view;
    expect(headingsOf(state).map(({ level, text }) => [level, text])).toEqual([[0, "One two"], [1, "Three"]]);
    expect(findHeading(state, "one two")).toBe(0);
    expect(sectionOf(TEXT, "Three")).toBe("## Three\nend\n");
    expect(spotsOf(state, "end")).toMatchObject([{ heading: "Three", text: "end" }]);
  });

  it("wraps and unwraps a selection", () => {
    let state = EditorState.create({ doc: "one two", selection: EditorSelection.range(4, 7) });
    const run = () => wrapIn("**")({ state, dispatch: (tr) => void (state = tr.state) });
    run();
    expect(state.doc.toString()).toBe("one **two**");
    run();
    expect(state.doc.toString()).toBe("one two");
  });

  it("tells bold and italic apart", () => {
    const run = (mark: string, doc: string, from: number, to = from) => {
      let state = EditorState.create({ doc, selection: EditorSelection.range(from, to) });
      wrapIn(mark)({ state, dispatch: (tr) => void (state = tr.state) });
      return state.doc.toString();
    };
    expect(run("*", "**two**", 2, 5)).toBe("***two***");
    expect(run("*", "**two**", 0, 7)).toBe("***two***");
    expect(run("*", "***two***", 3, 6)).toBe("**two**");
    expect(run("*", "***two***", 0, 9)).toBe("**two**");
    expect(run("*", "*two*", 2)).toBe("two");
    expect(run("**", "***two***", 3, 6)).toBe("*two*");
  });

  const at = (doc: string, anchor: number, key: string, more: KeyboardEventInit = {}) => {
    const { view } = make(doc);
    view.dispatch({ selection: { anchor } });
    runScopeHandlers(view, new KeyboardEvent("keydown", { key, ctrlKey: !IS_MAC, metaKey: IS_MAC, ...more }), "editor");
    const { head } = view.state.selection.main;
    const text = view.state.doc.toString();
    return `${text.slice(0, head)}|${text.slice(head)}`;
  };
  it("puts the cursor behind a new box or heading", () => {
    expect(at("", 0, "Enter")).toBe("- [ ] |");
    expect(at("text", 0, "Enter")).toBe("- [ ] |text");
    expect(at("- [ ]", 5, "Enter")).toBe("- [x] |");
    expect(at("", 0, "2", { altKey: true })).toBe("## |");
  });

  it("links addresses in tables like in the text", () => {
    const [openLink, openNote] = [vi.fn(), vi.fn()];
    const cells = ["https://a.b", "www.a.b/@me", "me@a.b", "<https://c.d>", "[o](Other.md#h)", "[n](<Other.md>)", "[https://x.y](https://z.z)"];
    const { view } = make(`| ${cells.join(" | ")} |\n|${" --- |".repeat(cells.length)}\n`, "live", { openLink, openNote });
    const links = [...view.contentDOM.querySelectorAll<HTMLElement>("th a")];
    expect(links.map((link) => link.textContent)).toEqual(["https://a.b", "www.a.b/@me", "me@a.b", "https://c.d", "o", "n", "https://x.y"]);
    links.forEach((link) => link.click());
    expect(openLink.mock.calls.flat()).toEqual(["https://a.b", "https://www.a.b/@me", "mailto:me@a.b", "https://c.d", "https://z.z"]);
    expect(openNote.mock.calls).toEqual([["Other.md", "h"], ["Other.md", null]]);
    const text = make("www.a.b/@me and me@a.b and [https://x.y](https://z.z)").view;
    expect([...text.contentDOM.querySelectorAll<HTMLElement>("[data-url]")].map((link) => link.dataset.url)).toEqual(["https://www.a.b/@me", "mailto:me@a.b", "https://z.z"]);
  });

  it("offers boxes only where a tick is saved", async () => {
    const { view } = make("- [ ] own\n\n![[Other]]\n", "live", { readNote: async () => "- [ ] theirs\n" });
    await waitFor(() => expect(view.contentDOM.querySelector(".note-embed input")).not.toBeNull());
    const [own, theirs] = view.contentDOM.querySelectorAll("input");
    expect([own.disabled, theirs.disabled]).toEqual([false, true]);
    freeze(view, true);
    own.click();
    expect(view.state.doc.toString()).toContain("- [ ] own");
    freeze(view, false);
    own.click();
    expect(view.state.doc.toString()).toContain("- [x] own");
  });

  it("leaves the keys of the app alone in a cell and takes a change back", () => {
    const { view } = make(TEXT);
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    const cell = () => view.contentDOM.querySelectorAll<HTMLElement>("td")[0];
    const key = (name: string, more: KeyboardEventInit = {}) => cell().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more }));
    cell().click();
    key("k", { metaKey: true });
    expect(heard).toHaveBeenCalledTimes(1);
    key("k");
    expect(heard).toHaveBeenCalledTimes(1);
    cell().textContent = "new";
    cell().dispatchEvent(new Event("input", { bubbles: true }));
    expect(view.state.doc.toString()).toContain("| new |");
    key("z", { metaKey: true });
    expect(view.state.doc.toString()).toBe(TEXT);
    cell().click();
    key("z", { metaKey: true, shiftKey: true });
    expect(view.state.doc.toString()).toContain("| new |");
    window.removeEventListener("keydown", heard);
  });

  it("suggests nothing inside code", () => {
    const offers = (text: string, pos = text.length) => suggest(() => ({ notes: ["Other.md"], files: [], tags: ["tag"] }))(new CompletionContext(make(text).view.state, pos, false));
    expect(offers("[[Oth")?.options).toHaveLength(1);
    expect(offers("#ta")?.options).toHaveLength(1);
    expect(offers("```\n[[Oth\n```", 9)).toBeNull();
    expect(offers("```\n#ta\n```", 7)).toBeNull();
    expect(offers("`[[Oth`", 6)).toBeNull();
    expect(offers('---\nup: "[[Oth"\n---\n', 14)?.options).toHaveLength(1);
  });
});
