import { GFM, parser } from "@lezer/markdown";
import { describe, expect, it } from "vitest";
import { notesSyntax } from "./syntax";

const notes = parser.configure([GFM, notesSyntax]);

function found(text: string, ...names: string[]): string[] {
  const out: string[] = [];
  notes.parse(text).iterate({ enter: (node) => void (names.includes(node.name) && out.push(`${node.name}: ${text.slice(node.from, node.to)}`)) });
  return out;
}

describe("the syntax of notes", () => {
  it("reads formulas and leaves prices alone", () => {
    expect(found("Costs $5 and $6. But $x^2$ and $\\$a$ and $$y$$ here", "InlineMath", "BlockMath")).toEqual(["InlineMath: $x^2$", "InlineMath: $\\$a$", "BlockMath: $$y$$"]);
    expect(found("$a_1 * b$ and $c * d_2$", "InlineMath", "Emphasis")).toEqual(["InlineMath: $a_1 * b$", "InlineMath: $c * d_2$"]);
    expect(found("`$x$`", "InlineMath")).toEqual([]);
  });

  it("reads formulas over several lines, in text, lists and quotes", () => {
    expect(found("$$\na\n\nb\n$$\nafter", "BlockMath", "Paragraph")).toEqual(["BlockMath: $$\na\n\nb\n$$", "Paragraph: after"]);
    expect(found("Text:\n$$\na\n$$\nafter", "BlockMath", "Paragraph")).toEqual(["Paragraph: Text:", "BlockMath: $$\na\n$$", "Paragraph: after"]);
    expect(found("> $$\n> a\n> $$\n> b", "BlockMath", "Paragraph")).toEqual(["BlockMath: $$\n> a\n> $$", "Paragraph: b"]);
    expect(found("- x\n  $$\n  a\n  $$\n- y", "BlockMath", "ListItem")).toHaveLength(3);
    expect(found("so $$a\n= b$$ it is", "BlockMath")).toEqual(["BlockMath: $$a\n= b$$"]);
  });

  it("reads links, embeds, tags, highlights and comments", () => {
    expect(found("See [[A b#c|d]] ![[e.pdf]] #uni/math a#b #12 ==hot *x*== %%no%% [[", "WikiLink", "Embed", "Tag", "Highlight", "Aside")).toEqual([
      "WikiLink: [[A b#c|d]]",
      "Embed: ![[e.pdf]]",
      "Tag: #uni/math",
      "Highlight: ==hot *x*==",
      "Aside: %%no%%",
    ]);
    expect(found("# Title\n#tag", "ATXHeading1", "Tag")).toEqual(["ATXHeading1: # Title", "Tag: #tag"]);
    expect(found("PUSH #-1, PUSH #i, #_x and #go", "Tag")).toEqual(["Tag: #go"]);
  });

  it("reads front matter only at the start", () => {
    expect(found("---\ntags: a\n---\ntext", "FrontMatter", "Paragraph")).toEqual(["FrontMatter: ---\ntags: a\n---", "Paragraph: text"]);
    expect(found("a\n\n---\ntags: a\n---", "FrontMatter")).toEqual([]);
  });

  it("reads front matter with any names and never takes the note for it", () => {
    for (const head of ["---\nÜbung: a\n---", "---\n\"a b\": 1\n\nc.d: 2\n---", "\uFEFF---\na: 1\n---"]) expect(found(`${head}\ntext`, "FrontMatter", "Paragraph")).toEqual([`FrontMatter: ${head}`, "Paragraph: text"]);
    expect(found("---\nNote: a\n\ntext\n\n# H", "FrontMatter", "Paragraph", "ATXHeading1")).toEqual(["FrontMatter: ---\nNote: a", "Paragraph: text", "ATXHeading1: # H"]);
  });
});
