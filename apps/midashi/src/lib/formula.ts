import { parseNumber } from "./labels";
import { locale, t } from "./text";

export type Cell = number | string | boolean | null | string[];
export type Columns = ReadonlyMap<string, Cell[]>;
type Result = { list: false; value: Cell } | { list: true; values: Cell[] };
type Run = { rows: number; lenient: boolean };
type Node = (run: Run) => Result;
type Token = { kind: "number" | "text" | "column" | "name" | "sign" | "end"; text: string; value?: number };

export class FormulaError extends Error {}
const fail = (message: string): never => {
  throw new FormulaError(message);
};

const one = (value: Cell): Result => ({ list: false, value });
const many = (values: Cell[]): Result => ({ list: true, values });
const at = (result: Result, row: number): Cell => (result.list ? (result.values[row] ?? null) : result.value);
const listed = (result: Result): Cell[] => (result.list ? result.values : [result.value]);
const isBlank = (value: Cell) => value === null || value === "" || value === false || (Array.isArray(value) && !value.length);

const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;
const DAY = 86_400_000;
const isDate = (value: Cell): value is string => typeof value === "string" && DATE.test(value);
const dayOf = (value: string) => Date.parse(`${value.slice(0, 10)}T00:00:00Z`) / DAY;
const shifted = (value: string, days: number) => {
  const date = new Date((dayOf(value) + Math.trunc(days)) * DAY);
  return Number.isNaN(date.getTime()) ? fail(t("This is no number")) : date.toISOString().slice(0, 10) + value.slice(10);
};

const NUMBER = /^(?:ca\.?|[A-Z]{3}(?=[\s\d])|[^\p{L}\d.,-])*\s*(-?\s?\d[\d.,'\s]*)([^\d]*)$/u;

export function readNumber(text: string): { value: number; unit: string } | null {
  if (text.length > 60) return null;
  const match = NUMBER.exec(text.trim().replace(/\u2212/g, "-"));
  if (!match) return null;
  const digits = match[1].trim().replace(/'/g, "");
  const value = parseNumber(digits.replace(/[.,]$/, ""));
  return value === null ? null : { value, unit: match[2].trim() };
}

export function numberOf(value: Cell): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value !== "string" || isDate(value)) return null;
  return readNumber(value)?.value ?? null;
}

const numbers = (result: Result) => listed(result).flatMap((value) => numberOf(value) ?? []);
const finite = (value: number) => (Number.isFinite(value) ? value : fail(t("The result is too large or not defined")));
const fold = (value: string) => value.trim().toLocaleLowerCase();

function compare(a: Cell, b: Cell): number | null {
  if (isDate(a) && isDate(b)) return a.length === b.length ? a.localeCompare(b) : a.slice(0, 10).localeCompare(b.slice(0, 10));
  const [left, right] = [numberOf(a), numberOf(b)];
  if (left !== null && right !== null) return left - right;
  return typeof a === "string" && typeof b === "string" ? fold(a).localeCompare(fold(b)) : null;
}

function same(a: Cell, b: Cell): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    const [left, right] = [a, b].map((value) => (Array.isArray(value) ? value : [value]).filter((part) => !isBlank(part)));
    return left.length && right.length ? right.some((part) => left.some((other) => same(other, part))) : left.length === right.length;
  }
  if (typeof a === "boolean" || typeof b === "boolean") return Boolean(numberOf(a)) === Boolean(numberOf(b));
  if (isBlank(a) || isBlank(b)) return isBlank(a) && isBlank(b);
  if (typeof a === "string" && typeof b === "string" && !isDate(a)) return fold(a) === fold(b);
  return compare(a, b) === 0;
}

function test(sign: string, a: Cell, b: Cell): boolean {
  if (sign === "=") return same(a, b);
  if (sign === "<>") return !same(a, b);
  const order = isBlank(a) || isBlank(b) ? null : compare(a, b);
  return order !== null && (sign === "<" ? order < 0 : sign === ">" ? order > 0 : sign === "<=" ? order <= 0 : order >= 0);
}

