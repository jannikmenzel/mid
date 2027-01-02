import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { type EditorState, type Range, StateEffect, StateField, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, type WidgetType } from "@codemirror/view";
import { t } from "@mid/ui";
import { decodeTarget, isNote, readTarget } from "../lib/places";
import { proseOf } from "../lib/prose";
import { boxesAt } from "./boxes";
import { partOf } from "./exercise";
import { decodeEntity, SAFE } from "./inline";
import { focusField, noteContext, noteMode } from "./context";
import { TableWidget } from "./tableWidget";
import { CheckWidget, DiagramWidget, FileWidget, MissingWidget, NoteWidget, TexWidget, TextWidget } from "./widgets";

const DIAGRAMS = new Set(["mermaid", "tikz"]);
const STYLES: Record<string, string> = { StrongEmphasis: "strong", Emphasis: "em", Strikethrough: "strike", Highlight: "highlight", InlineCode: "code-inline" };
const HTML_TAG = /^<(\/?)([a-z]+)[^>]*>$/i;
const INNER = new Set(["EmphasisMark", "StrikethroughMark", "HighlightMark", "CodeMark"]);
const CALLOUT = /^\s*\[!([\w-]+)\][+-]?[ \t]*/;
const TONES: Record<string, string> = {
  tip: "pos", hint: "pos", success: "pos", check: "pos", done: "pos",
  important: "info", info: "info", todo: "info", abstract: "info", summary: "info", tldr: "info",
  warning: "warn", attention: "warn", question: "warn", help: "warn", faq: "warn",
  caution: "neg", danger: "neg", error: "neg", bug: "neg", failure: "neg", fail: "neg", missing: "neg",
  example: "violet",
  exercise: "exercise",
};

export const toneOf = (kind: string) => TONES[kind.toLowerCase()] ?? "muted";

const hide = Decoration.replace({});
const afterMark = Decoration.widget({ widget: new TextWidget("", "list-start"), side: -1 });

function closingTag(state: EditorState, start: SyntaxNode): { from: number; to: number; tag: string } | null {
  const read = (node: SyntaxNode) => HTML_TAG.exec(state.doc.sliceString(node.from, node.to));
  const [, closing, name] = read(start) ?? [];
  const tag = name?.toLowerCase();
  if (!tag || closing || !SAFE.has(tag)) return null;
  let depth = 1;
  for (let node = start.nextSibling; node; node = node.nextSibling) {
    const other = node.name === "HTMLTag" ? read(node) : null;
    if (other?.[2].toLowerCase() !== tag) continue;
    depth += other[1] ? -1 : 1;
    if (!depth) return { from: node.from, to: node.to, tag };
  }
  return null;
}

interface LineLook {
  classes: Set<string>;
  style: string;
  lang?: string | null;
}

