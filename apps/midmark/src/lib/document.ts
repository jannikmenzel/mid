import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import { dataChanged, errorMessage, useBeforeLeave, useDataChanged, useToast } from "@mid/ui";
import { setText, textOf } from "../editor/create";
import { api } from "./api";
import { folderOf, titleOf } from "./places";

const DELAY = 600;
const RETRY = 5_000;

export interface Conflict {
  theirs: string;
  version: string;
}

export function useDocument(path: string) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const toast = useRef(useToast());
  const text = useRef({ saved: "", current: "", version: null as string | null });
  const clash = useRef<Conflict | null>(null);
  const live = useRef(true);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const kept = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const view = useRef<EditorView | null>(null);

  const later = useCallback(<T,>(run: () => Promise<T>) => {
    const next = queue.current.then(run);
    queue.current = next.catch(() => {});
    return next;
  }, []);

  const settle = useCallback((next: Conflict | null) => {
    clash.current = next;
    if (live.current) setConflict(next);
  }, []);

  const keepMine = useCallback(async () => {
    while (kept.current !== text.current.current) {
      const mine = text.current.current;
      await api.keepVersion(path, mine);
      kept.current = mine;
    }
  }, [path]);

  const show = useCallback((next: string, version: string, undoable = false) => {
    text.current = { saved: next, current: next, version };
    if (view.current) setText(view.current, next, undoable);
  }, []);

  const attach = useCallback((next: EditorView | null) => {
    view.current = next;
    if (next && textOf(next.state) !== text.current.current) setText(next, text.current.current);
  }, []);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    return later(async () => {
      const { current, saved, version } = text.current;
      if (version === null) return;
      try {
        if (clash.current && !live.current) await keepMine();
        if (clash.current || current === saved) return;
        const result = await api.saveNote(path, current, version);
        if (result.saved) {
          text.current = { ...text.current, saved: current, version: result.version };
          if (live.current) setError(null);
          dataChanged();
        } else {
          settle({ theirs: result.text ?? "", version: result.version });
          if (!live.current) await keepMine();
        }
      } catch (e) {
        if (live.current) {
          setError(errorMessage(e));
          clearTimeout(timer.current);
          timer.current = setTimeout(() => live.current && void flush(), RETRY);
          return;
        }
        toast.current.error(errorMessage(e));
        await keepMine().catch(() => undefined);
      }
    });
  }, [path, keepMine, later, settle]);

  const edit = useCallback(
    (next: string) => {
      if (next === text.current.current) return;
      text.current.current = next;
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, DELAY);
    },
    [flush],
  );

  const load = useCallback(
    () =>
      later(async () => {
        try {
          const next = await api.readNote(path);
          if (!live.current) return;
          const { current, saved, version } = text.current;
          if (version === null || (current === saved && current !== next.text)) {
            show(next.text, next.version);
            settle(null);
          } else if (current === next.text) {
            text.current = { saved: current, current, version: next.version };
            settle(null);
          }
          setReady(true);
          setError(null);
        } catch (e) {
          if (live.current) setError(errorMessage(e));
        }
      }),
    [path, later, settle, show],
  );

  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
      void flush();
    };
  }, [load, flush]);

  useBeforeLeave(async () => {
    await flush();
    if (text.current.version !== null && text.current.current !== text.current.saved) await keepMine();
  });
  useDataChanged(load);

  const act = useCallback(
    (run: () => Promise<void>) =>
      later(async () => {
        try {
          await run();
          dataChanged();
          return true;
        } catch (e) {
          toast.current.error(errorMessage(e));
          return false;
        }
      }),
    [later],
  );

  const resolve = useCallback(
    (choice: "mine" | "theirs") =>
      act(async () => {
        const open = clash.current;
        if (!open) return;
        if (choice === "theirs") {
          await keepMine();
          show(open.theirs, open.version);
          return settle(null);
        }
        const { current } = text.current;
        await api.keepVersion(path, open.theirs);
        const result = await api.saveNote(path, current, open.version);
        if (!result.saved) return settle({ theirs: result.text ?? "", version: result.version });
        text.current = { ...text.current, saved: current, version: result.version };
        settle(null);
      }),
    [path, act, keepMine, settle, show],
  );

  const replace = useCallback(
    (next: string) =>
      act(async () => {
        const open = clash.current;
        if (open) await api.keepVersion(path, open.theirs);
        await keepMine();
        const base = open?.version ?? text.current.version!;
        const result = await api.saveNote(path, next, base);
        if (!result.saved) return settle({ theirs: result.text ?? "", version: result.version });
        show(next, result.version, true);
        settle(null);
      }),
    [path, act, keepMine, settle, show],
  );

  const recreate = useCallback(
    () =>
      act(async () => {
        const { current } = text.current;
        await api.createNote(titleOf(path), folderOf(path), current);
        const made = await api.readNote(path);
        text.current = { ...text.current, saved: current, version: made.version };
        setError(null);
      }),
    [path, act],
  );

  return { ready, error, conflict, resolve, edit, replace, recreate, attach, initial: text.current.current };
}