function reckon(sign: string, a: Cell, b: Cell, run: Run): Cell {
  if (isDate(a) && isDate(b) && sign === "-") return dayOf(a) - dayOf(b);
  const [left, right] = [numberOf(a), numberOf(b)];
  if (isDate(a) && right !== null && "+-".includes(sign)) return shifted(a, sign === "+" ? right : -right);
  if (left === null || right === null) return null;
  if (sign === "+") return finite(left + right);
  if (sign === "-") return finite(left - right);
  if (sign === "*") return finite(left * right);
  if (sign === "^") return finite(left ** right);
  if (right) return finite(left / right);
  return run.lenient ? null : fail(t("Division by zero"));
}

function each(parts: Result[], run: Run, work: (values: Cell[]) => Cell): Result {
  if (!parts.some((part) => part.list)) return one(work(parts.map((part) => at(part, 0))));
  return many(Array.from({ length: run.rows }, (_, row) => work(parts.map((part) => at(part, row)))));
}

const total = (list: number[]) => finite(list.reduce((sum, value) => sum + value, 0));
const mean = (list: number[]) => (list.length ? total(list) / list.length : null);
const extreme = (parts: Result[], way: 1 | -1): Cell => {
  const cells = parts.flatMap(listed);
  const dates = cells.filter(isDate);
  const list = dates.length ? dates : cells.flatMap((value) => numberOf(value) ?? []);
  return list.reduce<Cell>((best, value) => (best === null || (compare(value, best) ?? 0) * way > 0 ? value : best), null);
};

const SIGNS = /^(<>|!=|<=|>=|<|>|=)\s*(.*)$/s;

function chosen(parts: Result[], run: Run): { hits: boolean[]; rest: Result } {
  const [range, wish, values] = parts;
  const cells = Array.from({ length: run.rows }, (_, row) => at(range, row));
  const direct = cells.length > 0 && cells.every((value) => typeof value === "boolean") && (!wish || wish.list);
  if (direct) return { hits: cells.map(Boolean), rest: wish ?? range };
  if (!wish) return { hits: cells.map((value) => !isBlank(value)), rest: range };
  const hits = cells.map((value, row) => {
    const wanted = at(wish, row);
    const match = typeof wanted === "string" ? SIGNS.exec(wanted) : null;
    if (!match) return same(value, wanted);
    return test(match[1] === "!=" ? "<>" : match[1], value, match[2]);
  });
  return { hits, rest: values ?? range };
}

const picked = (parts: Result[], run: Run) => {
  const { hits, rest } = chosen(parts, run);
  return hits.flatMap((hit, row) => (hit ? (numberOf(at(rest, row)) ?? []) : []));
};

function rounded(value: number, digits: number, way: (value: number) => number): number {
  const places = Math.max(-12, Math.min(12, Math.trunc(digits)));
  const scale = 10 ** places;
  return finite(way(Number((value * scale).toPrecision(14))) / scale);
}

const scalar =
  (work: (...values: number[]) => number) =>
  (parts: Result[], run: Run): Result =>
    each(parts, run, (values) => {
      const list = values.map(numberOf);
      return list.some((value) => value === null) ? null : finite(work(...(list as number[])));
    });
const reduce =
  (work: (list: number[], parts: Result[], run: Run) => Cell) =>
  (parts: Result[], run: Run): Result =>
    one(work(parts.flatMap(numbers), parts, run));

type Function = { names: string[]; args: [min: number, max: number]; run: (parts: Result[], run: Run) => Result };
const round = (way: (value: number) => number) => scalar((value, digits = 0) => rounded(value, digits, way));
const away = (value: number) => Math.sign(value) * Math.round(Math.abs(value));

