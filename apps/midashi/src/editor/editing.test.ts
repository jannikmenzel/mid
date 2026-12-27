import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BLOCKS, findBlocks } from "./blocks";
import { fromMd, toMd } from "./markdown";
import { hasWidths, currentBlock, moveBlock, moveTo, removeBlock, tidyTable, toggleFull } from "./move";
import { nearest, slotsFor } from "./drag";
import { schemaExtensions } from "./schema";
import { canInsert, insertable } from "./slash";
import { turnInto, turnsAt } from "./turn";

let editor: Editor;

function open(markdown: string) {
  editor = new Editor({ element: document.createElement("div"), extensions: schemaExtensions, content: fromMd(markdown) });
  return editor;
}

const markdown = () => toMd(editor.getJSON());

afterEach(() => editor?.destroy());

describe("inserting blocks", () => {
  it.each(BLOCKS.map((block) => [block.id, block] as const))("%s can be saved and read again", (_, block) => {
    open("before\n\n&nbsp;\n\nafter");
    editor.commands.setTextSelection(9);
    block.insert(editor.chain()).run();
    editor.state.doc.check();
    const saved = markdown();
    expect(saved).toContain("before");
    expect(saved).toContain("after");
    expect(toMd(fromMd(saved))).toBe(saved);
    expect(JSON.stringify(fromMd(saved))).not.toContain('"raw"');
  });

  it("finds blocks by other words too", () => {
    expect(findBlocks("todo").map((block) => block.id)).toEqual(["tasks"]);
    expect(findBlocks("")).toHaveLength(BLOCKS.length);
    expect(findBlocks("xyz")).toEqual([]);
  });
});

describe("moving blocks", () => {
  it("swaps with the neighbour and keeps the cursor in the block", () => {
    open("a\n\nb\n\n- c");
    editor.commands.setTextSelection(4);
    moveBlock(editor, currentBlock(editor)!, 1);
    expect(markdown()).toBe("a\n\n- c\n\nb\n");
    expect(editor.state.selection.$from.parent.textContent).toBe("b");
    moveBlock(editor, currentBlock(editor)!, -1);
    expect(markdown()).toBe("a\n\nb\n\n- c\n");
  });

  it("keeps a selected rule selected", () => {
    open("a\n\nb\n\n---\n\nc");
    editor.commands.setNodeSelection(6);
    moveBlock(editor, currentBlock(editor)!, -1);
    moveBlock(editor, currentBlock(editor)!, -1);
    expect(markdown()).toBe("---\n\na\n\nb\n\nc\n");
  });

  it("stops at both ends", () => {
    open("a\n\nb");
    expect(moveBlock(editor, 0, -1)).toBe(false);
    expect(moveBlock(editor, 3, 1)).toBe(false);
    expect(markdown()).toBe("a\n\nb\n");
  });

  it("removes a block", () => {
    open("a\n\nb");
    removeBlock(editor, 0);
    expect(markdown()).toBe("b\n");
  });
});

describe("dragging a block", () => {
  it("moves it to another place, also into a callout, and leaves it where it was otherwise", () => {
    open("a\n\nb\n\nc\n");
    expect(moveTo(editor, 0, 3)).toBe(false);
    expect(moveTo(editor, 0, 6)).toBe(true);
    expect(markdown()).toMatch(/^b\n\na\n\nc\n/);
    open("a\n\n> [!NOTE]\n> b\n");
    expect(moveTo(editor, 0, 4)).toBe(true);
    editor.state.doc.check();
    expect(markdown()).toMatch(/> a\n>\n> b\n/);
  });

  it("finds places between blocks and only inside others when the pointer is there", () => {
    open("a\n\n> [!NOTE]\n> b\n");
    const boxes = [[0, 20, 100], [30, 60, 100], [35, 55, 120]];
    let n = 0;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => {
      const [top, bottom, left] = boxes[n++] ?? [70, 90, 100];
      return new DOMRect(left, top, 400, bottom - top);
    });
    const slots = slotsFor(editor, 0);
    spy.mockRestore();
    expect(slots.filter((slot) => slot.nested).map((slot) => slot.pos)).toEqual([4, 7]);
    expect(nearest(slots, 200, 33)?.nested).toBe(true);
    expect(nearest(slots, 90, 33)?.nested).toBe(false);
  });
});

describe("tidying up a table", () => {
  it("drops the widths of the columns and keeps the rest", () => {
    open("a\n\n<!-- widths: 120 auto -->\n\n| A | B |\n| - | - |\n| 1 | 2 |\n");
    const pos = editor.state.doc.firstChild!.nodeSize;
    const width = () => (editor.view.nodeDOM(pos) as HTMLElement).querySelector("col")!.style.width;
    expect(hasWidths(editor, pos)).toBe(true);
    expect(width()).toBe("120px");
    tidyTable(editor, pos);
    expect(hasWidths(editor, pos)).toBe(false);
    expect(width()).toBe("");
    expect(markdown()).not.toContain("widths");
    expect(markdown()).toMatch(/\| 1 +\| 2 +\|/);
  });
});

describe("a table in full width", () => {
  it("is switched on and off and keeps the widths of the columns", () => {
    open("a\n\n<!-- widths: 120 auto -->\n\n| A | B |\n| - | - |\n| 1 | 2 |\n");
    const pos = editor.state.doc.firstChild!.nodeSize;
    const wide = () => (editor.view.nodeDOM(pos) as HTMLElement).hasAttribute("data-full");
    expect(wide()).toBe(false);
    toggleFull(editor, pos);
    expect(wide()).toBe(true);
    expect(markdown()).toContain("<!-- widths: full 120 auto -->");
    tidyTable(editor, pos);
    expect(wide()).toBe(true);
    expect(markdown()).toContain("<!-- widths: full -->");
    toggleFull(editor, pos);
    expect(wide()).toBe(false);
    expect(markdown()).not.toContain("widths");
  });
});

