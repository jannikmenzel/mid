import { getSchema, type JSONContent } from "@tiptap/core";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fromMd, toMd } from "./markdown";
import { schemaExtensions } from "./schema";

const schema = getSchema(schemaExtensions);
const RUNS = Number(import.meta.env.VITE_MARKDOWN_RUNS ?? 100);
const EMPHASIS = ["bold", "italic", "strike"];

function valid(doc: JSONContent): JSONContent {
  const node = schema.nodeFromJSON(doc);
  node.check();
  return doc;
}

const p = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", ...(content.length && { content }) });
const t = (text: string, ...marks: string[]): JSONContent => ({ type: "text", text, ...(marks.length && { marks: marks.map((type) => ({ type })) }) });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });

function inline(content: JSONContent[] = [], cell = false): string[] {
  const out = content.flatMap((node) => {
    const marks = (node.marks ?? []).map((m) => (m.type === "link" ? `link:${m.attrs?.href}:${m.attrs?.title ?? ""}` : m.type)).sort();
    if (node.type === "hardBreak") return [node.attrs?.soft ? "<soft>" : "<hard>"];
    if (node.type === "image") return [`<img ${node.attrs?.src} ${node.attrs?.alt ?? ""} ${node.attrs?.title ?? ""} ${node.attrs?.width ?? ""}>${marks}`];
    if (node.type === "tex") return [`<tex ${node.attrs?.source}>${marks}`];
    return [...node.text!].map((char) => (/\s/.test(char) && !marks.includes("code") ? char + marks.filter((m) => !EMPHASIS.includes(m)) : char + marks));
  });
  while (/^(<soft>|<hard>|[ \t](link:.*)?)$/.test(out[out.length - 1] ?? "")) out.pop();
  while (cell && /^[ \t](link:.*)?$/.test(out[0] ?? "")) out.shift();
  return out.length === 1 && out[0] === "\u00a0" ? [] : out;
}

function shape(node: JSONContent): unknown {
  if (["paragraph", "heading", "detailsSummary"].includes(node.type!)) return [node.type, node.attrs?.level ?? null, inline(node.content).join("|")];
  if (node.type === "codeBlock" || node.type === "raw") return [node.type, node.attrs?.language ?? null, node.content?.[0]?.text ?? ""];
  if (node.type === "tableCell" || node.type === "tableHeader") return [node.type, node.attrs?.colwidth?.[0] ?? null, node.attrs?.total ?? "", inline(node.content![0].content, true).join("|")];
  if (node.type === "database") return [node.type, node.attrs?.block, node.attrs?.name];
  if (node.type === "texBlock") return [node.type, node.attrs?.source];
  const children = (node.content ?? []).map(shape);
  if (node.type === "doc") while (children.length > 1 && JSON.stringify(children[children.length - 1]) === '["paragraph",null,""]') children.pop();
  if (node.type === "table") return [node.type, Boolean(node.attrs?.full), Boolean(node.attrs?.foot), children];
  return [node.type, node.attrs?.share ?? node.attrs?.checked ?? node.attrs?.start ?? node.attrs?.kind ?? node.attrs?.open ?? null, children];
}

function survives(content: JSONContent) {
  const markdown = toMd(valid(content));
  const back = valid(fromMd(markdown));
  expect(shape(back), markdown).toEqual(shape(content));
  expect(toMd(back)).toBe(markdown);
}