const FUNCTIONS: Function[] = [
  { names: ["SUM", "SUMME"], args: [1, 20], run: reduce(total) },
  { names: ["AVG", "MITTELWERT", "AVERAGE", "DURCHSCHNITT"], args: [1, 20], run: reduce(mean) },
  {
    names: ["WAVG", "GEWICHTET"],
    args: [2, 2],
    run: ([values, weights], run) => {
      const pairs = Array.from({ length: run.rows }, (_, row) => [numberOf(at(values, row)), numberOf(at(weights, row))]).filter((pair): pair is [number, number] => pair[0] !== null && pair[1] !== null);
      const weight = total(pairs.map(([, by]) => by));
      return one(weight ? finite(total(pairs.map(([value, by]) => value * by)) / weight) : null);
    },
  },
  {
    names: ["MEDIAN"],
    args: [1, 20],
    run: reduce((list) => {
      const sorted = [...list].sort((a, b) => a - b);
      return sorted.length ? (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2 : null;
    }),
  },
  { names: ["MIN"], args: [1, 20], run: (parts) => one(extreme(parts, -1)) },
  { names: ["MAX"], args: [1, 20], run: (parts) => one(extreme(parts, 1)) },
  {
    names: ["RANGE", "SPANNE"],
    args: [1, 20],
    run: (parts, run) => {
      const [low, high] = [extreme(parts, -1), extreme(parts, 1)];
      return one(low === null ? null : reckon("-", high, low, run));
    },
  },
  { names: ["COUNT", "ANZAHL"], args: [1, 20], run: (parts) => one(parts.flatMap(listed).filter((value) => !isBlank(value)).length) },
  { names: ["UNIQUE", "VERSCHIEDENE"], args: [1, 1], run: ([part]) => one(new Set(listed(part).flatMap((value) => (isBlank(value) ? [] : Array.isArray(value) ? value.map(fold) : [typeof value === "string" ? fold(value) : value]))).size) },
  { names: ["ROWS", "ZEILEN"], args: [0, 0], run: (_, run) => one(run.rows) },
  { names: ["SUMIF", "SUMMEWENN"], args: [2, 3], run: (parts, run) => one(total(picked(parts, run))) },
  { names: ["AVGIF", "MITTELWERTWENN"], args: [2, 3], run: (parts, run) => one(mean(picked(parts, run))) },
  { names: ["COUNTIF", "ZÄHLENWENN", "ZAEHLENWENN"], args: [1, 2], run: (parts, run) => one(chosen(parts, run).hits.filter(Boolean).length) },
  { names: ["IF", "WENN"], args: [2, 3], run: (parts, run) => each(parts, run, ([when, yes, no = null]) => (isBlank(when) || when === 0 ? no : yes)) },
  { names: ["AND", "UND"], args: [1, 20], run: (parts, run) => each(parts, run, (values) => values.every((value) => !isBlank(value) && value !== 0)) },
  { names: ["OR", "ODER"], args: [1, 20], run: (parts, run) => each(parts, run, (values) => values.some((value) => !isBlank(value) && value !== 0)) },
  { names: ["NOT", "NICHT"], args: [1, 1], run: (parts, run) => each(parts, run, ([value]) => isBlank(value) || value === 0) },
  { names: ["ROUND", "RUNDEN"], args: [1, 2], run: round(away) },
  { names: ["CEIL", "AUFRUNDEN"], args: [1, 2], run: round(Math.ceil) },
  { names: ["FLOOR", "ABRUNDEN"], args: [1, 2], run: round(Math.floor) },
  { names: ["ABS"], args: [1, 1], run: scalar(Math.abs) },
  { names: ["SQRT", "WURZEL"], args: [1, 1], run: scalar(Math.sqrt) },
  { names: ["MOD", "REST"], args: [2, 2], run: scalar((a, b) => a - b * Math.floor(a / b)) },
  {
    names: ["STDEV", "STABW"],
    args: [1, 20],
    run: reduce((list) => {
      const middle = mean(list);
      return middle === null || list.length < 2 ? null : Math.sqrt(total(list.map((value) => (value - middle) ** 2)) / (list.length - 1));
    }),
  },
  { names: ["TODAY", "HEUTE"], args: [0, 0], run: () => one(new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10)) },
];

const BY_NAME = new Map(FUNCTIONS.flatMap((entry) => entry.names.map((name) => [name, entry] as const)));

