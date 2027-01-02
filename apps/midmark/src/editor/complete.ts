import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";

import { fold, folderOf, isNote, nameOf, titleOf } from "../lib/places";
import { noteContext } from "./context";
import { inCode, suggestFormula } from "./formulas";
import { headingsOf } from "./outline";

export interface Names {
  notes: readonly string[];
  files: readonly string[];
  tags: readonly string[];
}

const LIMIT = 50;

function rank(query: string, names: readonly string[], read: (name: string) => string): string[] {
  const wanted = fold(query);
  const words = wanted.split(/\s+/).filter(Boolean);
  const scored: [number, string][] = [];
  for (const name of names) {
    const text = fold(read(name));
    if (words.every((word) => text.includes(word))) scored.push([text.startsWith(wanted) ? 0 : text.includes(` ${wanted}`) ? 1 : 2, name]);
  }
  return scored
    .sort((a, b) => a[0] - b[0] || read(a[1]).length - read(b[1]).length)
    .slice(0, LIMIT)
    .map(([, name]) => name);
}

function closing(view: EditorView, from: number, to: number, text: string) {
  const after = view.state.sliceDoc(to, to + 2);
  const end = after === "]]" ? to + 2 : to;
  view.dispatch({ changes: { from, to: end, insert: `${text}]]` }, selection: { anchor: from + text.length + 2 }, userEvent: "input.complete" });
}

export function suggest(names: () => Names) {
  return (context: CompletionContext): CompletionResult | null => {
    const formula = suggestFormula(context.state, context.pos);
    if (formula !== undefined) return formula;
    if (inCode(context.state, context.pos)) return null;
    const { path, places } = context.state.facet(noteContext);
    const link = context.matchBefore(/!?\[\[[^\]\n|]*$/);
    if (link) {
      const embed = link.text.startsWith("!");
      const from = link.from + (embed ? 3 : 2);
      const query = link.text.slice(embed ? 3 : 2);
      const hash = query.indexOf("#");
      if (hash === 0) {
        const wanted = fold(query.slice(1));
        const options = headingsOf(context.state)
          .filter((heading) => fold(heading.text).includes(wanted))
          .map((heading): Completion => ({ label: heading.text, apply: (view, _, start, to) => closing(view, start, to, `#${heading.text}`) }));
        return { from, options, filter: false };
      }
      if (hash > 0) return null;
      const all = embed ? [...names().files, ...names().notes] : [...names().notes, ...names().files];
      const options = rank(query, all, (name) => (isNote(name) ? titleOf(name) : nameOf(name))).map(
        (name): Completion => ({
          label: isNote(name) ? titleOf(name) : nameOf(name),
          detail: folderOf(name),
          apply: (view, _, start, to) => closing(view, start, to, places.shortest(path, name)),
        }),
      );
      return { from, options, filter: false };
    }
    const tag = context.matchBefore(/(?:^|\s)#[\p{L}\p{N}_/-]+$/u);
    if (tag) {
      const from = tag.from + tag.text.indexOf("#") + 1;
      const query = context.state.sliceDoc(from, context.pos);
      const options = rank(query, names().tags.filter((name) => name !== query), (name) => name).map((name): Completion => ({ label: name }));
      return { from, options, filter: false };
    }
    const callout = context.matchBefore(/^>\s*\[!\w*$/);
    if (callout) {
      const from = callout.from + callout.text.indexOf("!") + 1;
      const query = context.state.sliceDoc(from, context.pos).toLowerCase();
      const options = ["note", "tip", "info", "warning", "caution", "example", "exercise", "question", "abstract", "quote"]
        .filter((kind) => kind.startsWith(query))
        .map((kind): Completion => ({ label: kind, apply: (view, _, start, to) => {
          const end = view.state.sliceDoc(to, to + 1) === "]" ? to + 1 : to;
          view.dispatch({ changes: { from: start, to: end, insert: `${kind}] ` }, selection: { anchor: start + kind.length + 2 }, userEvent: "input.complete" });
        } }));
      return { from, options, filter: false };
    }
    return null;
  };
}

export const completion = (names: () => Names) => autocompletion({ override: [suggest(names)], icons: false, closeOnBlur: true, tooltipClass: () => "note-suggest floating", optionClass: () => "note-option", compareCompletions: () => 0, aboveCursor: false, activateOnTypingDelay: 10, interactionDelay: 0 });