describe("Markdown stays as it is", () => {
  const cases: Record<string, string> = {
    headings: "# One\n\n## Two\n\nText\n",
    marks: "A **bold**, *italic*, ~~old~~ and `code` word with a [link](https://example.com).\n",
    "page and file links": "[Project](midashi://page/abc) and ![Plan](midashi://file/def)\n",
    lists: "- a\n- b\n  - c\n    1. d\n    2. e\n",
    "ordered start": "3. c\n4. d\n",
    tasks: "- [ ] open\n- [x] done\n  - [ ] child\n",
    "soft and hard breaks": "one\ntwo\\\nthree\n",
    "marks over several lines": "[one\ntwo](https://a.de) and **three\\\nfour**\n",
    quote: "> a\n>\n> b\n",
    callout: "> [!warning]\n>\n> Careful\n>\n> - really\n",
    toggle: "<details>\n<summary>More &lt;here&gt;</summary>\n\nHidden\n\n- a\n\n</details>\n",
    "nested toggles": "<details open>\n<summary>A</summary>\n\n<details>\n<summary>B</summary>\n\nInner\n\n</details>\n\n</details>\n",
    code: "````md\n```js\nx\n```\n````\n",
    "code with meta": "```js title=a.js\nx\n```\n",
    table: "| Name | Count |\n| :- | -: |\n| a \\| b | 1<br>2 |\n",
    "table with widths": "> <!-- widths: 120 auto -->\n>\n> | a | b |\n> | - | - |\n> | c | d |\n\n<!-- widths: 80 -->\n\n| a |\n| - |\n",
    "table in full width": "<!-- widths: full -->\n\n| a |\n| - |\n\nb\n\n<!-- widths: full 80 auto -->\n\n| a | b |\n| - | - |\n",
    "table with totals": '<!-- widths: full 80 auto -->\n\n<!-- totals: ["","SUM([])/COUNTIF([a]; \\"\\u003e2\\")"] -->\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n<!-- totals: [""] -->\n\n| a |\n| - |\n',
    "sized pictures": "![Plan|320](midashi://file/a) ![](https://a.de/b.png) ![a|9](https://a.de/c.png)\n",
    "sized picture in a table": "| ![Plan\\|320](midashi://file/a) |\n| - |\n",
    math: "Let $x^2$ and **$\\frac{a}{b}$**.\n\n$$\n\\sum_{i=1}^n i\n\n= 2\n$$\n",
    "math with a dollar": "a $$ x = 5\\$ $$ b\n",
    columns: "<!-- columns: 60 40 -->\n\n# A\n\n- b\n\n<!-- column -->\n\n<!-- /columns -->\n\nend\n\n<!-- columns -->\n\na\n\n<!-- column -->\n\n<details>\n<summary>T</summary>\n\nb\n\n</details>\n\n<!-- column -->\n\n<!-- totals: [\"\"] -->\n\n| a |\n| - |\n\n<!-- /columns -->\n",
    rule: "a\n\n---\n\nb\n",
    contents: "[TOC]\n\n# One\n\n> [TOC]\n\n\\[TOC]\n",
    database: "a\n\n[Tasks \\[old\\]](midashi://database/a-1)\n\n[](midashi://database/b)\n",
    "blank lines": "a\n\n&nbsp;\n\nb\n",
  };
  it.each(Object.entries(cases))("%s", (_, markdown) => {
    const content = valid(fromMd(markdown));
    expect(JSON.stringify(content)).not.toContain('"raw"');
    expect(toMd(content)).toBe(markdown);
  });
});

