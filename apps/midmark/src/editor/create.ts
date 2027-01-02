import { closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { forceParsing, HighlightStyle, indentUnit, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { Compartment, EditorState, Facet, Prec, Transaction, type Extension } from "@codemirror/state";
import { drawSelection, dropCursor, EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { completion, type Names } from "./complete";
import { noteKeys } from "./commands";
import { formulas, USUAL_HELP, type FormulaHelp } from "./formulas";
import { editTable } from "./tableWidget";
import { isFrozen, focusField, noteContext, noteMode, setFocus, type Mode, type NoteContext } from "./context";
import { colors, languageOf } from "./languages";
import { findHeading, headingsOf } from "./outline";
import { preview, setPressed } from "./preview";
import { notesSyntax } from "./syntax";
import { styleNonce } from "../lib/nonce";

const sourceMarks = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "600" },
  { tag: tags.strong, fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
]);

const language = () => markdown({ base: markdownLanguage, codeLanguages: languageOf, extensions: notesSyntax, completeHTMLTags: false });

const LINKS = "[data-note], [data-url], [data-tag]";

function openLinkOf(view: EditorView, place: HTMLElement) {
  const context = view.state.facet(noteContext);
  const { note, heading, url, tag } = place.dataset;
  if (url) context.openLink(url);
  else if (tag) context.openTag(tag);
  else context.openNote(note ?? "", heading || null);
}

function follow(view: EditorView, event: MouseEvent): boolean {
  const place = (event.target as HTMLElement).closest?.<HTMLElement>(LINKS);
  if (!place || event.button !== 0 || event.shiftKey || event.altKey) return false;
  const open = view.state.facet(noteMode) === "source" || place.classList.contains("is-open");
  if (open && !event.metaKey && !event.ctrlKey) return false;
  event.preventDefault();
  openLinkOf(view, place);
  return true;
}

function followCursor(view: EditorView): boolean {
  const { node } = view.domAtPos(view.state.selection.main.head);
  const place = (node instanceof HTMLElement ? node : node.parentElement)?.closest<HTMLElement>(LINKS);
  if (place) openLinkOf(view, place);
  return Boolean(place) || editTable(view);
}

function endAbove(view: EditorView, target: HTMLElement): number | null {
  let block = target;
  while (block.parentElement && block.parentElement !== view.contentDOM) block = block.parentElement;
  if (!block.parentElement || block.classList.contains("cm-line")) return null;
  const at = view.posAtDOM(block);
  return at > 0 && block.nextElementSibling && view.posAtDOM(block.nextElementSibling) === at ? at - 1 : null;
}

function endOfPicture(view: EditorView, picture: HTMLElement): number {
  const at = view.posAtDOM(picture);
  const inline = picture.closest(".cm-line");
  const end = inline ? at : (endAbove(view, picture) ?? at);
  const line = view.state.doc.lineAt(end);
  let found = end;
  syntaxTree(view.state).iterate({
    from: line.from,
    to: line.to,
    enter: ({ name, from, to }) => {
      if ((name === "Embed" || name === "Image") && (to <= end || (inline && from === at))) found = to;
    },
  });
  return found;
}

const pointer = EditorView.domEventHandlers({
  mousedown(event, view) {
    const place = (event.target as HTMLElement).closest?.(LINKS);
    if (place && event.button === 0 && !event.shiftKey && (!place.classList.contains("is-open") || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      return true;
    }
    if (event.button !== 0) return false;
    const picture = (event.target as HTMLElement).closest?.<HTMLElement>(".note-image");
    if (picture && view.state.readOnly) return false;
    const above = picture ? endOfPicture(view, picture) : endAbove(view, event.target as HTMLElement);
    if (above !== null) {
      event.preventDefault();
      view.focus();
      view.dispatch({ selection: { anchor: above } });
      return true;
    }
    view.dispatch({ effects: setPressed.of(true) });
    window.addEventListener("mouseup", () => setTimeout(() => view.dispatch({ effects: setPressed.of(false) })), { once: true });
    return false;
  },
  click: (event, view) => follow(view, event),
  keydown(event, view) {
    const place = event.target as HTMLElement;
    if (event.key !== "Enter" || !place.matches?.(LINKS)) return false;
    event.preventDefault();
    openLinkOf(view, place);
    return true;
  },
});

const shared = (context: Extension, mode: Extension): Extension => [
  context,
  mode,
  language(),
  focusField,
  preview,
  syntaxHighlighting(colors),
  EditorView.lineWrapping,
  EditorView.cspNonce.of(styleNonce),
  pointer,
];

const look = (mode: Mode): Extension => [
  noteMode.of(mode),
  EditorState.readOnly.of(mode === "read"),
  EditorView.editable.of(mode !== "read"),
  EditorView.editorAttributes.of({ class: `mode-${mode}` }),
  ...(mode === "source" ? [syntaxHighlighting(sourceMarks)] : []),
];

export interface Options {
  parent: HTMLElement;
  text: string;
  mode: Mode;
  context: NoteContext;
  label: string;
  names: () => Names;
  help?: () => FormulaHelp;
  onChange: (text: string) => void;
  onFiles: (files: File[], view: EditorView, spot: Spot) => void;
}

export interface Spot {
  at: number;
}

const carriage = Facet.define<boolean, boolean>({ combine: (values) => values[0] ?? false });
const carriages = new Compartment();
const frozen = new Compartment();
const contexts = new Compartment();
const modes = new Compartment();

export const separatorOf = (text: string) => (text.includes("\r\n") && !/(^|[^\r])\n/.test(text) ? "\r\n" : "\n");

const inner = (text: string) => (separatorOf(text) === "\n" ? text : text.replace(/\r\n/g, "\n"));
export const unixLines = (text: string) => text.replace(/\r\n?/g, "\n");

export const textOf = (state: EditorState) => (state.facet(carriage) ? state.sliceDoc().replace(/\n/g, "\r\n") : state.sliceDoc());

function parsed(view: EditorView): EditorView {
  forceParsing(view, view.state.doc.length, 100);
  return view;
}

export function createEditor({ parent, text, mode, context, label, names, help = () => USUAL_HELP, onChange, onFiles }: Options): EditorView {
  const take = (data: DataTransfer | null) => [...(data?.files ?? [])];
  const spots = new Set<Spot>();
  const attach = (files: File[], view: EditorView, at: number) => {
    const spot = { at };
    spots.add(spot);
    onFiles(files, view, spot);
  };
  const view = new EditorView({
    parent,
    state: EditorState.create({
          doc: inner(text),
          extensions: [
            EditorState.lineSeparator.of("\n"),
            EditorView.clipboardInputFilter.of(unixLines),
            carriages.of(carriage.of(separatorOf(text) === "\r\n")),
            frozen.of([]),
            shared(contexts.of(noteContext.of(context)), modes.of(look(mode))),
            history(),
            drawSelection(),
            dropCursor(),
            closeBrackets(),
            markdownLanguage.data.of({ closeBrackets: { brackets: ["(", "[", "{", "`", "$", '"'] } }),
            completion(names),
            formulas(help),
            indentUnit.of("    "),
            EditorState.tabSize.of(4),
            EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "true", autocapitalize: "sentences" }),
            keymap.of([{ key: "Alt-Enter", run: followCursor }, ...closeBracketsKeymap, ...completionKeymap, ...noteKeys, { key: "Tab", run: indentMore, shift: indentLess }, ...historyKeymap, ...defaultKeymap]),
            EditorView.focusChangeEffect.of((_, focused) => setFocus.of(focused)),
            EditorView.updateListener.of((update) => {
              if (!update.docChanged) return;
              for (const spot of spots) spot.at = update.changes.mapPos(spot.at, 1);
              onChange(textOf(update.state));
            }),
            EditorView.domEventHandlers({
              paste(event, view) {
                const files = take(event.clipboardData);
                if (!files.length || view.state.readOnly) return false;
                event.preventDefault();
                attach(files, view, view.state.selection.main.head);
                return true;
              },
              drop(event, view) {
                const files = take(event.dataTransfer);
                if (!files.length || view.state.readOnly) return false;
                event.preventDefault();
                attach(files, view, view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.doc.length);
                return true;
              },
            }),
          ],
        }),
  });
  return parsed(view);
}

