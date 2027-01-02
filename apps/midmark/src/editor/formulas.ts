import { hasNextSnippetField, insertCompletionText, pickedCompletion, snippet, type Completion, type CompletionResult } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { EditorState, Facet, Prec, type Extension } from "@codemirror/state";
import { EditorView, keymap, type KeyBinding } from "@codemirror/view";
import { BLOCKS, COMMANDS, readShortcuts, type Shortcut } from "./shortcuts";

export interface FormulaHelp {
  on: boolean;
  shortcuts: readonly Shortcut[];
}

export const USUAL_HELP: FormulaHelp = { on: true, shortcuts: readShortcuts("") };
export const formulaHelp = Facet.define<() => FormulaHelp, () => FormulaHelp>({ combine: (values) => values[0] ?? (() => USUAL_HELP) });

interface Formula {
  before: string;
  after: string;
  inline: boolean;
  end: number | null;
}

type Node = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;

export function inCode(state: EditorState, pos: number, names = /Code/): boolean {
  for (let node: Node | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) if (names.test(node.name)) return true;
  return false;
}

function mathAt(state: EditorState, pos: number): Formula | null {
  if (!state.facet(formulaHelp)().on) return null;
  for (let node: Node | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (node.name !== "InlineMath" && node.name !== "BlockMath") continue;
    const size = node.name === "InlineMath" ? 1 : 2;
    const source = state.sliceDoc(node.from, node.to);
    const closed = source.length >= 2 * size && source.endsWith("$".repeat(size));
    const to = closed ? node.to - size : node.to;
    if (pos < node.from + size || pos > to) return null;
    return { before: state.sliceDoc(node.from + size, pos), after: state.sliceDoc(pos, to), inline: size === 1 || !source.includes("\n"), end: closed ? node.to : null };
  }
  return null;
}

const OPEN: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

const escaped = (text: string, at: number) => /\\*$/.exec(text.slice(0, at))![0].length % 2 === 1;

function openingOf(text: string, close: number): number {
  const waiting: string[] = [];
  for (let at = close; at >= 0; at--) {
    const char = text[at];
    if (escaped(text, at)) continue;
    if (OPEN[char]) waiting.push(OPEN[char]);
    else if (char === waiting[waiting.length - 1]) {
      waiting.pop();
      if (!waiting.length) return at;
    } else if ("([{".includes(char)) return -1;
  }
  return -1;
}

function openBrace(text: string): number {
  let depth = 0;
  for (let at = text.length - 1; at >= 0; at--) {
    if (escaped(text, at)) continue;
    if (text[at] === "}") depth++;
    else if (text[at] === "{" && !depth--) return at;
  }
  return -1;
}

function closeBrace(text: string): number {
  let depth = 0;
  for (let at = 0; at < text.length; at++) {
    if (text[at] === "\\") at++;
    else if (text[at] === "{") depth++;
    else if (text[at] === "}" && !depth--) return at;
  }
  return -1;
}

