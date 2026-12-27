import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { openAround } from "./contents";

export interface Place {
  from: number;
  to: number;
  text: string;
  heading: string;
}

const MOST = 30;
const BEFORE = 30;
const AFTER = 120;
const Key = new PluginKey<DecorationSet>("find");

const lower = (text: string) => {
  const small = text.toLowerCase();
  return small.length === text.length ? small : [...text].map((char) => (char.toLowerCase().length === char.length ? char.toLowerCase() : char)).join("");
};
const plain = (text: string) => text.replace(/[\s\ufffc]+/g, " ").trim();

function around(text: string, at: number): string {
  const space = at > BEFORE ? text.indexOf(" ", at - BEFORE) : -1;
  const start = at <= BEFORE ? 0 : space >= 0 && space < at ? space + 1 : at;
  return `${start ? "..." : ""}${plain(text.slice(start, at + AFTER))}`;
}

export function placesOf(editor: Editor, query: string): Place[] {
  const words = lower(query);
  const places: Place[] = [];
  if (!words) return places;
  let heading = "";
  editor.state.doc.descendants((node, pos) => {
    if (!node.isTextblock || places.length >= MOST) return places.length < MOST;
    const text = node.textBetween(0, node.content.size, "", (leaf) => (leaf.type.name === "hardBreak" ? " " : "\ufffc")).replace(/\s/g, " ");
    const small = lower(text);
    for (let at = small.indexOf(words); at >= 0 && places.length < MOST; at = small.indexOf(words, at + AFTER)) places.push({ from: pos + 1 + at, to: pos + 1 + at + words.length, text: around(text, at), heading });
    if (node.type.name === "heading") heading = plain(text);
    return false;
  });
  return places;
}

export const Find = Extension.create({
  name: "find",
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      key: Key,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, marks) {
          const place = tr.getMeta(Key) as Place | undefined;
          if (place) return DecorationSet.create(tr.doc, [Decoration.inline(place.from, place.to, { class: "hit" })]);
          if (tr.getMeta("appendedTransaction")) return marks.map(tr.mapping, tr.doc);
          return tr.docChanged || tr.selectionSet ? DecorationSet.empty : marks;
        },
      },
      props: { decorations: (state) => Key.getState(state) },
    }),
  ],
});

export function goTo(editor: Editor, place: Place, focus = true) {
  if (editor.isDestroyed || place.to > editor.state.doc.content.size) return;
  const { tr, doc } = editor.state;
  const $from = doc.resolve(place.from);
  if (!$from.parent.inlineContent) return;
  openAround(tr, $from);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, place.from)).setMeta(Key, place));
  requestAnimationFrame(() => {
    if (editor.isDestroyed) return;
    if (focus) editor.view.focus();
    editor.view.dom.querySelector(".hit")?.scrollIntoView?.({ block: "center" });
  });
}