describe("unknown Markdown is kept word for word", () => {
  const cases: Record<string, string> = {
    html: '<div class="x">\n  <b>y</b>\n</div>\n',
    "definition before html": "[b]: https://a.de\n\n<b>\nx\n",
    "inline html": "a <u>b</u> *c*\n",
    comment: "<!-- a\n\nb -->\n",
    footnote: "a[^1]\n\n[^1]: note\n",
    "list with a heading": "- # a\n-   b\n",
    "toggle without an end": "<details>\n<summary>A</summary>\n\nb\n",
    "table with too many cells": "| a |\n|-|\n| b | c |\n",
    "widths that do not fit": "<!-- widths: 120 80 -->\n\n| a |\n| - |\n",
    "widths without a table": "<!-- widths: 120 -->\n\na\n",
    "totals that do not fit": '<!-- totals: ["a","b"] -->\n\n| a |\n| - |\n',
    "totals that cannot be read": "<!-- totals: [1] -->\n\n| a |\n| - |\n",
    "columns without an end": "<!-- columns -->\n\na\n\n<!-- column -->\n\nb\n",
    "a single column": "<!-- columns -->\n\na\n\n<!-- /columns -->\n",
    "columns inside columns": "<!-- columns -->\n\n> <!-- columns -->\n>\n> a\n>\n> <!-- column -->\n>\n> b\n>\n> <!-- /columns -->\n\n<!-- column -->\n\nc\n\n<!-- /columns -->\n",
    "indented list": "   - a\n   - <u>x</u>\n",
    "front matter": "---\ntitle: x\ntags: [a]\n---\n\nbody\n",
    "toggle title with entities": "<details>\n<summary>Tom&quot;s &copy;</summary>\n\nb\n\n</details>\n",
    "toggle with unknown content": "<details>\n<summary>A</summary>\n\n<video>\n\n</details>\n",
  };
  it.each(Object.entries(cases))("%s", (_, markdown) => {
    const content = valid(fromMd(markdown));
    expect(JSON.stringify(content)).toContain('"raw"');
    expect(toMd(content)).toBe(markdown);
  });

  it("keeps the blocks around it editable", () => {
    expect(fromMd("a\n\n<div>x</div>\n\nb").content!.map((node) => node.type)).toEqual(["paragraph", "raw", "paragraph"]);
  });
});

describe("dollars", () => {
  it.each(["5 $ and 6 $", "$5 and $6", "costs 5$ or 6$ more", "export PATH=$HOME/bin:$PATH", "US$, CA$ and AU$", "a $ b", "$"])("%s stays text", (source) => {
    const back = fromMd(source);
    expect(JSON.stringify(back)).not.toMatch(/"tex(Block)?"/);
    expect(inline(back.content![0].content).join("")).toBe(source);
    survives(back);
  });
  it("keeps formulas that touch letters", () => {
    for (const source of ["x", "x^2"]) survives(doc(p(t("a"), { type: "tex", attrs: { source } }, t("b"))));
    expect(JSON.stringify(fromMd("H$_2$O"))).toContain('"tex"');
  });
  it("does not let an open formula swallow the page", () => {
    const source = "$$\nx\n\n# A\n";
    expect(fromMd(source).content![0].type).toBe("raw");
    expect(toMd(fromMd(source))).toBe(source);
  });
  it("keeps unknown blocks inside their column", () => {
    const source = "<!-- columns -->\n\n<div>x</div>\n\n<!-- column -->\n\nb\n\n<!-- /columns -->\n";
    expect(fromMd(source).content![0].type).toBe("columns");
    expect(toMd(fromMd(source))).toBe(source);
  });
  it("reads formulas on one line and typed dollars", () => {
    expect(fromMd("$$ x^2 $$").content).toEqual([{ type: "texBlock", attrs: { source: "x^2" } }]);
    survives(doc(p(t("$x$ and $$y$$"))));
    survives(doc(p({ type: "tex", attrs: { source: "x" } }, t("5 and"))));
    expect(toMd(doc(p({ type: "tex", attrs: { source: "x" } }, { type: "tex", attrs: { source: "y" } })))).toBe("$x y$\n");
    expect(toMd(doc({ type: "table", content: [{ type: "tableRow", content: [{ type: "tableHeader", content: [p({ type: "tex", attrs: { source: "|x| \\| y" } })] }] }] }))).toBe("| $\\|x\\| \\Vert  y$ |\n| - |\n");
    expect(JSON.stringify(fromMd("| $\\|x\\|$ |\n| - |\n"))).toContain('"|x|"');
  });
});