const MAX_LENGTH = 1000;
const MAX_DEPTH = 60;

const known = (text: string, from: number, names: string[]) =>
  names.reduce<string | null>((best, name) => (text[from + name.length] === "]" && fold(text.slice(from, from + name.length)) === fold(name) && name.length > (best?.length ?? -1) ? name : best), null);

function tokens(text: string, names: string[]): Token[] {
  if (text.length > MAX_LENGTH) fail(t("The formula is too long"));
  const found: Token[] = [];
  let i = 0;
  const take = (kind: Token["kind"], length: number, more: Partial<Token> = {}) => {
    found.push({ kind, text: text.slice(i, i + length), ...more });
    i += length;
  };
  while (i < text.length) {
    const rest = text.slice(i);
    const space = /^\s+/.exec(rest);
    if (space) {
      i += space[0].length;
      continue;
    }
    if (rest[0] === "[") {
      const name = known(text, i + 1, names);
      if (name === null) fail(t("There is no column {name}", { name: /^\[[^\]]*\]?/.exec(rest)![0] }));
      take("column", name!.length + 2, { text: name! });
      continue;
    }
    const quoted = /^"([^"]*)"/.exec(rest);
    if (quoted) {
      take("text", quoted[0].length, { text: quoted[1] });
      continue;
    }
    const number = /^\d+(?:\.\d+)?/.exec(rest);
    if (number) {
      take("number", number[0].length, { value: Number(number[0]) });
      continue;
    }
    const name = /^\p{L}[\p{L}\d_]*/u.exec(rest);
    if (name) {
      take("name", name[0].length);
      continue;
    }
    const sign = /^(<>|!=|<=|>=|[-+*/^%=<>();,\u00d7\u00f7\u2212])/.exec(rest);
    if (!sign) fail(t("{sign} does not belong here", { sign: rest[0] }));
    const plain: Record<string, string> = { "!=": "<>", ",": ";", "\u00d7": "*", "\u00f7": "/", "\u2212": "-" };
    take("sign", sign![0].length, { text: plain[sign![0]] ?? sign![0] });
  }
  return [...found, { kind: "end", text: "" }];
}

const LEVELS = [["=", "<>", "<", ">", "<=", ">="], ["+", "-"], ["*", "/"]];

function parse(text: string, columns: Columns): Node {
  const list = tokens(text.trim().replace(/^=/, ""), [...columns.keys()]);
  let i = 0;
  let depth = 0;
  const is = (sign: string) => list[i].kind === "sign" && list[i].text === sign;
  const unexpected = () => (list[i].kind === "end" ? fail(t("The formula is not finished")) : fail(t("{sign} does not belong here", { sign: list[i].text })));
  const skip = (sign: string) => (is(sign) ? void i++ : void unexpected());
  const deeper = (work: () => Node): Node => {
    if (++depth > MAX_DEPTH) fail(t("The formula is too long"));
    const node = work();
    depth--;
    return node;
  };
  const both = (sign: string, a: Node, b: Node): Node => {
    const compares = LEVELS[0].includes(sign);
    return (run) => each([a(run), b(run)], run, ([left, right]) => (compares ? test(sign, left, right) : reckon(sign, left, right, run)));
  };
  const level = (step: number): Node => {
    if (step === LEVELS.length) return unary();
    let node = level(step + 1);
    while (list[i].kind === "sign" && LEVELS[step].includes(list[i].text)) node = both(list[i++].text, node, level(step + 1));
    return node;
  };
  const unary = (): Node =>
    deeper(() => {
      if (is("+")) return i++, unary();
      if (!is("-")) return power();
      i++;
      const node = unary();
      return (run) => each([node(run)], run, ([value]) => reckon("-", 0, value, run));
    });
  const power = (): Node => {
    let node = atom();
    while (is("%")) {
      i++;
      const inner = node;
      node = (run) => each([inner(run)], run, ([value]) => reckon("/", value, 100, run));
    }
    return is("^") ? (i++, both("^", node, unary())) : node;
  };
  const atom = (): Node => {
    const token = list[i];
    if (token.kind === "number") return i++, () => one(token.value!);
    if (token.kind === "text") return i++, () => one(token.text);
    if (token.kind === "column") return i++, () => many(columns.get(token.text)!);
    if (is("(")) {
      i++;
      const node = deeper(() => level(0));
      skip(")");
      return node;
    }
    if (token.kind !== "name") unexpected();
    i++;
    const entry = BY_NAME.get(token.text.toLocaleUpperCase()) ?? fail(t("There is no function {name}", { name: token.text }));
    skip("(");
    const args: Node[] = [];
    if (!is(")")) {
      do args.push(deeper(() => level(0)));
      while (is(";") && ++i);
    }
    skip(")");
    if (args.length < entry.args[0] || args.length > entry.args[1]) fail(t("{name} needs other values", { name: token.text }));
    return (run) => entry.run(args.map((arg) => arg(run)), run);
  };
  const node = level(0);
  if (list[i].kind !== "end") unexpected();
  return node;
}

