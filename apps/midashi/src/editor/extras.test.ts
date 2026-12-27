import { Editor, type Node as TiptapNode } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { CodeColors, languageOf, loadColors, setLanguage } from "./code";
import { addColumn, columnsAt, ColumnKeys, dissolveColumns, moveBeside } from "./columns";
import { headingsOf, jumpTo } from "./contents";
import { Find, goTo, placesOf } from "./find";
import { piecesOf } from "./highlight";
import { fromMd, toMd } from "./markdown";
import { currentBlock, moveBlock, moveTo, removeBlock, setTotal, toggleFoot } from "./move";
import { prepare } from "./prepare";
import { schemaExtensions } from "./schema";
import { loadTex, texView } from "./tex";
import { readColumns } from "./totals";

let editor: Editor;
const open = (markdown: string) => (editor = new Editor({ element: document.createElement("div"), extensions: [...schemaExtensions, Find, ColumnKeys], content: fromMd(markdown) }));
const markdown = () => {
  editor.state.doc.check();
  return toMd(editor.getJSON());
};
const posOf = (text: string) => {
  let found = -1;
  editor.state.doc.descendants((node, pos) => void (node.isTextblock && node.textContent === text && (found = pos)));
  return found;
};
afterEach(() => editor?.destroy());

const TWO = "<!-- columns: 60 40 -->\n\na\n\nb\n\n<!-- column -->\n\nc\n\n<!-- /columns -->\n\nd\n";

describe("columns", () => {
  it("puts a block beside another one and adds up to four", () => {
    open("a\n\nb\n\nc\n\nd\n\ne");
    moveBeside(editor, posOf("c"), posOf("a"));
    expect(markdown()).toBe("<!-- columns -->\n\na\n\n<!-- column -->\n\nc\n\n<!-- /columns -->\n\nb\n\nd\n\ne\n");
    moveBeside(editor, posOf("b"), 0);
    moveBeside(editor, posOf("d"), 0);
    expect(moveBeside(editor, posOf("e"), 0)).toBe(false);
    expect(markdown().match(/<!-- column -->/g)).toHaveLength(3);
  });
  it("closes a column that gets empty", () => {
    open(TWO);
    moveTo(editor, posOf("c"), editor.state.doc.content.size);
    expect(markdown()).toBe("a\n\nb\n\nd\n\nc\n");
  });
  it("moves blocks in and within a column", () => {
    open(TWO);
    moveTo(editor, posOf("d"), posOf("c"));
    expect(markdown()).toBe("<!-- columns: 60 40 -->\n\na\n\nb\n\n<!-- column -->\n\nd\n\nc\n\n<!-- /columns -->\n");
    editor.commands.setTextSelection(posOf("a") + 1);
    moveBlock(editor, currentBlock(editor)!, 1);
    expect(markdown()).toContain("b\n\na\n\n<!-- column -->");
    expect(moveBlock(editor, posOf("a"), 1)).toBe(false);
  });
  it("adds, dissolves and deletes", () => {
    open(TWO);
    addColumn(editor, posOf("c"));
    expect(markdown()).toContain("c\n\n<!-- column -->\n\n<!-- /columns -->");
    expect(columnsAt(editor, posOf("c"))!.node.firstChild!.attrs.share).toBeNull();
    editor.commands.keyboardShortcut("Backspace");
    expect(columnsAt(editor, posOf("c"))!.node.childCount).toBe(2);
    dissolveColumns(editor, posOf("c"));
    expect(markdown()).toBe("a\n\nb\n\nc\n\nd\n");
    open(TWO);
    removeBlock(editor, posOf("c"));
    expect(markdown()).toBe("a\n\nb\n\nd\n");
  });
});

describe("totals under a simple table", () => {
  const TABLE = "| Fach | Note | Datum |\n| - | - | - |\n| A | 1,3 | 01.02.2026 |\n| B | 2,7 | 03.02.2026 |\n";
  it("adds up numbers first and keeps chosen formulas", () => {
    open(TABLE);
    toggleFoot(editor, 0);
    expect(markdown()).toBe(`<!-- totals: ["","SUM([])",""] -->\n\n${TABLE}`);
    setTotal(editor, 0, 1, "AVG([])");
    toggleFoot(editor, 0);
    expect(markdown()).toBe(TABLE);
    toggleFoot(editor, 0);
    expect(markdown()).toContain('"AVG([])"');
    expect(readColumns(editor.state.doc.firstChild!).list.map(({ sort }) => sort)).toEqual(["any", "number", "date"]);
  });
  it("shows the results in the table", () => {
    open(`<!-- totals: ["COUNT([])","MAX([]) - MIN([])","[Nix]"] -->\n\n${TABLE}`);
    const foot = editor.view.dom.querySelector("tfoot")!;
    expect([...foot.querySelectorAll("b")].slice(0, 2).map((cell) => cell.textContent)).toEqual(["2", "1,4"].map((text) => (foot.textContent!.includes(text) ? text : text.replace(",", "."))));
    expect(foot.querySelectorAll(".is-wrong")).toHaveLength(1);
  });
});