describe("reading", () => {
  it("resolves reference links", () => {
    expect(fromMd("[a][x]\n\n[x]: https://example.com").content![0].content![0].marks![0].attrs!.href).toBe("https://example.com");
  });
  it("reads callouts of other apps", () => {
    expect(shape(fromMd("> [!NOTE]\n> a"))).toEqual(shape(doc({ type: "callout", attrs: { kind: "note" }, content: [p(t("a"))] })));
  });
  it("splits lists that mix tasks and points", () => {
    expect(fromMd("- a\n- [ ] b").content!.map((node) => node.type)).toEqual(["bulletList", "taskList"]);
  });
  it("ignores a byte order mark", () => {
    expect(toMd(fromMd("\uFEFF<div>x</div>\n"))).toBe("<div>x</div>\n");
  });
  it("keeps what follows an open code block", () => {
    expect(toMd(fromMd("- ```js\n\n1. ```js\n"))).toBe("- ```js\n\n1. ```js\n");
  });
  it("keeps mail addresses stable", () => {
    const saved = toMd(fromMd("a@b.de__a__a"));
    expect(toMd(fromMd(saved))).toBe(saved);
  });
  it("keeps an indented unknown block after a list out of it", () => {
    const source = "- a\n\n | b |\n|-|\n| c | d |\n";
    expect(toMd(fromMd(source))).toBe(source);
  });
  it("sets a mark only once", () => {
    expect(toMd(valid(fromMd("**a **b** c**")))).toBe("**a b c**\n");
  });
  it.each([
    ["quotes", ">".repeat(5000) + " a"],
    ["lists", "- ".repeat(1500) + "a"],
    ["stars", "*".repeat(8000) + "a" + "*".repeat(8000)],
    ["toggles", "<details>\n<summary>a</summary>\n\n".repeat(300) + "x\n\n" + "</details>\n\n".repeat(300).trimEnd()],
    ["cells", "|a".repeat(800) + "|\n" + "|-".repeat(800) + "|\n" + "|b|\n".repeat(799) + "|b|"],
  ])("keeps pages it cannot take apart: %s", (_, markdown) => {
    const content = valid(fromMd(markdown));
    expect(content.content!.map((block) => block.type)).toEqual(["raw"]);
    expect(toMd(content)).toBe(`${markdown}\n`);
  }, 20_000);
  it("gives an empty page one paragraph", () => {
    expect(fromMd("")).toEqual(doc(p()));
    expect(toMd(doc(p()))).toBe("");
  });
});

describe("writing", () => {
  it("moves spaces out of bold text", () => {
    expect(toMd(doc(p(t("a "), t("b ", "bold"), t("c"))))).toBe("a **b** c\n");
  });
  it("keeps the text of code that a table cell cannot hold", () => {
    const cell = (type: string, ...content: JSONContent[]) => ({ type, content: [p(...content)] });
    const row = (...content: JSONContent[]) => ({ type: "tableRow", content });
    const back = fromMd(toMd(doc({ type: "table", content: [row(cell("tableHeader", t("a"))), row(cell("tableCell", t("x\\|y", "code")))] })));
    expect(back.content![0].content![1].content![0].content).toEqual([p({ type: "text", text: "x\\|y" })]);
  });
  it("spreads merged cells over single ones", () => {
    const cell = (text: string, attrs = {}): JSONContent => ({ type: "tableCell", attrs, content: [p(t(text))] });
    const table = { type: "table", content: [[cell("H", { colspan: 2 })], [cell("a", { rowspan: 2 }), cell("b")], [cell("c")]].map((content) => ({ type: "tableRow", content })) };
    expect(toMd(doc(table))).toBe("| H | |\n| - | - |\n| a | b |\n| | c |\n");
  });
  it("stays fast with long runs of spaces and backslashes", () => {
    const spaces = " ".repeat(40_000);
    const start = performance.now();
    toMd(doc(p(t(`a${spaces}b`)), p(t(`a${spaces}b`, "bold")), p(t(`a${spaces}b`, "code")), p(t("\\".repeat(40_000)))));
    expect(performance.now() - start).toBeLessThan(1000);
  });
  it("escapes underscores inside marks", () => {
    survives(doc(p({ type: "text", text: "!", marks: [{ type: "bold" }, { type: "italic" }, { type: "strike" }] }, t("0_0!", "bold", "italic"))));
    survives(doc(p(t("@.A!", "bold", "italic"))));
  });
  it("keeps a link with breaks that looks like a definition", () => {
    const link = { type: "link", attrs: { href: "https://a.de", title: null } };
    const code: JSONContent = { type: "text", text: "]: b", marks: [{ type: "code" }, link] };
    for (const soft of [true, false]) survives(doc(p(code, { type: "hardBreak", attrs: { soft }, marks: [link] }, { type: "text", text: "x", marks: [link] }, t("a"))));
  });
  it("does not turn a sign before code into a mail link", () => {
    survives(doc(p(t("<+x"), t("@x>", "code"))));
    survives(doc(p(t("\\<+x"), t("@x>", "bold", "code"))));
  });
  it("drops invisible control characters", () => {
    const strike = { type: "tex", attrs: { source: "x" }, marks: [{ type: "strike" }] };
    expect(inline(fromMd(toMd(doc(p(t("a\u0001"), strike)))).content![0].content)).toEqual(["a", "<tex x>strike"]);
  });
  it("keeps special spaces in code", () => {
    survives(doc({ type: "codeBlock", attrs: { language: null }, content: [t("a\u00a0b")] }));
  });
});

