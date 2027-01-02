import { expect, it } from "vitest";
import { applyTo, formatNote } from "./format";

const format = (text: string) => applyTo(text, formatNote(text));

it("sets the empty lines between the parts of a note", () => {
  expect(format("\n---\n")).toBe("---\n");
  expect(format("---\na: 1\n---\n# H\n\n\ntext\n## S\n### T\n> [!note] x\n> y\nmore\n```js\na\n```\nafter")).toBe(
    "---\na: 1\n---\n\n# H\ntext\n\n## S\n\n### T\n\n> [!note] x\n> y\nmore\n\n```js\na\n```\n\nafter\n",
  );
});

it("leaves code, formulas and tags alone", () => {
  for (const text of ["```sh\n# a\n\n\n# b\n```\n", "$$\n# x\n\n\ny\n$$\n", "- a\n    ```\n    # b\n\n\n    c\n    ```\n", "#tag\ntext\n", "a  \nb\n", "```\nopen\n\n\n# x\n", ""]) expect(format(text)).toBe(text);
});

it("needs only one run", () => {
  const once = format("a\n\n\n\nb\n# c\n\n> d\n\n> e\n\n\n");
  expect(once).toBe("a\n\nb\n\n# c\n\n> d\n\n> e\n");
  expect(formatNote(once).empty).toBe(true);
});

it("lines up tables and keeps text out of them", () => {
  expect(format("a\n|x|long|n|\n|-|:-:|--:|\n|1|`b`|2|\n|3|\ntext")).toBe("a\n\n| x   | long |   n |\n| --- | :--: | --: |\n| 1   | `b`  |   2 |\n| 3   |      |     |\n\ntext\n");
  expect(format("# H\n| a |\n| --- |\n")).toBe("# H\n| a   |\n| --- |\n");
  const cut = "| a | b |\n| --- | --- |\n| 1 | 2 | 3 |\n";
  expect(format(cut)).toBe(cut);
});

it("writes lists and headings the same way", () => {
  expect(format("##   H  \n*\ta\n+   b\n\t* c\n1.  d\ntext \n***\nmore")).toBe("## H\n- a\n+ b\n\t- c\n1. d\n\ntext\n\n***\n\nmore\n");
  expect(format("text\n---\n")).toBe("text\n\n---\n");
  expect(format("- \n")).toBe("- \n");
  expect(format("- a\n-> b\n   - c\n")).toBe("- a\n-> b\n   - c\n");
  expect(format("1. a\nb\n2. c\n")).toBe("1. a\nb\n2. c\n");
  expect(format("- a  \nb")).toBe("- a\n\nb\n");
});

it("puts embeds below each other", () => {
  expect(format("# R\n![[a.pdf]]![[b.pdf]] \n\n![[c.pdf]]\n \t\n")).toBe("# R\n![[a.pdf]]\n![[b.pdf]]\n![[c.pdf]]\n");
  expect(format("a ![[b.png]] c\n")).toBe("a ![[b.png]] c\n");
});

it("sets code and tables in a quote apart", () => {
  expect(format("> a\n> ```\n> * x  \n> ```\n> b\n")).toBe("> a\n>\n> ```\n> * x  \n> ```\n>\n> b\n");
  expect(format("> [!tip] T\n> |a|\n> |-|\n> |1|\n")).toBe("> [!tip] T\n> | a   |\n> | --- |\n> | 1   |\n");
});

it("leaves HTML and comments alone", () => {
  for (const text of ["<pre>\n# a\n\n\n\nb\n</pre>\n", "<!--\n# a\n\n\n\nb\n-->\n", "text\n\n%%\n# a\n\n\n\nb\n%%\n\nmore\n", "<div>\n# a\n</div>\n"]) expect(format(text)).toBe(text);
});

it("reads the front matter like the editor", () => {
  for (const text of ["--- \na: 1\nb:\n  - c\n---  \n\ntext\n", "\uFEFF---\na: 1\n---\n\ntext\n"]) expect(format(text)).toBe(text);
});