describe("changing the kind of a block", () => {
  const turn = (source: string, id: string) => {
    open(source);
    turnInto(editor, 0, id);
    editor.state.doc.check();
    return markdown();
  };

  it.each([
    ["**a** b", "h2", "## **a** b\n"],
    ["# a", "text", "a\n"],
    ["# a", "h3", "### a\n"],
    ["a\nb", "h1", "# a b\n"],
    ["- a\n  - b\n- c", "tasks", "- [ ] a\n  - b\n- [ ] c\n"],
    ["- [x] a\n- [ ] b", "numbers", "1. a\n2. b\n"],
    ["- a\n- b", "text", "a\n\nb\n"],
    ["> a\n>\n> b", "bullets", "- a\n- b\n"],
    ["> a", "callout", "> [!note]\n>\n> a\n"],
    ["> [!tip]\n>\n> a\n>\n> - b", "quote", "> a\n>\n> - b\n"],
    ["a", "toggle", "<details open>\n<summary>a</summary>\n\n</details>\n"],
    ["[a](https://a.de)", "toggle", "<details open>\n<summary></summary>\n\n[a](https://a.de)\n\n</details>\n"],
    ["<details>\n<summary>a</summary>\n\nb\n\n</details>", "h2", "## a\n\nb\n"],
    ["- a\n- b", "code", "```\na\nb\n```\n"],
    ["```js\na\nb\n```", "text", "a\n\nb\n"],
  ])("%j to %s", (source, id, result) => {
    expect(turn(source, id)).toBe(result);
  });

  const kinds = ["a", "&nbsp;", "# a", "- a\n\n  ```\n  x\n  ```", "1. a", "- [ ] a", "> # a\n>\n> b", "> - a", "> [!note]\n>\n> a", "```\na\n\nb\n```", "<details>\n<summary></summary>\n\n| a |\n| - |\n\n</details>"];
  it.each(kinds)("%j survives every offered kind", (source) => {
    open(source);
    const offered = turnsAt(editor, 0).map((block) => block.id);
    expect(offered).toContain("text");
    for (const id of offered) {
      const saved = turn(`${source}\n\nafter`, id);
      expect(saved, id).toContain("after");
      expect(toMd(fromMd(saved)), id).toBe(saved);
      expect(JSON.stringify(fromMd(saved)), id).not.toContain('"raw"');
    }
  });

  it("offers no change that would lose something", () => {
    for (const source of ["| a |\n| - |", "---", "[T](midashi://database/a)", "<div>x</div>"]) expect(turnsAt(open(source), 0), source).toEqual([]);
    expect(turnsAt(open("![p](midashi://file/a)"), 0).map((block) => block.id)).not.toContain("code");
  });
});

describe("the slash menu", () => {
  it("offers every block in a paragraph", () => {
    open("a");
    expect(canInsert(editor.state.selection.$from)).toBe(true);
    expect(insertable(editor, "")).toHaveLength(BLOCKS.length);
  });

  it("stays closed in tables and headings", () => {
    open("# c\n\n| a |\n| - |\n| b |");
    expect(canInsert(editor.state.selection.$from)).toBe(false);
    editor.commands.setTextSelection(7);
    expect(editor.isActive("table")).toBe(true);
    expect(canInsert(editor.state.selection.$from)).toBe(false);
  });

  it("offers in a list only what fits there", () => {
    open("- a");
    editor.commands.setTextSelection(3);
    for (const block of insertable(editor, "")) {
      open("- a");
      editor.commands.setTextSelection(3);
      block.insert(editor.chain()).run();
      editor.state.doc.check();
      if (!["text", "file", "inline-formula"].includes(block.id)) expect(markdown(), block.id).not.toBe("- a\n");
    }
  });
});

describe("copy and paste", () => {
  const paste = (html: string) => {
    open("");
    editor.view.pasteHTML(html, new Event("paste") as ClipboardEvent);
    return markdown();
  };

  it.each([
    "![plan](midashi://file/def)\n",
    "![p](https://a.de/x.png \"T\")\n",
    "![p](data:image/png;base64,AA)\n",
    "```js title=a.js\nx\n```\n",
    "one\ntwo\\\nthree\n",
  ])("keeps %s", (source) => {
    open(source);
    const html = editor.getHTML();
    editor.destroy();
    expect(paste(html)).toBe(source);
  });

  it("never loads an image", () => {
    for (const src of ["//e.test/a.png", " https://e.test/a.png", "ht\ttps://e.test/a.png", "a.png"]) {
      paste(`<p>x<img src="${src}"></p>`);
      expect(editor.view.dom.querySelector("img:not(.ProseMirror-separator)")).toBeNull();
      expect(editor.view.dom.querySelector(".picture")).not.toBeNull();
    }
  });

  it("keeps the text of merged cells", () => {
    const saved = paste('<table><tr><th colspan="2">H</th></tr><tr><td>one</td><td>two</td></tr></table>');
    expect(toMd(fromMd(saved))).toContain("| one | two |");
  });

  it("accepts only known callouts", () => {
    expect(paste('<div data-callout="x]&#10;&#10;![t](https://e.test/h.png)"><p>hi</p></div>')).toBe("> [!note]\n>\n> hi\n");
  });

  it("drops the look of pasted links", () => {
    paste('<p><a href="https://e.test" class="fixed inset-0" target="_self" rel="opener">x</a></p>');
    const link = editor.view.dom.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://e.test");
    expect(link.className).toBe("");
    expect(link.getAttribute("target")).toBeNull();
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });
});