const escapedPipe = (content: JSONContent[]) => /\\\|/.test(content.map((c) => (c.marks?.some((m) => m.type === "code") ? c.text : "\n")).join(""));

const word = fc.oneof(
  fc.string({ minLength: 1, maxLength: 6 }),
  fc.constantFrom("a", "b c", "ä", "👩‍💻", "x ", " y"),
  fc.constantFrom("#", "# a", "1. a", "1)", "- a", "+ a", "* a", "> a", "*", "_", "__a__", "**", "~", "~~", "`", "```", "~~~", "|", "| a |", "\\", "<", "<b>", "</details>", "<details>", "&amp;", "&", "[", "]", "[a](b)", "![", "[x] a", "[ ] ", "[!note]", "[^1]", "[a]: b", "---", "===", ":-", "http://a.de/b_c", "www.a.de", "a@b.de", "\u00a0", "\t", "    a", "!", "(", ")", ":", "$", "$$", "$x$", "$ ", "|320"),
);
const clean = (value: string) => value.replace(/[\r\n\u0000]/g, "") || "x";
const texts = fc.record({
  text: word.map(clean),
  marks: fc.oneof({ weight: 3, arbitrary: fc.constant([] as string[]) }, fc.subarray(["bold", "italic", "strike"]), fc.constant(["code"] as string[])) as fc.Arbitrary<string[]>,
  href: fc.option(fc.constantFrom("https://a.de", "midashi://page/a-1", "https://a.de/(b", "https://a.de/a b"), { nil: undefined, freq: 5 }),
}).map(({ text, marks, href }): JSONContent => ({
  type: "text",
  text,
  marks: [...marks.map((type) => ({ type })), ...(href ? [{ type: "link", attrs: { href, title: null } }] : [])],
}));
const breaks = fc.record({ soft: fc.boolean(), marks: fc.subarray(["bold", "italic", "strike"]), href: fc.option(fc.constantFrom("https://a.de", "midashi://page/a-1"), { nil: undefined }) }).map(({ soft, marks, href }): JSONContent => ({
  type: "hardBreak",
  attrs: { soft },
  marks: [...marks.map((type) => ({ type })), ...(href ? [{ type: "link", attrs: { href, title: null } }] : [])],
}));
const images = fc.record({ src: fc.constantFrom("midashi://file/a", "https://a.de/b.png"), alt: word.map(clean).filter((alt) => !/\|\d+$/.test(alt)), width: fc.option(fc.integer({ min: 40, max: 9999 })) }).map((attrs): JSONContent => ({ type: "image", attrs: { ...attrs, title: null } }));
const formulas = fc.record({ source: fc.constantFrom("x", "\\frac{a}{b}", "a_1 * b_2", "x < y", "\\text{5\\$}", "[a](b)", "`"), marks: fc.subarray(["bold", "italic", "strike"]) }).map(({ source, marks }): JSONContent => ({ type: "tex", attrs: { source }, marks: marks.map((type) => ({ type })) }));
const touching = (content: JSONContent[]) => content.some((part, i) => part.type === "tex" && content[i + 1]?.type === "tex");
const line = fc.array(fc.oneof({ weight: 6, arbitrary: texts }, images, formulas), { maxLength: 5 }).filter((content) => !touching(content));
const lines = fc.array(fc.oneof({ weight: 6, arbitrary: texts }, breaks, images, formulas), { maxLength: 6 }).filter((content) => !touching(content));
const node = (type: string, content: JSONContent[], attrs?: Record<string, unknown>): JSONContent => ({ type, ...(attrs && { attrs }), ...(content.length && { content }) });