describe("find", () => {
  it("finds across marks, ignores case and names the heading above", () => {
    open(`# Plan\n\nEin **Wo**rt, ein WORT\n\n${"x ".repeat(100)}Wort ${"y ".repeat(100)}wort\n`);
    const places = placesOf(editor, "wort");
    expect(places.map(({ heading }) => heading)).toEqual(["Plan", "Plan", "Plan"]);
    expect(places[0].text).toBe("Ein Wort, ein WORT");
    expect(places[1].text).toMatch(/^\.\.\.(x )+Wort y/);
    expect(placesOf(editor, "nix")).toEqual([]);
  });
  it("jumps into closed toggles and marks the word until something changes", () => {
    open("a\n\n<details>\n<summary>x</summary>\n\nein wort\n\n</details>\n");
    const [place] = placesOf(editor, "wort");
    goTo(editor, place);
    expect(markdown()).toContain("<details open>");
    expect(editor.state.selection.from).toBe(place.from);
    expect(editor.view.dom.querySelector(".hit")?.textContent).toBe("wort");
    editor.commands.setTextSelection(1);
    expect(editor.view.dom.querySelector(".hit")).toBeNull();
  });
  it("does nothing when the page got shorter in the meantime", () => {
    open("ein langer satz mit wort");
    const [place] = placesOf(editor, "wort");
    editor.commands.setContent(fromMd("a"));
    goTo(editor, place);
    expect(markdown()).toBe("a\n");
  });
});

describe("contents", () => {
  it("lists headings with text and opens toggles on the way", () => {
    open("## A\n\n###\n\n<details>\n<summary>x</summary>\n\n### B $x$\n\n</details>\n");
    const list = headingsOf(editor.state.doc);
    expect(list.map(({ level, text }) => [level, text])).toEqual([[0, "A"], [1, "B x"]]);
    jumpTo(editor, list[1].pos);
    expect(markdown()).toContain("<details open>");
  });
});

describe("code", () => {
  it("knows short names and keeps what stands behind the language", () => {
    open("```js title=a.js\nx\n```\n");
    expect(languageOf(editor.state.doc.firstChild!)).toBe("javascript");
    setLanguage(editor, 0, "python");
    expect(markdown()).toBe("```python title=a.js\nx\n```\n");
    setLanguage(editor, 0, "");
    expect(markdown()).toBe("```\nx\n```\n");
  });
  it.each(["constructor", "__proto__", "toString"])("survives a language called %s", (name) => {
    open(`\`\`\`${name}\nx\n\`\`\`\n`);
    expect(piecesOf(languageOf(editor.state.doc.firstChild!), "x")).toEqual([]);
  });
  it("colors known languages only", () => {
    expect(piecesOf("python", "def a(): return 1").map(({ name }) => name)).toContain("hljs-keyword");
    expect(piecesOf("nix", "def")).toEqual([]);
  });
  it("keeps the colors right while the page changes", async () => {
    await loadColors();
    const extensions = [...schemaExtensions, CodeColors];
    const colors = (of: Editor) => [...of.view.dom.querySelectorAll("pre [class^=hljs], p [class^=hljs]")].map((part) => `${part.className}:${part.textContent}`);
    editor = new Editor({ element: document.createElement("div"), extensions, content: fromMd("a\n\n```js\nconst x = 1\n```\n\n```py\ndef f(): return 2\n```\n\nb") });
    const same = () => {
      const fresh = new Editor({ element: document.createElement("div"), extensions, content: editor.getJSON() });
      expect(colors(editor)).toEqual(colors(fresh));
      fresh.destroy();
    };
    expect(colors(editor)).toContain("hljs-keyword:const");
    editor.commands.insertContentAt(1, "more ");
    same();
    editor.commands.insertContentAt(posOf("const x = 1") + 1, "let y; ");
    same();
    moveBlock(editor, posOf("let y; const x = 1"), 1);
    same();
    editor.chain().setTextSelection(posOf("let y; const x = 1") + 5).splitBlock().run();
    same();
    setLanguage(editor, posOf("def f(): return 2"), "js");
    same();
    editor.chain().setTextSelection(posOf("def f(): return 2") + 1).setNode("paragraph").run();
    same();
    expect(editor.view.dom.querySelector("p [class^=hljs]")).toBeNull();
  });
});

describe("unusual pages", () => {
  it("shows a formula nested thousands of times as text", async () => {
    const source = "{".repeat(20_000) + "x" + "}".repeat(20_000);
    const render = await loadTex();
    const box = document.createElement("div");
    editor = new Editor({ element: box, extensions: schemaExtensions.map((extension) => (extension.name === "texBlock" ? (extension as TiptapNode).extend({ addNodeView: () => texView }) : extension)), content: { type: "doc", content: [{ type: "texBlock", attrs: { source } }] } });
    expect(render).toBeTypeOf("function");
    expect(box.querySelector(".tex-shown")?.textContent).toContain("x");
  });
  it("prepares a page full of blank lines quickly", async () => {
    const start = performance.now();
    await prepare("\n".repeat(200_000) + " \n".repeat(50_000) + "a", "p");
    expect(performance.now() - start).toBeLessThan(400);
  });
});