export function setText(view: EditorView, text: string, undoable = false) {
  const [old, next] = [view.state.sliceDoc(), inner(text)];
  let from = 0;
  while (from < old.length && from < next.length && old[from] === next[from]) from++;
  let end = 0;
  while (end < old.length - from && end < next.length - from && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
  view.dispatch({
    changes: { from, to: old.length - end, insert: view.state.toText(next.slice(from, next.length - end)) },
    effects: carriages.reconfigure(carriage.of(separatorOf(text) === "\r\n")),
    annotations: undoable ? [] : Transaction.addToHistory.of(false),
  });
}

export function freeze(view: EditorView, on: boolean) {
  if (on && view.dom.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  view.dispatch({ effects: frozen.reconfigure(on ? Prec.highest([isFrozen.of(true), EditorState.readOnly.of(true), EditorView.editable.of(false)]) : []) });
}

export const setMode = (view: EditorView, mode: Mode) => view.dispatch({ effects: modes.reconfigure(look(mode)) });
export const setContext = (view: EditorView, context: NoteContext) => view.dispatch({ effects: contexts.reconfigure(noteContext.of(context)) });

export function createReader(text: string, context: NoteContext): EditorView {
  return parsed(new EditorView({ state: EditorState.create({ doc: text, extensions: shared(noteContext.of(context), look("read")) }) }));
}

export function sectionOf(text: string, heading: string | null): string {
  if (!heading) return text;
  const state = EditorState.create({ doc: text, extensions: language() });
  const from = findHeading(state, heading);
  if (from === null) return text;
  if (heading.startsWith("^")) return state.doc.lineAt(from).text.replace(/\s\^[\w-]+\s*$/, "");
  const all = headingsOf(state);
  const at = all.findIndex((entry) => entry.pos === from);
  const end = all.slice(at + 1).find((entry) => entry.level <= all[at].level);
  return state.sliceDoc(from, end?.pos);
}

export function jumpTo(view: EditorView, from: number, to = from, focus = true) {
  view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: "start", yMargin: 24 }) });
  if (focus) view.focus();
}