const paragraphs = lines.map((content) => node("paragraph", content));
const code = fc.record({ language: fc.constantFrom(null, "js", "md x=1"), value: fc.array(word, { maxLength: 4 }).map((v) => v.join("\n").replace(/[\r\u0000]/g, "")) })
  .map(({ language, value }) => node("codeBlock", value ? [t(value)] : [], { language }));

const { blocks } = fc.letrec<{ blocks: JSONContent[]; block: JSONContent; list: JSONContent }>((tie) => ({
  blocks: fc.array(tie("block"), { minLength: 1, maxLength: 4 }) as fc.Arbitrary<JSONContent[]>,
  list: fc.record({
    type: fc.constantFrom("bulletList", "orderedList", "taskList"),
    start: fc.integer({ min: 0, max: 12 }),
    items: fc.array(fc.record({ first: paragraphs, checked: fc.boolean(), rest: fc.option(tie("blocks") as fc.Arbitrary<JSONContent[]>, { nil: [], freq: 3 }) }), { minLength: 1, maxLength: 3 }),
  }).map(({ type, start, items }) =>
    node(type, items.map(({ first, checked, rest }) => node(type === "taskList" ? "taskItem" : "listItem", [first, ...rest], type === "taskList" ? { checked } : undefined)), type === "orderedList" ? { start } : undefined),
  ),
  block: fc.oneof(
    { maxDepth: 3, depthSize: "small" },
    paragraphs,
    fc.record({ level: fc.integer({ min: 1, max: 6 }), content: line }).map(({ level, content }) => node("heading", content, { level })),
    code,
    fc.constant(node("horizontalRule", [])),
    fc.constant(node("contents", [])),
    fc.constantFrom("x", "a\n\nb", "", "$$", "\\frac{1}{2}\n# a").map((source) => node("texBlock", [], { source })),
    word.map((name): JSONContent => ({ type: "database", attrs: { block: "b-1", name: clean(name).replace(/\s+/g, " ").trim() } })),
    tie("list") as fc.Arbitrary<JSONContent>,
    (tie("blocks") as fc.Arbitrary<JSONContent[]>).map((content) => node("blockquote", content)),
    (tie("blocks") as fc.Arbitrary<JSONContent[]>).map((content) => node("callout", content, { kind: "tip" })),
    fc.record({ title: word.map(clean).map((v) => v.replace(/\s+/g, " ").trim() || "x"), body: tie("blocks") as fc.Arbitrary<JSONContent[]>, open: fc.boolean() })
      .map(({ title, body, open }) => node("details", [node("detailsSummary", [t(title)]), node("detailsContent", body)], { open })),
    fc.tuple(fc.integer({ min: 1, max: 3 }), fc.integer({ min: 1, max: 3 })).chain(([width, height]) =>
      fc.array(fc.array(lines.filter((content) => !escapedPipe(content)), { minLength: width, maxLength: width }), { minLength: height, maxLength: height }),
    ).chain((rows) =>
      fc.tuple(fc.array(fc.option(fc.integer({ min: 60, max: 900 })), { minLength: rows[0].length, maxLength: rows[0].length }), fc.boolean(), fc.boolean(), fc.array(fc.constantFrom("", "SUM([])", 'COUNTIF([a "b]; "->")', "[|]"), { minLength: rows[0].length, maxLength: rows[0].length })).map(([widths, full, foot, totals]) =>
        node("table", rows.map((cells, row) => node("tableRow", cells.map((content, column) => node(row ? "tableCell" : "tableHeader", [node("paragraph", content.map((c) => (c.type === "hardBreak" ? { ...c, attrs: { soft: false } } : c)))], { colwidth: widths[column] && [widths[column]], ...(!row && foot && { total: totals[column] }) })))), { full, foot }),
      ),
    ),
  ),
}));

