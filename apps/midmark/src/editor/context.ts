import { Facet, StateEffect, StateField } from "@codemirror/state";
import { Places } from "../lib/places";

export type Mode = "live" | "read" | "source";

export interface NoteContext {
  path: string;
  places: Places;
  depth: number;
  openNote: (name: string, heading: string | null) => void;
  openPath: (path: string) => void;
  openTag: (tag: string) => void;
  openLink: (url: string) => void;
  readFile: (path: string) => Promise<ArrayBuffer>;
  readNote: (path: string) => Promise<string>;
}

const nothing = () => undefined;

export const EMPTY_CONTEXT: NoteContext = {
  path: "",
  places: new Places(),
  depth: 0,
  openNote: nothing,
  openPath: nothing,
  openTag: nothing,
  openLink: nothing,
  readFile: () => Promise.reject(new Error("no file")),
  readNote: () => Promise.reject(new Error("no note")),
};

export const noteContext = Facet.define<NoteContext, NoteContext>({ combine: (values) => values[0] ?? EMPTY_CONTEXT });
export const noteMode = Facet.define<Mode, Mode>({ combine: (values) => values[0] ?? "live" });

export const isFrozen = Facet.define<boolean, boolean>({ combine: (values) => values[0] ?? false });

export const setFocus = StateEffect.define<boolean>();
export const focusField = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.reduce((now, effect) => (effect.is(setFocus) ? effect.value : now), value),
});