export function calculate(text: string, columns: Columns, rows: number, lenient = false): Cell {
  const result = parse(text, columns)({ rows, lenient });
  return result.list ? fail(t("Sum up the column first, for example with {name}", { name: t("SUM") })) : result.value;
}

const commas = () => (1.5).toLocaleString(locale()).includes(",");
const stored = (text: string) => (commas() ? text.replace(/(?<![\d,.])(\d+),(\d+)(?![\d,.])/g, "$1.$2") : text);
const readable = (text: string) => (commas() ? text.replace(/(\d)\.(\d)/g, "$1,$2") : text);

function swap(text: string, from: string[], to: (name: string) => string, write: (plain: string) => string): string {
  let out = "";
  let plain = "";
  const flush = () => {
    out += write(plain);
    plain = "";
  };
  for (let i = 0; i < text.length; ) {
    if (text[i] === '"') {
      const end = text.indexOf('"', i + 1);
      const next = end < 0 ? text.length : end + 1;
      flush();
      out += text.slice(i, next);
      i = next;
      continue;
    }
    const name = text[i] === "[" ? known(text, i + 1, from) : null;
    if (name === null) plain += text[i];
    else {
      flush();
      out += `[${to(name)}]`;
    }
    i += name === null ? 1 : name.length + 2;
  }
  flush();
  return out;
}

export interface TextPart {
  text: string;
  formula: boolean;
  open?: boolean;
}

function closing(text: string, from: number, names: string[]): number {
  for (let i = from; i < text.length; i++) {
    if (text[i] === "}") return i;
    if (text[i] === '"') {
      i = text.indexOf('"', i + 1);
      if (i < 0) return -1;
    } else if (text[i] === "[") i += (known(text, i + 1, names)?.length ?? -1) + 1;
  }
  return -1;
}

function split(text: string, names: string[]): TextPart[] {
  const found: TextPart[] = [];
  for (let i = 0; i < text.length; ) {
    const start = text.indexOf("{", i);
    if (start !== i) found.push({ text: text.slice(i, start < 0 ? undefined : start), formula: false });
    if (start < 0) break;
    const end = closing(text, start + 1, names);
    found.push({ text: text.slice(start + 1, end < 0 ? undefined : end), formula: true, open: end < 0 });
    i = end < 0 ? text.length : end + 1;
  }
  return found;
}

export const parts = (text: string, names: string[]): TextPart[] => split(text, names).map((part) => (part.open ? fail(t("The formula is not finished")) : part));

const swapParts = (text: string, names: string[], write: (formula: string) => string) =>
  split(text, names)
    .map((part) => (part.formula ? `{${write(part.text)}${part.open ? "" : "}"}` : part.text))
    .join("");

type Named = { id: string; name: string };
export const toIds = (text: string, fields: Named[]) => swap(text, fields.map((field) => field.name), (name) => fields.find((field) => field.name === name)!.id, stored);
export const toNames = (text: string, fields: Named[]) => swap(text, fields.map((field) => field.id), (id) => fields.find((field) => field.id === id)!.name, readable);