const columns = fc.record({ parts: fc.array(blocks, { minLength: 2, maxLength: 4 }), sized: fc.boolean() }).map(({ parts, sized }) => node("columns", parts.map((content) => node("column", content, { share: sized ? 25 : null }))));

describe("a table of contents", () => {
  it("is a line with only [TOC], in any case", () => {
    expect(fromMd("[toc]\n").content).toEqual([{ type: "contents" }]);
    expect(fromMd("[TOC] a\n").content?.[0].type).toBe("paragraph");
    expect(fromMd("- [TOC]\n").content?.[0].type).toBe("bulletList");
  });
});

describe("anything written in the editor survives", () => {
  it("columns", async () => {
    await fc.assert(fc.property(columns, blocks, (content, after) => survives(doc(content, ...after))), { numRuns: RUNS });
  }, 120_000);
  it("single paragraphs", async () => {
    await fc.assert(fc.property(paragraphs, (content) => survives(doc(content))), { numRuns: RUNS });
  }, 120_000);
  it("whole pages", async () => {
    await fc.assert(fc.property(blocks, (content) => survives(doc(...content))), { numRuns: RUNS });
  }, 120_000);
});

const letters = (value: string) => {
  const counts = new Map<string, number>();
  for (const char of value.toLowerCase().match(/[a-z\u00e4]/g) ?? []) counts.set(char, (counts.get(char) ?? 0) + 1);
  return counts;
};
const pieces = fc.array(
  fc.oneof(
    { weight: 2, arbitrary: word },
    { weight: 2, arbitrary: fc.constantFrom("\n", "\n\n", "\n  ", "\n    ", "\n- ", "\n   - ", "\n1. ", "\n> ", "\n---\n", " ") },
    fc.constantFrom("| a |\n|-|\n| b | c |\n", "<details>\n<summary>q &quot; w</summary>\n\n", "\n</details>\n", "> [!TIP]\n", "---\nk: v\n---\n", "[e\nr](https://a.de)", "[a][b]", "\n[b]: https://a.de\n", "**a **b** c**", "```js x=y\n", "$$x$$", "$$\nx\n$$", "$x$", "<!-- columns -->\n\n", "\n<!-- column -->\n\n", "\n<!-- /columns -->\n\n", "[[w]]"),
  ),
  { maxLength: 12 },
).map((parts) => parts.join("").replace(/\u0000/g, ""));

describe("any Markdown from outside", () => {
  it("loses no letters and settles", async () => {
    await fc.assert(fc.property(pieces, (source) => {
      const first = toMd(valid(fromMd(source)));
      const saved = toMd(valid(fromMd(first)));
      const kept = letters(saved.replace(/&#x(\w+);/g, (_, code) => String.fromCodePoint(parseInt(code, 16))));
      letters(source.replace(/&\w+;|\]\[\w(?=\])|\]\((b|https:\/\/a\.de)\)/g, "")).forEach((count, char) => expect(kept.get(char) ?? 0, saved).toBeGreaterThanOrEqual(count));
      expect(toMd(valid(fromMd(saved)))).toBe(saved);
    }), { numRuns: RUNS });
  }, 120_000);
});