function termStart(text: string, end: number): number {
  let at = end;
  while (at > 0) {
    const char = text[at - 1];
    if (char === "\\") {
      if (escaped(text, at - 1) || !/[a-zA-Z]/.test(text[at] ?? "")) return at;
      at--;
    } else if (/[\p{L}\d.'!^_]/u.test(char)) at--;
    else if (OPEN[char] && !escaped(text, at - 1)) {
      const open = openingOf(text, at - 1);
      if (open < 0) return at;
      at = open;
    } else return at;
  }
  return at;
}

const bare = (term: string) => (term.startsWith("(") && openingOf(term, term.length - 1) === 0 ? term.slice(1, -1).trim() : term);

interface Offer {
  size: number;
  text: string;
  key?: string;
  fields?: boolean;
  block?: string;
}

const nameOf = (text: string) => /^\\[a-zA-Z]+/.exec(text)![0];

function matching(typed: string, size: number, after: string): Offer[] {
  const filled = /^[{[]/.test(after);
  const texts = [...new Set(COMMANDS.map((text) => (filled ? nameOf(text) : text)))].filter((text) => text.startsWith(typed));
  return [...texts.filter((text) => nameOf(text) === typed), ...texts.filter((text) => nameOf(text) !== typed)].map((text) => ({ size, text, fields: true }));
}

const blockOffers = (typed: string, size: number): Offer[] => BLOCKS.filter((block) => `\\begin{${block}}`.startsWith(typed)).map((block) => ({ size, text: `\\begin{${block}}`, block }));

function commandOffers(before: string, after: string): Offer[] | null {
  const found = /\\(?:begin\{[a-zA-Z]*\*?|[a-zA-Z]+)$/.exec(before);
  if (!found || escaped(before, found.index)) return null;
  const typed = found[0];
  const offers = matching(typed, typed.length, after);
  return offers.some(({ text }) => text === typed) ? [] : [...offers, ...blockOffers(typed, typed.length)];
}

function wordOffers(before: string, after: string): { exact: Offer[]; longer: Offer[] } {
  const word = /[a-zA-Z]{2,}$/.exec(before)?.[0] ?? "";
  if (!word) return { exact: [], longer: [] };
  const all = [...matching(`\\${word}`, word.length, after), ...(word.length > 2 ? blockOffers(`\\begin{${word}`, word.length) : [])];
  const exact = ({ text, block }: Offer) => (block ?? nameOf(text).slice(1)) === word;
  return { exact: all.filter(exact), longer: all.filter((offer) => !exact(offer)) };
}

const WORDS = /\\(?:text\w*|mathrm|operatorname|tag|color|begin|end)$/;
const SCRIPT = /([_^])(-?[a-zA-Z0-9]{2,}|-[a-zA-Z0-9])$/;
const LIMITS = /\\(?:sum|prod|coprod|bigcup|bigcap|bigoplus)(?:\\limits)?_([a-zA-Z]\w*=-?\w+)$/;
const TALL = /\\(?:[dt]?frac|binom|sum|prod|i+nt|oint|big(?:cup|cap))(?![a-zA-Z])/;

export function offersFor(before: string, after: string, shortcuts: readonly Shortcut[]): Offer[] {
  const commands = commandOffers(before, after);
  if (commands) return commands;
  const brace = openBrace(before);
  if (/^[\p{L}\d]/u.test(after) || (brace >= 0 && WORDS.test(before.slice(0, brace)))) return [];
  const offers: Offer[] = [];
  for (const { key, text } of shortcuts) {
    const at = before.length - key.length;
    if (before.endsWith(key) && !(/^\p{L}/u.test(key) && (/\p{L}/u.test(before[at - 1] ?? "") || escaped(before, at)))) offers.push({ size: key.length, text, key, fields: true });
  }
  offers.sort((a, b) => b.size - a.size);
  const { exact, longer } = wordOffers(before, after);
  const sure = (longer[0]?.size ?? 0) > 2;
  offers.push(...exact, ...(sure ? longer : []));
  const script = LIMITS.exec(before)?.[1] ?? SCRIPT.exec(before)?.[2];
  if (script) offers.push({ size: script.length, text: `{${script}}` });
  const start = termStart(before, before.length);
  const lower = before.slice(start);
  if (lower && !/[\^_.]$/.test(lower) && before[start - 1] === "/") {
    const top = termStart(before, start - 1);
    const upper = before.slice(top, start - 1);
    if (upper && before[top - 1] !== "/") offers.push({ size: before.length - top, text: `\\frac{${bare(upper)}}{${bare(lower)}}` });
  }
  const close = before[before.length - 1];
  if ((close === ")" || close === "]") && !before.endsWith(`\\right${close}`)) {
    const open = openingOf(before, before.length - 1);
    if (open >= 0 && TALL.test(before.slice(open)) && !/\\(?:left|[bB]igg?l?)$/.test(before.slice(0, open)))
      offers.push({ size: before.length - open, text: `\\left${before.slice(open, -1)}\\right${close}` });
  }
  if (!sure) offers.push(...longer);
  return offers.filter(({ text }, at) => offers.findIndex((other) => other.text === text) === at);
}

const FIELD = "${}";
const templateOf = (text: string) =>
  `${text.replace(/\\([{}])/g, "\\\\$1").replace(/([{[])(?=[}\]])/g, `$1${FIELD}`)}${FIELD}`;

const prefixOf = (line: string) => /^[\s>]*/.exec(line)![0];

function blockText(name: string, inline: boolean, prefix: string): { text: string; at: number } {
  const start = `\\begin{${name}}${inline ? " " : `\n${prefix}`}`;
  return { text: `${start}${inline ? " " : `\n${prefix}`}\\end{${name}}`, at: start.length };
}

const completionOf = ({ size, text, key, fields, block }: Offer, inline: boolean): Completion => ({
  label: text,
  detail: key,
  apply: (view, completion, _, to) => {
    const { state } = view;
    const from = to - size;
    if (block) {
      const end = state.sliceDoc(to, to + 1) === "}" ? to + 1 : to;
      const made = blockText(block, inline, prefixOf(state.doc.lineAt(to).text));
      view.dispatch({ changes: { from, to: end, insert: made.text }, selection: { anchor: from + made.at }, scrollIntoView: true, annotations: pickedCompletion.of(completion), userEvent: "input.complete" });
    } else if (fields && /\{\}|\[\]/.test(text)) snippet(templateOf(text))(view, completion, from, to);
    else view.dispatch({ ...insertCompletionText(state, text, from, to), annotations: pickedCompletion.of(completion) });
  },
});

export function suggestFormula(state: EditorState, pos: number): CompletionResult | null | undefined {
  const math = mathAt(state, pos);
  if (!math) return undefined;
  const offers = offersFor(math.before, math.after, state.facet(formulaHelp)().shortcuts);
  if (!offers.length) return null;
  return { from: pos - offers[0].size, options: offers.map((offer) => completionOf(offer, math.inline)), filter: false };
}

interface Block {
  name: string;
  row: string;
  rest: string;
  exit: number;
}

function blockAt({ before, after }: Formula): Block | null {
  const open: { name: string; end: number }[] = [];
  for (const found of before.matchAll(/\\(begin|end)\{([a-zA-Z]+\*?)\}/g)) {
    if (found[1] === "end") open.pop();
    else open.push({ name: found[2], end: found.index + found[0].length });
  }
  const last = open.pop();
  if (!last || !/matrix|cases|align|gather|split|array/.test(last.name)) return null;
  let depth = 0;
  for (const found of after.matchAll(/\\(begin|end)\{([a-zA-Z]+\*?)\}/g)) {
    if (found[1] === "begin") depth++;
    else if (!depth--) return { name: last.name, row: before.slice(last.end).split("\\\\").pop()!, rest: after.slice(0, found.index), exit: found.index + found[0].length };
  }
  return null;
}

const blank = (text: string) => !/[^\s>]/.test(text);
const here = (view: EditorView) => view.state.selection.main;
const alone = (view: EditorView) => view.state.selection.ranges.length === 1 && !view.state.readOnly;

const put = (view: EditorView, from: number, to: number, insert: string, at = insert.length) => {
  view.dispatch({ changes: { from, to, insert: view.state.toText(insert) }, selection: { anchor: from + at }, scrollIntoView: true, userEvent: "input" });
  return true;
};
const jump = (view: EditorView, anchor: number) => {
  view.dispatch({ selection: { anchor }, scrollIntoView: true, userEvent: "select" });
  return true;
};

function nextRow(view: EditorView): boolean {
  if (!alone(view)) return false;
  const { from, to } = here(view);
  const math = mathAt(view.state, from);
  const block = math && blockAt(math);
  if (!block) return openDollars(view);
  if (math.inline) return put(view, from, to, blank(block.row) ? "" : `${/\s$/.test(block.row) ? "" : " "}\\\\ `);
  const prefix = prefixOf(view.state.doc.lineAt(from).text);
  return put(view, from, to, `${blank(block.row) ? "" : /\s$/.test(block.row) ? "\\\\" : " \\\\"}\n${prefix}`);
}

function plainRow(view: EditorView): boolean {
  if (!alone(view)) return false;
  const { from, to } = here(view);
  const math = mathAt(view.state, from);
  if (!math || math.inline || !blockAt(math)) return false;
  return put(view, from, to, `\n${prefixOf(view.state.doc.lineAt(from).text)}`);
}

function openDollars(view: EditorView): boolean {
  const { from, empty } = here(view);
  if (!empty || !view.state.facet(formulaHelp)().on) return false;
  const line = view.state.doc.lineAt(from);
  const prefix = prefixOf(line.text);
  if (line.text !== `${prefix}$$$$` || from !== line.to - 2) return false;
  return put(view, from, from, `\n${prefix}\n${prefix}`, 1 + prefix.length);
}

function nextField(view: EditorView): boolean {
  const { head: pos, empty } = here(view);
  if (!empty || !alone(view) || hasNextSnippetField(view.state)) return false;
  const math = mathAt(view.state, pos);
  if (!math) return false;
  const block = blockAt(math);
  const row = block ? block.row : math.before.split("\n").pop()!;
  if (openBrace(row) >= 0) {
    const close = closeBrace(math.after);
    if (close < 0) return false;
    const more = /^(?:\{|\[[^\]]*\]\{)(?=\})/.exec(math.after.slice(close + 1));
    return jump(view, pos + close + 1 + (more?.[0].length ?? 0));
  }
  if (block && /matrix|cases|array/.test(block.name)) {
    const gap = /(?:^|\s)& $/.test(row) && (/[^\s>] & $/.test(row) ? 3 : 2);
    if (gap && blank(block.rest)) {
      view.dispatch({ changes: { from: pos - gap, to: pos }, selection: { anchor: pos - gap + block.exit }, scrollIntoView: true, userEvent: "delete" });
      return true;
    }
    return put(view, pos, pos, /\s$/.test(row) ? "& " : " & ");
  }
  if (block) return blank(block.rest) && jump(view, pos + block.exit);
  return math.end !== null && (math.inline || blank(math.after)) && jump(view, math.end);
}

const keys: KeyBinding[] = [
  { key: "Enter", run: nextRow, shift: plainRow },
  { key: "Tab", run: nextField },
];

const dollars = EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  if (text !== "$" || from !== to || state.readOnly || !state.facet(formulaHelp)().on) return false;
  const before = state.sliceDoc(Math.max(0, from - 2), from);
  const after = state.sliceDoc(from, from + 2);
  if (before === "$$" && after === "$$") return jump(view, from + 2);
  if (!before.endsWith("$") || before.length > 1 && /[$\\]/.test(before[0]) || !after.startsWith("$") || after === "$$" || inCode(state, from, /Code|FrontMatter/)) return false;
  return put(view, from, from, "$$", 1);
});

const brackets = EditorState.languageData.of((state, pos) => (mathAt(state, pos) ? [{ closeBrackets: { brackets: ["(", "[", "{", "$"], before: ")]}:;>$\\" } }] : []));

export const formulas = (help: () => FormulaHelp): Extension => [formulaHelp.of(help), Prec.highest([keymap.of(keys), dollars]), Prec.high(brackets)];