export const textToIds = (text: string, fields: Named[]) => swapParts(text, fields.map((field) => field.name), (formula) => toIds(formula, fields));
export const textToNames = (text: string, fields: Named[]) => swapParts(text, fields.map((field) => field.id), (formula) => toNames(formula, fields));

export const SIGNATURES = FUNCTIONS.map(({ names, args }) => ({ names, args }));

export interface FunctionInfo {
  name: string;
  values: string;
}

const VALUES: Record<string, string> = {
  WAVG: t("values; weights"),
  UNIQUE: t("column"),
  ROWS: "",
  TODAY: "",
  SUMIF: t("column; condition; values"),
  AVGIF: t("column; condition; values"),
  COUNTIF: t("column; condition"),
  IF: t("condition; then; else"),
  AND: t("condition; condition"),
  OR: t("condition; condition"),
  NOT: t("condition"),
  ROUND: t("number; digits"),
  CEIL: t("number; digits"),
  FLOOR: t("number; digits"),
  ABS: t("number"),
  SQRT: t("number"),
  MOD: t("number; divisor"),
};

export const functions = (): FunctionInfo[] => FUNCTIONS.map(({ names }) => ({ name: (locale().startsWith("de") && names[1]) || names[0], values: VALUES[names[0]] ?? t("column") }));

export function functionAt(text: string, caret: number): FunctionInfo | null {
  let open = 0;
  for (let i = caret - 1; i >= 0; i--) {
    if (text[i] === ")") open++;
    if (text[i] !== "(" || open-- > 0) continue;
    open = 0;
    const entry = BY_NAME.get((/[\p{L}\d_]+$/u.exec(text.slice(0, i))?.[0] ?? "").toLocaleUpperCase());
    if (entry) return functions()[FUNCTIONS.indexOf(entry)];
  }
  return null;
}

export interface Completion {
  id: string;
  label: string;
  values: string | null;
  text: string;
  from: number;
  to: number;
  caret: number;
}

const openBrace = (text: string) => {
  const start = text.lastIndexOf("{");
  return start > text.lastIndexOf("}") ? start + 1 : -1;
};

export function completionsAt(text: string, caret: number, fields: Named[], braces = false): Completion[] {
  const start = braces ? openBrace(text.slice(0, caret)) : 0;
  if (start < 0) return [];
  const before = text.slice(start, caret);
  if ((before.match(/"/g)?.length ?? 0) % 2) return [];
  const bracket = /\[([^[\]]*)$/.exec(before);
  const word = bracket ? bracket[1] : (/(?<![\p{L}\d_\]])\p{L}[\p{L}\d_]*$/u.exec(before)?.[0] ?? "");
  if (!bracket && !word) return [];
  const from = caret - (bracket?.[0] ?? word).length;
  const wanted = fold(word);
  const ranked = <T>(list: T[], names: (entry: T) => string[]) => {
    const starts = (entry: T) => names(entry).some((name) => fold(name).startsWith(wanted));
    return [...list.filter(starts), ...list.filter((entry) => !starts(entry) && fold(names(entry)[0]).includes(wanted))];
  };
  const columns = ranked(fields, (field) => [field.name]).map((field): Completion => {
    const written = `[${field.name}]`;
    return { id: `column ${field.id}`, label: field.name, values: null, text: written, from, to: caret + (bracket && text[caret] === "]" ? 1 : 0), caret: from + written.length };
  });
  if (bracket) return columns;
  const infos = functions();
  const calls = ranked(FUNCTIONS.map((entry, at) => ({ names: entry.names, info: infos[at] })), ({ names, info }) => [info.name, ...names]).map(({ info }): Completion => {
    const called = text[caret] === "(";
    return { id: `function ${info.name}`, label: info.name, values: info.values, text: info.name + (called ? "" : "()"), from, to: caret, caret: from + info.name.length + (info.values || called ? 1 : 2) };
  });
  const first = (entry: Completion) => (fold(entry.label).startsWith(wanted) ? 0 : 1);
  return [...columns, ...calls].sort((a, b) => first(a) - first(b));
}
