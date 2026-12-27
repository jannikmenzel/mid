import { useCallback, useEffect, useRef, useState } from "react";
import { dataChanged, errorMessage, useDataChanged, useToast } from "@mid/ui";
import { prepare } from "../editor/prepare";
import { api, type Page } from "./api";
import { useBeforeLeave } from "./leave";

const DELAY = 600;

export interface Conflict {
  mine: string;
  theirs: string;
  version: string | null;
}

export function useDocument(id: string) {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [loads, setLoads] = useState(0);
  const toast = useRef(useToast());
  const text = useRef({ saved: "", current: "", version: null as string | null });
  const clash = useRef<Conflict | null>(null);
  const live = useRef(true);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const kept = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const later = useCallback(<T,>(run: () => Promise<T>) => {
    const next = queue.current.then(run);
    queue.current = next.catch(() => {});
    return next;
  }, []);

  const settle = useCallback((next: Conflict | null) => {
    clash.current = next;
    if (live.current) setConflict(next);
  }, []);

  const keep = useCallback(
    async (markdown: string) => {
      if (kept.current === markdown) return;
      await api.keepVersion(id, markdown);
      kept.current = markdown;
    },
    [id],
  );

  const show = useCallback((markdown: string, version: string | null) => {
    text.current = { saved: markdown, current: markdown, version };
    if (live.current) setLoads((n) => n + 1);
  }, []);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    return later(async () => {
      const { current, saved, version } = text.current;
      try {
        if (clash.current && !live.current) await keep(current);
        if (clash.current || current === saved) return;
        const result = await api.saveBody(id, current, version);
        if (result.saved) {
          text.current = { ...text.current, saved: current, version: result.version };
          dataChanged();
        } else {
          settle({ mine: current, theirs: result.markdown ?? "", version: result.version });
          if (!live.current) await keep(current);
        }
      } catch (e) {
        toast.current.error(errorMessage(e));
      }
    });
  }, [id, keep, later, settle]);

  const edit = useCallback(
    (markdown: string) => {
      text.current.current = markdown;
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, DELAY);
    },
    [flush],
  );

  const load = useCallback(
    () =>
      later(async () => {
        try {
          const next = await api.getPage(id);
          if (live.current && text.current.version === null) await prepare(next.markdown, id);
          if (!live.current) return;
          setPage(next);
          setError(null);
          const { current, saved, version } = text.current;
          if (version === next.version) return;
          if (current === saved && current !== next.markdown) show(next.markdown, next.version);
          else if (current === next.markdown) text.current = { saved: current, current, version: next.version };
        } catch (e) {
          if (live.current) setError(errorMessage(e));
        }
      }),
    [id, later, show],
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
    if (clash.current) await keep(text.current.current);
  });
  useDataChanged(load);

  const resolve = useCallback(
    (choice: "mine" | "theirs") =>
      later(async () => {
        const open = clash.current;
        if (!open) return;
        try {
          if (choice === "theirs") {
            await keep(text.current.current);
            show(open.theirs, open.version);
            settle(null);
          } else {
            const { current } = text.current;
            const result = await api.saveBody(id, current, open.version);
            if (!result.saved) return settle({ ...open, theirs: result.markdown ?? "", version: result.version });
            text.current = { ...text.current, saved: current, version: result.version };
            settle(null);
          }
          dataChanged();
        } catch (e) {
          toast.current.error(errorMessage(e));
        }
      }),
    [id, keep, later, settle, show],
  );

  return { page, error, conflict, resolve, edit, flush, initial: text.current.current, editorKey: `${id}:${loads}` };
}
