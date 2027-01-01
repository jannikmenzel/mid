import { HighlightStyle, LanguageDescription, LanguageSupport, StreamLanguage } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { simpleMode } from "@codemirror/legacy-modes/mode/simple-mode";
import { tags } from "@lezer/highlight";

export const colors = HighlightStyle.define([
  { tag: [tags.comment, tags.processingInstruction], color: "var(--muted)" },
  { tag: [tags.keyword, tags.tagName, tags.modifier, tags.operatorKeyword, tags.controlKeyword, tags.self], color: "var(--violet)" },
  { tag: [tags.string, tags.regexp, tags.special(tags.string), tags.inserted], color: "var(--pos)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.attributeName, tags.meta, tags.unit], color: "var(--warn)" },
  { tag: [tags.typeName, tags.className, tags.propertyName, tags.definition(tags.variableName), tags.function(tags.variableName), tags.standard(tags.variableName)], color: "var(--info)" },
  { tag: tags.deleted, color: "var(--neg)" },
]);

const text = { regex: /"(?:[^"\\]|\\.)*"?/, token: "string" };
const number = { regex: /[-+]?(?:0x[\da-f]+|0b[01]+|\d[\da-f]*h\b|\d+(?:\.\d+)?)/i, token: "number" };
const word = { regex: /[\w.]+/, token: null };

const operands = [
  { regex: /\/\*/, token: "comment", push: "comment" },
  { regex: /(?:;|\/\/|#(?![-\d])).*/, token: "comment" },
  text,
  { regex: /'(?:[^'\\]|\\.)*'/, token: "string" },
  { regex: /%\w+/, token: "typeName" },
  { regex: /[$#]-?(?:0x[\da-f]+|\d+)\b/i, token: "number" },
  { regex: /\$[a-z]\w*/i, token: "typeName" },
  { regex: /(?:[re]?(?:[abcd]x|[sd]i|[sb]p|ip)|[abcd][hl]|r\d{1,2}[dwb]?|[xyz]mm\d+|[cdefgs]s|[xw]\d{1,2}|zero|ra|gp|tp|fp|lr|pc|f?[ast]\d{1,2})\b/i, token: "typeName" },
  number,
];

const assembler = simpleMode({
  start: [
    { regex: /\s*[\w.$@]+:/, token: "def", sol: true },
    { regex: /\s*\.?[a-z][\w.]*/i, token: "keyword", sol: true },
    ...operands,
    word,
  ],
  comment: [
    { regex: /.*?\*\//, token: "comment", pop: true },
    { regex: /.*/, token: "comment" },
  ],
});

const tikz = simpleMode({
  start: [
    { regex: /%.*/, token: "comment" },
    { regex: /\\(?:begin|end)(?=\s*\{)/, token: "keyword" },
    { regex: /\\(?:[a-z@]+|.)/i, token: "keyword" },
    { regex: /\$(?:[^$\\]|\\.)*\$/, token: "string" },
    { regex: /[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:(?:cm|mm|pt|em|ex|in)\b)?/, token: "number" },
    { regex: /(?:node|at|to|and|cycle|edge|child|controls|grid|circle|rectangle|ellipse|arc|plot|coordinate|foreach|in)\b/, token: "typeName" },
    { regex: /[a-z][\w ]*(?==)/i, token: "attributeName" },
    { regex: /[a-z]\w*/i, token: null },
  ],
});

const makefile = simpleMode({
  start: [
    { regex: /#.*/, token: "comment" },
    { regex: /(?:-?include|ifeq|ifneq|ifdef|ifndef|else|endif|define|endef|export|override)\b/, token: "keyword", sol: true },
    { regex: /[\w.-]+(?=\s*(?:[:+?]?=))/, token: "propertyName", sol: true },
    { regex: /[^\s:=#$][^:=#$]*(?=:)/, token: "def", sol: true },
    { regex: /\$(?:\([^)]*\)|\{[^}]*\}|.)/, token: "atom" },
    text,
    { regex: /'[^']*'/, token: "string" },
    word,
  ],
});

const graphql = simpleMode({
  start: [
    { regex: /#.*/, token: "comment" },
    { regex: /"""/, token: "string", next: "block" },
    text,
    { regex: /(?:query|mutation|subscription|fragment|on|type|input|enum|interface|union|scalar|schema|extend|directive|implements)\b/, token: "keyword" },
    { regex: /(?:true|false|null)\b/, token: "atom" },
    { regex: /[$@]\w+/, token: "atom" },
    { regex: /[A-Z]\w*/, token: "typeName" },
    { regex: /\w+(?=\s*[:(])/, token: "propertyName" },
    number,
    word,
  ],
  block: [
    { regex: /.*?"""/, token: "string", next: "start" },
    { regex: /.*/, token: "string" },
  ],
});

const own = (name: string, alias: string[], mode: Parameters<typeof StreamLanguage.define>[0]) => LanguageDescription.of({ name, alias, support: new LanguageSupport(StreamLanguage.define(mode)) });

const all = [
  own("Assembler", ["asm", "assembly", "nasm", "x86asm", "armasm", "riscv", "mips", "s"], assembler),
  own("TikZ", ["tikz"], tikz),
  own("Makefile", ["make", "mk"], makefile),
  own("GraphQL", ["gql"], graphql),
  ...languages,
];

const PLAIN = new Set(["text", "txt", "plain", "plaintext", "none"]);
const ALIASES: Record<string, string> = {
  console: "shell", fish: "shell", docker: "dockerfile", golang: "go", jsonc: "json", postgres: "postgresql", plpgsql: "postgresql", tsql: "ms sql", sqlite3: "sqlite",
  svg: "xml", svelte: "html", conf: "ini", cfg: "ini", env: "ini", proto: "protobuf", matlab: "octave", patch: "diff", objectivec: "objective-c",
};

export function languageOf(info: string): LanguageDescription | null {
  const name = info.toLowerCase().match(/^[{.]*([^\s{},:]+)/)?.[1] ?? "";
  if (!name || PLAIN.has(name)) return null;
  const known = ALIASES[name] ?? name;
  return LanguageDescription.matchLanguageName(all, known, false) ?? LanguageDescription.matchFilename(all, `code.${known}`);
}