export function decorate(state: EditorState): DecorationSet {
  const mode = state.facet(noteMode);
  if (mode === "source") return Decoration.none;
  const context = state.facet(noteContext);
  const { doc } = state;
  const ranges: Range<Decoration>[] = [];
  const lines = new Map<number, LineLook>();
  const indents = new Map<number, { depth: number; from: number; to: number; code: number }>();
  const fences = new Map<number, number>();
  const asked = new Set<string>();
  const paired = new Set<number>();
  let exerciseEnd = -1;
  let exerciseLevel = 6;
  let headingLevel = 6;
  const watching = mode === "live" && state.field(focusField);
  const active = (from: number, to: number) => watching && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  const look = (at: number) => {
    let line = lines.get(at);
    if (!line) lines.set(at, (line = { classes: new Set(), style: "" }));
    return line;
  };
  const each = (from: number, to: number, run: (from: number, to: number, first: boolean, last: boolean) => void) => {
    const end = doc.lineAt(to).number;
    const start = doc.lineAt(from).number;
    for (let n = start; n <= end; n++) {
      const line = doc.line(n);
      run(line.from, line.to, n === start, n === end);
    }
  };
  const conceal = (from: number, to: number) => void (to > from && ranges.push(hide.range(from, to)));
  const swap = (from: number, to: number, widget: WidgetType, block = false) => {
    if (!block && lines.get(doc.lineAt(to).from)?.classes.has("is-last")) look(doc.lineAt(from).from).classes.add("is-last");
    ranges.push(Decoration.replace({ widget, block }).range(from, to));
  };
  const below = (to: number, widget: WidgetType) => {
    const line = doc.lineAt(to);
    const quoted = /^\s*>/.test(line.text);
    const next = !quoted && line.to < doc.length;
    ranges.push(Decoration.widget({ widget, block: !quoted, side: next ? -1 : 1 }).range(next ? line.to + 1 : line.to));
  };
  const style = (from: number, to: number, name: string, attributes?: Record<string, string>) => void (to > from && ranges.push(Decoration.mark({ class: name, attributes }).range(from, to)));
  const alone = (from: number, to: number) => {
    const first = doc.lineAt(from);
    const last = doc.lineAt(to);
    return !doc.sliceString(first.from, from).trim() && !doc.sliceString(to, last.to).trim();
  };
  const block = (from: number, to: number, widget: WidgetType) => {
    const first = doc.lineAt(from);
    const last = doc.lineAt(to);
    if (active(first.from, last.to)) below(last.to, widget);
    else if (!alone(from, to)) swap(from, to, widget);
    else swap(first.from, last.to, widget, true);
  };
  const file = (from: number, to: number, widget: WidgetType) => {
    const line = doc.lineAt(from);
    if (to > line.to || !alone(from, to)) {
      if (active(from, to)) below(to, widget);
      else swap(from, to, widget);
      return;
    }
    if (!active(line.from, line.to)) {
      conceal(from, to);
      look(line.from).classes.add("is-folded");
    }
    below(to, widget);
  };
  const embed = (from: number, to: number, name: string, heading: string | null, label: string | null) => {
    const path = context.places.resolve(context.path, name);
    if (!path) return active(from, to) ? undefined : swap(from, to, new MissingWidget(name));
    if (isNote(path)) return file(from, to, new NoteWidget(path, heading));
    const width = Number(/^(\d{2,4})(?:x\d+)?$/.exec(label ?? "")?.[1]) || null;
    return file(from, to, new FileWidget(path, Number(/page=(\d+)/.exec(heading ?? "")?.[1]) || 1, width));
  };

  const marker = (from: number, to: number, task: boolean) => {
    const line = doc.lineAt(to);
    const gap = /^[ \t]*/.exec(doc.sliceString(to, line.to))![0];
    const empty = to + gap.length === line.to;
    const end = to + (empty || gap.length > 4 ? Math.min(1, gap.length) : gap.length);
    if (task && !active(from, to)) conceal(from, end);
    else style(from, end, /\d/.test(doc.sliceString(from, to)) || active(from, to) ? "list-number" : "list-dot");
    if (!task && gap !== " " && end > to && !empty && !active(from, end)) to - from > 2 ? swap(to, end, new TextWidget(" ", "")) : conceal(to, end);
    if (empty) ranges.push(afterMark.range(end));
  };

  syntaxTree(state).iterate({
    enter: (ref) => {
      const { name, from, to } = ref;
      const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
      if (heading) {
        if (ref.node.parent?.name === "Document") {
          headingLevel = Number(heading[1]);
          if (headingLevel <= exerciseLevel) asked.clear();
        }
        each(from, to, (at) => look(at).classes.add(`h${heading[1]}`));
        return;
      }
      if (name === "HeaderMark") {
        const line = doc.lineAt(from);
        if (active(line.from, line.to)) style(from, to, "syntax");
        else if (ref.node.parent!.from === from) conceal(from, Math.min(line.to, to + (/^\s+/.exec(doc.sliceString(to, line.to))?.[0].length ?? 0)));
        else if (ref.node.parent!.name.startsWith("Setext")) {
          conceal(from, to);
          look(line.from).classes.add("is-folded");
        } else conceal(from - (/\s+$/.exec(doc.sliceString(line.from, from))?.[0].length ?? 0), to);
        return;
      }
      if (STYLES[name]) return style(from, to, STYLES[name]);
      if (INNER.has(name) && ref.node.parent && STYLES[ref.node.parent.name]) {
        const outer = ref.node.parent;
        if (active(outer.from, outer.to)) style(from, to, "syntax");
        else conceal(from, to);
        return;
      }
      switch (name) {
        case "FrontMatter":
          if (mode === "read") swap(from, doc.lineAt(to).to, new TextWidget("", ""), true);
          else each(from, to, (at) => look(at).classes.add("front"));
          return false;
        case "InlineMath":
          if (active(from, to)) style(from, to, "source");
          else swap(from, to, new TexWidget(doc.sliceString(from + 1, to - 1), false));
          return false;
        case "BlockMath": {
          const source = doc
            .sliceString(from, to)
            .replace(/^\$+|\$+\s*$/g, "")
            .replace(/^[ \t]*>[ \t]?/gm, "");
          const widget = new TexWidget(source, true);
          const whole = alone(from, to);
          if (whole ? !active(doc.lineAt(from).from, doc.lineAt(to).to) : !active(from, to)) {
            if (whole) block(from, to, widget);
            else swap(from, to, widget);
            return false;
          }
          each(from, to, (at, end, isFirst) => {
            const lead = isFirst ? 0 : (/^[ \t]*(?:>[ \t]?)+/.exec(doc.sliceString(at, end))?.[0].length ?? 0);
            style(Math.max(at + lead, from), Math.min(end, to), "source");
          });
          below(to, widget);
          return;
        }
        case "WikiLink": {
          const inner = doc.sliceString(from + 2, to - 2);
          const link = readTarget(inner);
          const missing = link.name && !context.places.resolve(context.path, link.name);
          const attributes = { "data-note": link.name, "data-heading": link.heading ?? "" };
          if (active(from, to)) style(from, to, "note-link is-open", attributes);
          else {
            const shown = link.label ? inner.length - link.label.length - (inner.length - inner.trimEnd().length) : 0;
            conceal(from, from + 2 + shown);
            style(from + 2 + shown, to - 2, missing ? "note-link is-missing" : "note-link", attributes);
            conceal(to - 2, to);
          }
          return false;
        }
        case "Embed": {
          const link = readTarget(doc.sliceString(from + 3, to - 2));
          embed(from, to, link.name, link.heading, link.label);
          return false;
        }
        case "Image": {
          const url = ref.node.getChild("URL");
          const address = url ? doc.sliceString(url.from, url.to) : "";
          if (/^[a-z][\w+.-]*:/i.test(address)) {
            style(from, to, "note-link", { "data-url": address });
            return false;
          }
          const label = /\|(\d{2,4})\]/.exec(doc.sliceString(from, to))?.[1] ?? null;
          if (address) embed(from, to, decodeTarget(address), /#(.*)$/.exec(address)?.[1] ?? null, label);
          return false;
        }
        case "Link": {
          const url = ref.node.getChild("URL");
          const marks = ref.node.getChildren("LinkMark");
          if (!url || marks.length < 2) return;
          const address = doc.sliceString(url.from, url.to).replace(/^<|>$/g, "");
          const web = /^[a-z][\w+.-]*:/i.test(address);
          const attributes: Record<string, string> = web ? { "data-url": address } : { "data-note": decodeTarget(address), "data-heading": /#(.*)$/.exec(address)?.[1] ?? "" };
          const open = active(from, to) || marks[1].from === marks[0].to;
          style(from, to, open ? "note-link is-open" : "note-link", attributes);
          if (!open) {
            conceal(marks[0].from, marks[0].to);
            conceal(marks[1].from, to);
          }
          return;
        }
        case "URL":
          if (ref.node.parent?.name !== "Link" && ref.node.parent?.name !== "Image") style(from, to, "note-link", { "data-url": doc.sliceString(from, to).replace(/^(?![a-z][\w+.-]*:)/i, (_, __, all: string) => (all.includes("@") ? "mailto:" : "https://")) });
          return;
        case "Tag":
          style(from, to, "note-tag", { "data-tag": doc.sliceString(from + 1, to) });
          return false;
        case "Aside":
          if (mode === "read") conceal(from, to);
          else style(from, to, "syntax");
          return false;
        case "HTMLTag": {
          if (paired.has(from)) return false;
          const end = closingTag(state, ref.node);
          if (end) {
            paired.add(end.from);
            const open = active(from, end.to);
            for (const tag of [{ from, to }, end]) {
              if (open) style(tag.from, tag.to, "syntax");
              else conceal(tag.from, tag.to);
            }
            if (end.from > to) ranges.push(Decoration.mark({ tagName: end.tag }).range(to, end.from));
          } else if (/^<br\s*\/?>$/i.test(doc.sliceString(from, to)) && !active(from, to)) swap(from, to, new TextWidget("\n", "line-end"));
          else style(from, to, "syntax");
          return false;
        }
        case "Entity":
          if (!active(from, to)) swap(from, to, new TextWidget(decodeEntity(doc.sliceString(from, to)), ""));
          return false;
        case "LinkMark": {
          const outer = ref.node.parent!;
          if (outer.name === "Autolink" && !active(outer.from, outer.to)) conceal(from, to);
          return;
        }
        case "Paragraph": {
          let around = ref.node.parent;
          while (around?.name === "Blockquote") around = around.parent;
          const inExercise = from < exerciseEnd;
          if (inExercise || ref.node.parent?.name !== "Blockquote")
            each(from, to, (at, end) => {
              const part = partOf(doc.sliceString(at, end));
              if (!part || (!inExercise && (part.from || !asked.has(part.letter)))) return;
              asked.add(inExercise ? part.letter : String.fromCharCode(part.letter.charCodeAt(0) + 1));
              look(at).classes.add("part");
              style(at + part.from, at + part.to, "part-mark");
            });
          if (around?.name === "Document")
            each(from, to, (at, end) => {
              const prose = proseOf(doc.sliceString(at, end).replace(/^(?:[ \t]*>)+/, ""));
              if (!prose) return;
              look(at).classes.add("prose-line");
              look(at).lang = prose.lang;
            });
          let level = 1;
          for (let node = ref.node.parent; node; node = node.parent) if (node.name === "ListItem") level++;
          each(from, to, (at, end, isFirst) => {
            const found = isFirst ? null : /^((?:[ \t]*>)* ?)([ \t]+)([-*+]|\d+[.)])[ \t]+\S/.exec(doc.sliceString(at, end));
            if (!found) return;
            const start = at + found[1].length + found[2].length;
            const columns = found[2].replace(/\t/g, "    ").length;
            indents.set(at, { depth: Math.max(level, Math.floor(columns / 4) + 1), from: found[1].length, to: start - at, code: 0 });
            marker(start, start + found[3].length, false);
          });
          return;
        }
        case "HTMLBlock":
        case "CommentBlock":
          each(from, to, (at) => look(at).classes.add("front"));
          return false;
        case "HorizontalRule":
          if (!active(from, to)) {
            conceal(from, to);
            look(doc.lineAt(from).from).classes.add("rule");
          }
          return false;
        case "Escape":
          if (!active(from, to)) conceal(from, from + 1);
          return false;
        case "Blockquote": {
          const first = doc.lineAt(from);
          const callout = CALLOUT.exec(doc.sliceString(from, first.to).replace(/^>[ \t]?/, ""));
          const outer = ref.node.parent?.name === "Blockquote";
          const exercise = callout?.[1].toLowerCase() === "exercise";
          if (exercise && !outer) {
            exerciseEnd = to;
            if (!asked.size) asked.add("a");
            exerciseLevel = headingLevel;
          }
          each(from, to, (at, _, isFirst, isLast) => {
            const { classes } = look(at);
            if (outer) return void classes.add("quote-deep");
            classes.add(callout ? "callout" : "quote");
            if (callout) classes.add(`tone-${toneOf(callout[1])}`);
            if (isFirst) classes.add("is-first");
            if (isLast) classes.add("is-last");
          });
          if (callout) {
            look(first.from).classes.add("callout-title");
            const start = from + (/^>[ \t]?/.exec(doc.sliceString(from, first.to))?.[0].length ?? 0);
            if (!active(first.from, first.to)) {
              const end = start + callout[0].length;
              const kind = exercise ? t("Exercise") : callout[1].charAt(0).toUpperCase() + callout[1].slice(1).toLowerCase();
              if (end >= first.to) swap(start, end, new TextWidget(kind, "callout-kind"));
              else conceal(start, end);
            }
          }
          return;
        }
        case "QuoteMark": {
          const line = doc.lineAt(from);
          if (active(line.from, line.to)) style(from, to, "syntax");
          else conceal(from, Math.min(line.to, to + (doc.sliceString(to, to + 1) === " " ? 1 : 0)));
          return;
        }
        case "ListItem": {
          const mark = ref.node.getChild("ListMark");
          if (!mark) return;
          let depth = 1;
          for (let node = ref.node.parent; node; node = node.parent) if (node.name === "ListItem") depth++;
          const lead = mark.from - doc.lineAt(mark.from).from;
          const width = mark.to - mark.from + 1;
          each(from, to, (at, end, isFirst) => {
            const text = doc.sliceString(at, end);
            const gap = /^(?:[ \t]*>)*[ \t]*/.exec(text)![0];
            const after = gap.lastIndexOf(">") + 1;
            const quoted = after ? Math.min(gap.length, after + 1) : 0;
            const bare = gap.length === text.length;
            if (!isFirst && !bare && gap.length <= quoted) return;
            const limit = gap.includes("\t") ? gap.length : Math.min(gap.length, lead + width);
            indents.set(at, { depth: isFirst ? depth : depth + 0.001, from: quoted, to: isFirst ? lead : bare ? limit : gap.length, code: limit });
          });
          return;
        }
        case "ListMark": {
          marker(from, to, ref.node.nextSibling?.name === "Task");
          return;
        }
        case "Box":
        case "TaskMarker": {
          const line = doc.lineAt(from);
          const { boxes, bars } = boxesAt(state, from);
          const box = boxes.find((other) => other.from === from)!;
          if (!active(from, to)) swap(from, to, new CheckWidget(box.checked, box.radio, box.label));
          if (name === "TaskMarker" && box.checked && !box.radio) style(Math.min(to + 1, line.to), line.to, "is-done");
          if (box !== boxes[0]) return;
          for (const bar of bars) {
            if (active(line.from, line.to)) style(bar.from, bar.to, "syntax");
            else if (bar.last) conceal(bar.from, bar.to);
            else swap(bar.from, bar.to, new TextWidget("", "option-gap"));
          }
          return;
        }
        case "FencedCode": {
          const info = ref.node.getChild("CodeInfo");
          const text = ref.node.getChildren("CodeText");
          const language = info ? doc.sliceString(info.from, info.to).trim() : "";
          const first = doc.lineAt(from);
          const last = doc.lineAt(to);
          const open = active(first.from, last.to);
          if (DIAGRAMS.has(language) && text.length && last.number > first.number) {
            block(from, to, new DiagramWidget(text.map((part) => doc.sliceString(part.from, part.to)).join(""), language));
            if (!open) return false;
          }
          const closed = ref.node.getChildren("CodeMark").length > 1;
          each(from, to, (at, _, isFirst, isLast) => {
            const { classes } = look(at);
            classes.add("code");
            fences.set(at, from - first.from);
            if (isFirst) classes.add("code-first");
            if (isLast) classes.add("code-last");
            if (!open && (isFirst || (isLast && closed))) classes.add("code-edge");
          });
          if (!open) {
            swap(from, first.to, new TextWidget(language.split(/[\s{]/)[0], "code-language"));
            const end = ref.node.getChildren("CodeMark")[1];
            if (end && last.from > first.from) conceal(end.from, end.to);
          }
          return;
        }
        case "CodeMark":
        case "CodeInfo":
          style(from, to, "syntax");
          return;
        case "CodeBlock":
          each(from, to, (at, _, isFirst, isLast) => {
            const { classes } = look(at);
            classes.add("code");
            if (isFirst) classes.add("code-first");
            if (isLast) classes.add("code-last");
          });
          return;
        case "Table": {
          const first = doc.lineAt(from);
          const quoted = doc.sliceString(first.from, from).trim();
          const widget = new TableWidget(doc.sliceString(from, to), mode === "live", context.path);
          if (quoted) swap(from, doc.lineAt(to).to, widget);
          else swap(first.from, doc.lineAt(to).to, widget, true);
          return false;
        }
      }
    },
  });

  for (const [at, { depth, from, to, code }] of indents) {
    const line = look(at);
    const level = Math.floor(depth);
    line.classes.add(level === depth ? "item" : "item-more");
    line.style = `--level:${level}`;
    conceal(at + from, at + (line.classes.has("code") ? Math.min(to, fences.get(at) ?? code) : to));
  }
  for (const [at, { classes, style: css, lang }] of lines) ranges.push(Decoration.line({ class: [...classes].join(" "), attributes: { ...(css && { style: css }), ...(lang && { lang }) } }).range(at));
  return Decoration.set(ranges, true);
}

export const setPressed = StateEffect.define<boolean>();
export const redraw = StateEffect.define<null>();

interface Shown {
  set: DecorationSet;
  pressed: boolean;
  late: boolean;
}

function next(shown: Shown, tr: Transaction): Shown {
  const pressed = tr.effects.reduce((now, effect) => (effect.is(setPressed) ? effect.value : now), shown.pressed);
  const moved = Boolean(tr.selection) || tr.startState.field(focusField) !== tr.state.field(focusField);
  const changed =
    tr.docChanged ||
    syntaxTree(tr.startState) !== syntaxTree(tr.state) ||
    tr.startState.facet(noteMode) !== tr.state.facet(noteMode) ||
    tr.startState.facet(noteContext) !== tr.state.facet(noteContext) ||
    tr.effects.some((effect) => effect.is(redraw));
  if (changed || (!pressed && (moved || shown.late))) return { set: decorate(tr.state), pressed, late: false };
  return pressed !== shown.pressed || moved ? { ...shown, pressed, late: shown.late || moved } : shown;
}

export const preview = StateField.define<Shown>({
  create: (state) => ({ set: decorate(state), pressed: false, late: false }),
  update: next,
  provide: (field) => EditorView.decorations.from(field, (shown) => shown.set),
});
