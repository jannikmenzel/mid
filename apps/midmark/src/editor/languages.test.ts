import { highlightTree } from "@lezer/highlight";
import { describe, expect, it } from "vitest";
import { colors, languageOf } from "./languages";

async function piecesOf(name: string, code: string) {
  const support = await languageOf(name)!.load();
  const pieces: Record<string, string> = {};
  highlightTree(support.language.parser.parse(code), colors, (from, to, style) => (pieces[code.slice(from, to).trim()] = style));
  return pieces;
}

const SAMPLES: Record<string, string> = {
  asm: "mov eax, 1", bash: "echo hi", c: "int x = 1;", "c++": "int x = 1;", cpp: "int x = 1;", cs: "int x = 1;", css: "a { color: red }", diff: "- a\n+ b", docker: "FROM node", go: "func a() {}", graphql: "query { a }",
  haskell: "let a = 1", hs: "let a = 1", html: "<a>b</a>", ini: "[a]\nb=1", java: "int x = 1;", js: "const a = 1", json: '{ "a": 1 }', jsx: "const a = 1", kotlin: "val a = 1", kt: "val a = 1", latex: "\\frac{a}{b}", lua: "local a = 1",
  makefile: "all: a", matlab: "x = 1", ocaml: "let a = 1", perl: "my $a = 1;", php: "<?php echo 1;", postgres: "select 1", powershell: "if ($a) { 1 }", ps1: "if ($a) { 1 }", py: "def a(): pass", PYTHON: "def a(): pass", r: "x <- 1", rb: "def a; end",
  rs: "fn a() {}", rust: "fn a() {}", scala: "val a = 1", scss: "$a: 1px;", sh: "echo hi", sml: "val a = 1", SQL: "select 1", sql: "select 1", swift: "let a = 1", tex: "\\frac{a}{b}", tikz: "\\draw (0,0);", toml: "a = 1", ts: "const a = 1", tsx: "const a = 1",
  vhdl: "signal a : bit;", xml: "<a>b</a>", yaml: "a: 1", yml: "a: 1", zsh: "echo hi", "{python}": "def a(): pass", "rust,ignore": "fn a() {}",
};

describe("languages", () => {
  it.each(Object.entries(SAMPLES))("colors %s", async (name, code) => {
    expect(Object.keys(await piecesOf(name, code))).not.toEqual([]);
  });

  it("leaves unknown languages alone", () => {
    for (const name of ["", "text", "blur", "mermaid"]) expect(languageOf(name)).toBeNull();
  });

  it("knows the parts of assembler in every flavor", async () => {
    const pieces = await piecesOf("asm", "main:\n    movl $5, %eax # five\n    addi x5, x6, -1\n    lw $t0, 4($sp)\n    mov eax, [ebx+4] ; load\n    jmp main");
    const [label, command, register, number, comment] = ["main:", "movl", "%eax", "$5", "# five"].map((part) => pieces[part]);
    expect(new Set([command, register, number, comment]).size).toBe(4);
    expect(pieces).toMatchObject({ "main:": label, addi: command, lw: command, jmp: command, x5: register, $t0: register, $sp: register, ebx: register, "-1": number, "; load": comment });
    expect(pieces.main).toBeUndefined();
  });
});
