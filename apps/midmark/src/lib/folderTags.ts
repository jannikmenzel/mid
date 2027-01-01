import { useEffect, useRef } from "react";
import { syntaxTree } from "@codemirror/language";
import { StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { errorMessage, useToast } from "@mid/ui";
import { textOf } from "../editor/create";
import { api } from "./api";
import { useApp } from "./app";
import { movedPath } from "./tabs";

const IDLE = 800;

const known = new Map<string, string[]>();

export const forgetTags = () => known.clear();

export function carryTags(from: string, to: string) {
  for (const [path, tags] of [...known]) {
    const next = movedPath(path, from, to);
    if (next === path) continue;
    known.delete(path);
    known.set(next, tags);
  }
}

function writesTag(view: EditorView): boolean {
  if (!view.hasFocus) return false;
  const { head } = view.state.selection.main;
  return [-1, 1].some((side) => syntaxTree(view.state).resolveInner(head, side as -1 | 1).name === "Tag");
}

async function isSaved(path: string, text: string): Promise<boolean> {
  for (let tries = 0; tries < 20; tries++) {
    const note = await api.readNote(path).catch(() => null);
    if (!note || note.text === text) return Boolean(note);
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
}

const typesElsewhere = (view: EditorView) => !view.hasFocus && Boolean(document.activeElement?.matches("input, textarea, [contenteditable]"));

export function useFolderTags(path: string, view: EditorView | null) {
  const { rename } = useApp();
  const toast = useToast();
  const latest = useRef({ rename, toast });
  latest.current = { rename, toast };

  useEffect(() => {
    if (!view) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let changed = false;
    let live = true;
    const first = known.has(path) ? null : api.sortNote(path, textOf(view.state), []).then(({ tags }) => void known.set(path, tags));
    first?.catch(() => undefined);
    const check = async (left = false) => {
      changed = false;
      const text = textOf(view.state);
      try {
        if (left && !(await isSaved(path, text))) return;
        await first;
        const { tags, to } = await api.sortNote(path, text, known.get(path) ?? []);
        known.set(path, tags);
        if (to) await latest.current.rename(path, to);
      } catch (e) {
        latest.current.toast.error(errorMessage(e));
      }
    };
    const wait = () => {
      clearTimeout(timer);
      if (!live || !changed) return;
      timer = setTimeout(() => (writesTag(view) ? undefined : typesElsewhere(view) || view.composing ? wait() : void check()), IDLE);
    };
    view.dispatch({
      effects: StateEffect.appendConfig.of(
        EditorView.updateListener.of((update) => {
          if (update.docChanged && update.transactions.some((tr) => ["input", "delete", "undo", "redo", "move"].some((event) => tr.isUserEvent(event)))) changed = true;
          if (update.docChanged || update.selectionSet || update.focusChanged) wait();
        }),
      ),
    });
    return () => {
      live = false;
      clearTimeout(timer);
      if (changed) void check(true);
    };
  }, [view, path]);
}
